import { create } from "zustand";
import { Message, User, UserRole } from "@/types";
import { sendChatMessage } from "@/lib/socket";

export type ConversationMeta = {
  id: string;
  createdAt?: number;
  lastActivityAt?: number;
  operatorLastReadSequence?: number | null;
  lastPreview?: string;
  lastSenderId?: string;
  lastSequence?: number;
};

export type PresenceNotice = {
  id: string;
  conversationId: string;
  kind: "left" | "returned";
  timestamp: number;
};

interface ChatState {
  messages: Message[];
  user: User | null;
  conversations: Record<string, Message[]>;
  conversationMeta: Record<string, ConversationMeta>;
  presenceNotices: Record<string, PresenceNotice[]>;
  onlineVisitors: Set<string>;
  typingUserIds: Set<string>;
  isChatFocused: boolean;
  selectedVisitorId: string | null;
  role: UserRole | null;
  setUser: (user: User) => void;
  setRole: (role: UserRole) => void;
  sendMessage: (message: Omit<Message, "id" | "timestamp">) => Promise<boolean>;
  receiveMessage: (message: Message) => void;
  mergeHistory: (id: string, messages: Message[], oldest?: number) => void;
  setSelectedVisitorId: (id: string | null) => void;
  setIsChatFocused: (focused: boolean) => void;
  updateOnlineStatus: (id: string, online: boolean) => void;
  setOnlineVisitors: (ids: string[]) => void;
  setTypingUser: (id: string, typing: boolean) => void;
  upsertConversationMeta: (meta: ConversationMeta) => void;
  setOperatorLastRead: (id: string, sequence: number) => void;
  addPresenceNotice: (conversationId: string, kind: "left" | "returned") => void;
  clearChat: () => void;
}
const merge = (existing: Message[], incoming: Message[]) =>
  [...new Map([...existing, ...incoming].map((message) => [message.id, message])).values()]
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  user: null,
  conversations: {},
  conversationMeta: {},
  presenceNotices: {},
  onlineVisitors: new Set(),
  typingUserIds: new Set(),
  isChatFocused: true,
  selectedVisitorId: null,
  role: null,
  setUser: (user) => set({ user, role: user.role }),
  setRole: (role) => set({ role }),
  sendMessage: (message) => sendChatMessage(message),
  receiveMessage: (m) => {
    get().setTypingUser(m.senderId, false);
    if (get().user?.role === UserRole.ADMIN)
      get().setTypingUser(m.conversationId, false);
    get().mergeHistory(m.conversationId, [m]);
  },
  mergeHistory: (id, incoming, oldest) =>
    set((s) => {
      if (s.role !== UserRole.ADMIN)
        return { messages: merge(s.messages, incoming) };
      const existing = s.conversations[id] || [];
      const messages = merge(
        oldest === undefined ? existing : existing.filter((m) => (m.sequence ?? 0) >= oldest),
        incoming,
      );
      const last = messages.at(-1);
      const meta = s.conversationMeta[id];
      return {
        conversations: { ...s.conversations, [id]: messages },
        conversationMeta: last && (last.sequence ?? 0) >= (meta?.lastSequence ?? 0)
          ? {
              ...s.conversationMeta,
              [id]: {
                ...meta,
                id,
                lastActivityAt: last.timestamp,
                lastPreview: last.content,
                lastSenderId: last.senderId,
                lastSequence: last.sequence,
              },
            }
          : s.conversationMeta,
      };
    }),
  setSelectedVisitorId: (selectedVisitorId) =>
    set({ selectedVisitorId, typingUserIds: new Set() }),
  setIsChatFocused: (isChatFocused) => set({ isChatFocused }),
  updateOnlineStatus: (id, online) =>
    set((s) => {
      const ids = new Set(s.onlineVisitors);
      if (online) ids.add(id);
      else ids.delete(id);
      return { onlineVisitors: ids };
    }),
  setOnlineVisitors: (ids) => set({ onlineVisitors: new Set(ids) }),
  setTypingUser: (id, typing) =>
    set((s) => {
      const ids = new Set(s.typingUserIds);
      if (typing) ids.add(id);
      else ids.delete(id);
      return { typingUserIds: ids };
    }),
  upsertConversationMeta: (meta) =>
    set((s) => {
      const previous = s.conversationMeta[meta.id];
      const latest = (previous?.lastSequence ?? 0) > (meta.lastSequence ?? 0)
        ? { ...meta, ...previous }
        : { ...previous, ...meta };
      return {
        conversationMeta: {
          ...s.conversationMeta,
          [meta.id]: {
            ...latest,
            operatorLastReadSequence: Math.max(
              previous?.operatorLastReadSequence ?? 0,
              meta.operatorLastReadSequence ?? 0,
            ),
          },
        },
      };
    }),
  setOperatorLastRead: (id, sequence) =>
    set((s) => ({
      conversationMeta: {
        ...s.conversationMeta,
        [id]: {
          ...(s.conversationMeta[id] || { id }),
          id,
          operatorLastReadSequence: Math.max(
            s.conversationMeta[id]?.operatorLastReadSequence ?? 0,
            sequence,
          ),
        },
      },
    })),
  addPresenceNotice: (conversationId, kind) =>
    set((s) => {
      const notice: PresenceNotice = {
        id: `${conversationId}-${kind}-${Date.now()}`,
        conversationId,
        kind,
        timestamp: Date.now(),
      };
      return {
        presenceNotices: {
          ...s.presenceNotices,
          [conversationId]: [
            ...(s.presenceNotices[conversationId] || []),
            notice,
          ].slice(-20),
        },
      };
    }),
  clearChat: () =>
    set({
      messages: [],
      conversations: {},
      conversationMeta: {},
      presenceNotices: {},
      typingUserIds: new Set(),
    }),
}));
