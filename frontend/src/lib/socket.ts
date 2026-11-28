import { io, Socket } from "socket.io-client";
import { create } from "zustand";
import { useChatStore, ConversationMeta } from "@/store/chatStore";
import { Message, UserRole } from "@/types";
import {
  VISITOR_TOKEN_KEY,
  clearVisitorToken,
  getVisitorToken,
  setVisitorToken,
} from "@/lib/visitorStorage";
export const useErrorStore = create<{
  error: string | null;
  setError: (error: string | null) => void;
}>((set) => ({ error: null, setError: (error) => set({ error }) }));
type HistoryState = {
  nextCursor: number | null;
  loading: boolean;
  failed: boolean;
  paused?: boolean;
  recovery?: { cursor: number; messages: Message[] };
};
const emptyHistory: HistoryState = { nextCursor: null, loading: false, failed: false };

export const useConnectionStore = create<{
  status: string;
  ready: boolean;
  conversationId: string | null;
  history: Record<string, HistoryState>;
}>(() => ({ status: "Not connected", ready: false, conversationId: null, history: {} }));
let socket: Socket;
let generation = 0;
let beforeJoin: Message[] | null = [];
const checkpoints = new Map<string, number>();
const synchronized = new Set<string>();
let credentials: {
  role: "visitor" | "admin";
  token?: string;
  secret?: string;
} | null = null;
type ConversationListItem = {
  id: string;
  createdAt?: string | number | Date;
  lastActivityAt?: string | number | Date;
  operatorLastReadSequence?: number | null;
  lastMessage?: {
    content?: string;
    senderId?: string;
    sequence?: number;
    createdAt?: string | number | Date;
  } | null;
};
type Reply = {
  ok: boolean;
  error?: string;
  code?: string;
  retryAfterMs?: number;
  identity?: { id: string; role: "visitor" | "admin"; conversationId?: string };
  token?: string;
  history?: Message[];
  nextCursor?: number | null;
  hasMore?: boolean;
  conversations?: ConversationListItem[];
  online?: string[];
  message?: Message;
  operatorLastReadSequence?: number;
};
function toMs(v: string | number | Date | undefined): number | undefined {
  if (v == null) return undefined;
  if (typeof v === "number") return v;
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : undefined;
}
function applyConversationList(list: ConversationListItem[]) {
  const state = useChatStore.getState();
  for (const c of list) {
    const meta: ConversationMeta = {
      id: c.id,
      createdAt: toMs(c.createdAt),
      lastActivityAt: toMs(c.lastActivityAt) ?? toMs(c.createdAt),
      operatorLastReadSequence: c.operatorLastReadSequence,
      lastPreview: c.lastMessage?.content,
      lastSenderId: c.lastMessage?.senderId,
      lastSequence: c.lastMessage?.sequence,
    };
    state.upsertConversationMeta(meta);
  }
  useChatStore.setState((s) => ({
    conversations: {
      ...Object.fromEntries(list.map((c) => [c.id, s.conversations[c.id] || []])),
      ...s.conversations,
    },
  }));
}
async function request(event: string, payload: unknown): Promise<Reply> {
  try {
    return await getSocket().timeout(10000).emitWithAck(event, payload);
  } catch {
    return { ok: false, error: "Server did not respond. Please retry." };
  }
}
async function join() {
  if (!credentials) return;
  const currentGeneration = generation;
  useConnectionStore.setState({
    status: "Restoring conversation…",
    ready: false,
  });
  let reply = await request("user_join", credentials);
  if (generation !== currentGeneration) return;
  if (
    !reply.ok &&
    reply.code === "UNAUTHORIZED" &&
    credentials?.role === "visitor" &&
    credentials.token
  ) {
    clearVisitorToken();
    credentials = { role: "visitor" };
    pending = null;
    resetHistory();
    useChatStore.getState().clearChat();
    useChatStore.setState({ user: null, selectedVisitorId: null });
    useConnectionStore.setState({ conversationId: null });
    reply = await request("user_join", credentials);
  }
  if (generation !== currentGeneration) return;
  if (!reply.ok || !reply.identity) {
    useConnectionStore.setState({
      status: "Could not join. Retry login or reconnect.",
      ready: false,
    });
    useErrorStore.getState().setError(reply.error || "Authentication failed");
    return;
  }
  if (reply.token) {
    setVisitorToken(reply.token);
    credentials.token = reply.token;
  }
  const state = useChatStore.getState();
  state.setUser({
    id: reply.identity.id,
    name: reply.identity.role === "admin" ? "Operator" : "Visitor",
    role: reply.identity.role === "admin" ? UserRole.ADMIN : UserRole.VISITOR,
  });
  if (reply.conversations) applyConversationList(reply.conversations);
  const id = reply.identity.conversationId;
  const buffered = beforeJoin ?? [];
  beforeJoin = null;
  buffered.forEach(receiveLive);
  state.setOnlineVisitors(reply.online || []);
  useConnectionStore.setState({
    status: "Connected",
    ready: true,
    conversationId: id || null,
  });
  useErrorStore.getState().setError(null);
  if (id) await synchronizeHistory(id, reply);
  else if (state.selectedVisitorId) await selectConversation(state.selectedVisitorId);
}
export function initializeSocket() {
  if (socket) return socket;
  socket = io(process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001", {
    autoConnect: false,
    reconnection: true,
  });
  socket.on("connect", () => void join());
  socket.on("disconnect", (reason) => {
    generation++;
    beforeJoin = [];
    synchronized.clear();
    useConnectionStore.setState((s) => ({
      history: Object.fromEntries(
        Object.entries(s.history).map(([id, page]) => [id, { ...page, loading: false, paused: false, recovery: undefined }]),
      ),
    }));
    useConnectionStore.setState({
      status: "Disconnected. Reconnecting…",
      ready: false,
    });
    useChatStore.setState({ typingUserIds: new Set() });
    // Server-enforced credential expiry requires a fresh authenticated join.
    if (reason === "io server disconnect" && credentials) socket.connect();
  });
  socket.on("connect_error", () => {
    useConnectionStore.setState({
      status: "Connection failed. Retrying…",
      ready: false,
    });
    useErrorStore
      .getState()
      .setError("Cannot reach the chat server. Retrying…");
  });
  socket.on("error", (error: string) =>
    useErrorStore.getState().setError(error),
  );
  socket.on("receive_message", (m: Message) => {
    if (beforeJoin) beforeJoin.push(m);
    else receiveLive(m);
  });
  socket.on("conversations", (list: ConversationListItem[]) =>
    applyConversationList(list),
  );
  socket.on("conversation_read", (p: { conversationId: string; operatorLastReadSequence: number }) => {
    useChatStore.getState().setOperatorLastRead(p.conversationId, p.operatorLastReadSequence);
  });
  socket.on("visitors_online", (ids: string[]) =>
    useChatStore.getState().setOnlineVisitors(ids),
  );
  socket.on(
    "visitor_presence",
    (p: { conversationId: string; online: boolean }) => {
      const s = useChatStore.getState();
      s.updateOnlineStatus(p.conversationId, p.online);
      const notices = s.presenceNotices[p.conversationId] || [];
      const last = notices[notices.length - 1];
      // visitors_online may arrive first and clear the set; trust this event.
      if (!p.online) {
        if (last?.kind !== "left") s.addPresenceNotice(p.conversationId, "left");
      } else if (last?.kind === "left") {
        s.addPresenceNotice(p.conversationId, "returned");
      }
    },
  );
  for (const [event, typing] of [
    ["user_typing", true],
    ["user_stopped_typing", false],
  ] as const)
    socket.on(event, (p: { id: string; conversationId: string }) => {
      const s = useChatStore.getState();
      if (s.role !== UserRole.ADMIN || s.selectedVisitorId === p.conversationId)
        s.setTypingUser(
          s.role === UserRole.ADMIN ? p.conversationId : p.id,
          typing,
        );
    });
  return socket;
}
export const getSocket = () => initializeSocket();
export function connectChat(role: "visitor" | "admin", secret?: string) {
  generation++;
  pending = null;
  resetHistory();
  const s = getSocket();
  s.disconnect();
  useChatStore.getState().clearChat();
  useChatStore.setState({ user: null, selectedVisitorId: null });
  credentials =
    role === "visitor"
      ? { role, token: getVisitorToken() || undefined }
      : { role, secret };
  useConnectionStore.setState({
    status: "Connecting…",
    ready: false,
    conversationId: null,
  });
  s.connect();
}
/** Clear the visitor token and start a brand-new conversation (same tab). */
export function startNewVisitorChat() {
  clearVisitorToken();
  connectChat("visitor");
}
/** Other tabs: adopt cleared/updated visitor token so End chat cannot be undone by a stale reconnect. */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== VISITOR_TOKEN_KEY) return;
    if (!credentials || credentials.role !== "visitor") return;
    const next = event.newValue;
    if (!next) {
      connectChat("visitor");
      return;
    }
    if (next !== credentials.token) {
      connectChat("visitor");
    }
  });
}
export function disconnectSocket() {
  generation++;
  pending = null;
  credentials = null;
  resetHistory();
  socket?.disconnect();
  useConnectionStore.setState({
    status: "Not connected",
    ready: false,
    conversationId: null,
  });
  useChatStore.getState().clearChat();
  useChatStore.setState({ user: null });
}
async function persistRead(id: string) {
  const currentGeneration = generation;
  const sequence = checkpoints.get(id);
  if (sequence === undefined) return;
  const reply = await request("mark_read", { conversationId: id, sequence });
  if (currentGeneration !== generation || !reply.ok) return;
  if (typeof reply.operatorLastReadSequence === "number")
    useChatStore
      .getState()
      .setOperatorLastRead(id, reply.operatorLastReadSequence);
}
function resetHistory() {
  beforeJoin = [];
  checkpoints.clear();
  synchronized.clear();
  useConnectionStore.setState({ history: {} });
}
function updateHistory(id: string, patch: Partial<HistoryState>) {
  useConnectionStore.setState((s) => ({
    history: { ...s.history, [id]: { ...emptyHistory, ...s.history[id], ...patch } },
  }));
}
function rememberSequence(id: string, sequence: number) {
  checkpoints.set(id, Math.max(checkpoints.get(id) ?? 0, sequence));
}
function receiveLive(message: Message) {
  const state = useChatStore.getState();
  const id = message.conversationId;
  state.receiveMessage(message);
  if (!synchronized.has(id)) return;
  rememberSequence(id, message.sequence ?? 0);
  if (state.role === UserRole.ADMIN && state.selectedVisitorId === id)
    void persistRead(id);
}

async function synchronizeHistory(id: string, initial?: Reply) {
  const connection = useConnectionStore.getState();
  if (!connection.ready || connection.history[id]?.loading) return false;
  if (synchronized.has(id)) return true;
  const currentGeneration = generation;
  updateHistory(id, { loading: true, failed: false });
  const after = checkpoints.get(id);
  const recovery = connection.history[id]?.recovery;
  const messages = [...(recovery?.messages ?? [])];
  let cursor = recovery?.cursor;
  let reply: Reply;
  // Keep the reconnect checkpoint fixed. New broadcasts must not advance it
  // until all missed pages in the range have been merged.
  do {
    const payload = { conversationId: id, cursor, after };
    reply = after === undefined && initial
      ? initial
      : await request("select_conversation", payload);
    if (currentGeneration !== generation) return false;
    while (after !== undefined && reply.code === "RATE_LIMITED" &&
        typeof reply.retryAfterMs === "number" && reply.retryAfterMs > 0 && reply.retryAfterMs <= 60000) {
      updateHistory(id, { paused: true });
      await new Promise((resolve) => setTimeout(resolve, reply.retryAfterMs));
      if (currentGeneration !== generation) return false;
      updateHistory(id, { paused: false });
      reply = await request("select_conversation", payload);
      if (currentGeneration !== generation) return false;
    }
    if (!reply.ok) {
      updateHistory(id, {
        loading: false,
        failed: true,
        recovery: cursor === undefined ? undefined : { cursor, messages },
      });
      useErrorStore.getState().setError(reply.error || "Could not load history");
      return false;
    }
    messages.push(...(reply.history ?? []));
    cursor = reply.nextCursor ?? undefined;
  } while (after !== undefined && reply.hasMore && cursor !== undefined);

  const state = useChatStore.getState();
  state.mergeHistory(id, messages, after === undefined && reply.hasMore ? cursor : undefined);
  const merged = useChatStore.getState();
  const thread = state.role === UserRole.ADMIN ? merged.conversations[id] : merged.messages;
  rememberSequence(id, thread?.at(-1)?.sequence ?? 0);
  synchronized.add(id);
  updateHistory(id, {
    loading: false,
    recovery: undefined,
    ...(after === undefined ? { nextCursor: cursor ?? null } : {}),
  });
  if (state.role === UserRole.ADMIN && state.selectedVisitorId === id)
    await persistRead(id);
  return true;
}
export async function selectConversation(id: string) {
  useChatStore.getState().setSelectedVisitorId(id);
  if (useConnectionStore.getState().ready && synchronized.has(id))
    await persistRead(id);
  else
    await synchronizeHistory(id);
}
export async function loadOlderMessages(id: string) {
  const { ready, history } = useConnectionStore.getState();
  const page = history[id];
  if (!ready || !page || page.loading) return;
  if (!synchronized.has(id)) {
    await synchronizeHistory(id);
    return;
  }
  if (page.nextCursor === null) return;

  const currentGeneration = generation;
  updateHistory(id, { loading: true });
  const reply = await request("select_conversation", { conversationId: id, cursor: page.nextCursor });
  if (currentGeneration !== generation) return;
  if (!reply.ok) {
    updateHistory(id, { loading: false });
    useErrorStore.getState().setError(reply.error || "Could not load older messages");
    return;
  }
  useChatStore.getState().mergeHistory(id, reply.history ?? []);
  updateHistory(id, { loading: false, nextCursor: reply.nextCursor ?? null });
}
// Keep the same client id for an unacknowledged retry, including after reconnect.
let pending: { key: string; id: string } | null = null;
export async function sendChatMessage(m: Omit<Message, "id" | "timestamp">) {
  if (!useConnectionStore.getState().ready) return false;
  const currentGeneration = generation;
  const key = JSON.stringify([m.conversationId, m.content]);
  if (pending?.key !== key) pending = { key, id: crypto.randomUUID() };
  const reply = await request("send_message", {
    conversationId: m.conversationId,
    content: m.content,
    clientMessageId: pending.id,
  });
  if (currentGeneration !== generation) return false;
  if (!reply.ok) {
    useErrorStore
      .getState()
      .setError(reply.error || "Message failed. Retry sending.");
    return false;
  }
  pending = null;
  if (reply.message) useChatStore.getState().receiveMessage(reply.message);
  return true;
}
