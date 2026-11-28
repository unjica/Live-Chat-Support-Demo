import {
  Catch,
  Logger,
  UnauthorizedException,
  ArgumentsHost,
  ExceptionFilter,
  UseFilters,
  UseGuards,
  CanActivate,
  ExecutionContext,
  Injectable,
} from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from "@nestjs/websockets";
import { plainToInstance } from "class-transformer";
import { validateOrReject } from "class-validator";
import { Server, Socket } from "socket.io";
import { ChatService, Identity } from "./chat.service";
import { ConversationDto, HistoryDto, JoinDto, MarkReadDto, MessageDto } from "./dto";
class SocketRateLimited extends Error {
  constructor(readonly retryAfterMs: number) {
    super("Socket event rate limit exceeded");
  }
}
@Catch()
export class SocketErrors implements ExceptionFilter {
  private readonly logger = new Logger(SocketErrors.name);
  catch(error: unknown, host: ArgumentsHost) {
    const ack = host.getArgByIndex(2);
    if (error instanceof SocketRateLimited) {
      if (typeof ack === "function")
        ack({
          ok: false,
          code: "RATE_LIMITED",
          error: "Socket event rate limit reached. Try again shortly.",
          retryAfterMs: error.retryAfterMs,
        });
      return;
    }
    // Do not log payloads, credentials, database URLs or raw exception messages.
    this.logger.error(
      `Socket request rejected (${error instanceof Error ? error.constructor.name : "validation or unknown error"})`,
      error instanceof Error
        ? error.stack
            ?.split("\n")
            .filter((line) => line.trimStart().startsWith("at "))
            .join("\n")
        : undefined,
    );
    host
      .switchToWs()
      .getClient<Socket>()
      .emit("error", "Request rejected. Check credentials and input.");
    if (typeof ack === "function")
      ack({
        ok: false,
        error: "Request rejected",
        ...(error instanceof UnauthorizedException ? { code: "UNAUTHORIZED" } : {}),
      });
  }
}
// Per-connection fixed windows: rejected requests count too, before DTO/DB work.
@Injectable()
export class SocketRateLimit implements CanActivate {
  canActivate(context: ExecutionContext) {
    const socket = context.switchToWs().getClient<Socket>();
    const now = Date.now();
    const key = context.getHandler().name === "join" ? "joins" : "events";
    const limit = key === "joins" ? 5 : 120;
    const bucket = socket.data[key];
    if (!bucket || now >= bucket.reset) socket.data[key] = { count: 0, reset: now + 60000 };
    if (++socket.data[key].count > limit)
      throw new SocketRateLimited(socket.data[key].reset - now);
    return true;
  }
}
@UseGuards(SocketRateLimit)
@UseFilters(new SocketErrors())
@WebSocketGateway({ maxHttpBufferSize: 16384 })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private offeredSequences = new WeakMap<Socket, Map<string, number>>();
  private pendingSends = new Map<string, Promise<unknown>>();
  private typingTimers = new Map<
    string,
    Map<string, ReturnType<typeof setTimeout>>
  >();
  constructor(private chat: ChatService) {}
  private async dto<T extends object>(
    type: new () => T,
    raw: unknown,
  ): Promise<T> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new Error("Invalid payload");
    const dto = plainToInstance(type, raw);
    await validateOrReject(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    return dto;
  }
  private user(s: Socket): Identity | undefined {
    return s.data.user;
  }
  handleConnection(s: Socket) {
    s.onAnyOutgoing((event, message: ReturnType<ChatService["format"]>) => {
      if (event === "receive_message" && this.user(s)?.role === "admin")
        this.offerSequence(s, message.conversationId, message.sequence);
    });
  }
  private offerSequence(s: Socket, id: string, sequence: number) {
    const sequences = this.offeredSequences.get(s) ?? new Map<string, number>();
    sequences.set(id, Math.max(sequences.get(id) ?? 0, sequence));
    this.offeredSequences.set(s, sequences);
  }
  private online() {
    return [
      ...new Set(
        [...this.server.sockets.sockets.values()]
          .map((s) => this.user(s))
          .filter((u) => u?.role === "visitor")
          .map((u) => u!.conversationId!),
      ),
    ];
  }
  @SubscribeMessage("user_join")
  async join(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    if (this.user(s) || s.data.joining) throw new Error("Already joined");
    s.data.joining = true;
    try {
      const result = await this.chat.join(await this.dto(JoinDto, raw));
      if (!s.connected) throw new Error("Socket disconnected during join");
      s.data.user = result.identity;
      if (result.identity.expiresAt) {
        const expire = () => {
          const remaining = result.identity.expiresAt! - Date.now();
          if (remaining <= 0) s.disconnect(true);
          else s.data.expiryTimer = setTimeout(expire, Math.min(remaining, 2147483647));
        };
        expire();
      }
      if (result.identity.role === "admin") await s.join("operators");
      else await s.join(`conv:${result.identity.conversationId}`);
      const conversations =
        result.identity.role === "admin" ? await this.chat.list() : [];
      const page = result.identity.conversationId
        ? await this.chat.history({ conversationId: result.identity.conversationId })
        : { history: [], nextCursor: null, hasMore: false };
      const online = this.online();
      this.server.to("operators").emit("conversations", await this.chat.list());
      this.server.to("operators").emit("visitors_online", online);
      if (result.identity.role === "visitor" && result.identity.conversationId)
        this.server.to("operators").emit("visitor_presence", {
          conversationId: result.identity.conversationId,
          online: true,
        });
      return {
        ok: true,
        ...result,
        conversations,
        ...page,
        online: result.identity.role === "admin" ? online : [],
      };
    } catch (error: unknown) {
      clearTimeout(s.data.expiryTimer);
      delete s.data.user;
      for (const room of [...s.rooms]) {
        if (room !== s.id) await s.leave(room);
      }
      this.server.to("operators").emit("visitors_online", this.online());
      throw error;
    } finally {
      s.data.joining = false;
    }
  }
  @SubscribeMessage("select_conversation")
  async select(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    const dto = await this.dto(HistoryDto, raw);
    if (dto.cursor !== undefined && dto.after !== undefined && dto.cursor <= dto.after)
      throw new Error("Invalid history range");
    const user = this.user(s);
    await this.chat.authorize(user, dto.conversationId);
    const page = await this.chat.history(dto);
    const last = page.history.at(-1);
    if (user?.role === "admin" && last)
      this.offerSequence(s, dto.conversationId, last.sequence);
    return { ok: true, ...page };
  }
  @SubscribeMessage("mark_read")
  async markRead(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    const { conversationId, sequence } = await this.dto(MarkReadDto, raw);
    const user = this.user(s);
    // The client acknowledges receipt, bounded by messages offered on this connection.
    if (user?.role === "admin" && sequence > (this.offeredSequences.get(s)?.get(conversationId) ?? 0))
      throw new Error("Read sequence was not offered");
    const marked = await this.chat.markRead(user, conversationId, sequence);
    this.server.to("operators").emit("conversation_read", marked);
    return { ok: true, ...marked };
  }
  @SubscribeMessage("send_message")
  async send(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    const dto = await this.dto(MessageDto, raw);
    if (!dto.content.trim()) throw new Error("Empty message");
    const user = this.user(s);
    await this.chat.authorize(user, dto.conversationId);
    const id = dto.conversationId;
    // Sequence allocation, commit and broadcast must stay ordered per thread
    // so the browser can checkpoint the last delivered sequence.
    const previous = this.pendingSends.get(id);
    const sending = (async () => {
      await previous?.catch(() => {});
      const saved = await this.chat.save(user!, dto);
      const message = this.chat.format(saved.message);
      if (saved.created)
        this.server.to(`conv:${id}`).to("operators").emit("receive_message", message);
      return { ok: true, message };
    })();
    this.pendingSends.set(id, sending);
    try {
      return await sending;
    } finally {
      if (this.pendingSends.get(id) === sending) this.pendingSends.delete(id);
    }
  }
  private async typing(s: Socket, raw: unknown, event: string) {
    const dto = await this.dto(ConversationDto, raw);
    await this.chat.authorize(this.user(s), dto.conversationId);
    const payload = {
      id: this.user(s)!.id,
      conversationId: dto.conversationId,
    };
    const timers = this.typingTimers.get(s.id) || new Map();
    clearTimeout(timers.get(dto.conversationId));
    timers.delete(dto.conversationId);
    if (event === "user_typing")
      timers.set(
        dto.conversationId,
        setTimeout(() => {
          s.to(`conv:${dto.conversationId}`)
            .to("operators")
            .emit("user_stopped_typing", payload);
          timers.delete(dto.conversationId);
        }, 5000),
      );
    this.typingTimers.set(s.id, timers);
    s.to(`conv:${dto.conversationId}`).to("operators").emit(event, payload);
    return { ok: true };
  }
  @SubscribeMessage("typing_start")
  start(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    return this.typing(s, raw, "user_typing");
  }
  @SubscribeMessage("typing_stop")
  stop(@ConnectedSocket() s: Socket, @MessageBody() raw: unknown) {
    return this.typing(s, raw, "user_stopped_typing");
  }
  handleDisconnect(s: Socket) {
    clearTimeout(s.data.expiryTimer);
    const user = this.user(s);
    const timers = this.typingTimers.get(s.id);
    timers?.forEach((timer, id) => {
      clearTimeout(timer);
      this.server
        .to(`conv:${id}`)
        .to("operators")
        .emit("user_stopped_typing", { id: user?.id, conversationId: id });
    });
    this.typingTimers.delete(s.id);
    if (user?.conversationId)
      this.server
        .to(`conv:${user.conversationId}`)
        .to("operators")
        .emit("user_stopped_typing", {
          id: user.id,
          conversationId: user.conversationId,
        });
    const online = this.online();
    this.server.to("operators").emit("visitors_online", online);
    if (user?.role === "visitor" && user.conversationId && !online.includes(user.conversationId))
      this.server.to("operators").emit("visitor_presence", {
        conversationId: user.conversationId,
        online: false,
      });
  }
}
