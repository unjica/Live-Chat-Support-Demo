from pathlib import Path

def edit(path, old, new):
    file = Path(path)
    source = file.read_text()
    assert source.count(old) == 1, (path, old)
    file.write_text(source.replace(old, new))

edit("backend/src/chat.service.ts", '    const pageSize = 50;', '''    const pageSize = 50;
    const full = process.env.AUDIT_VARIANT !== "C";''')
edit("backend/src/chat.service.ts", '      take: pageSize + 1,', '      take: full ? undefined : pageSize + 1,')
edit("backend/src/chat.service.ts", '''    const hasMore = rows.length > pageSize;
    const page = rows.slice(0, pageSize).reverse();''', '''    const hasMore = !full && rows.length > pageSize;
    const page = (full ? rows : rows.slice(0, pageSize)).reverse();''')
edit("backend/src/chat.gateway.ts", '    return { ok: true, ...page };\n  }\n  @SubscribeMessage("mark_read")', '''    if (process.env.AUDIT_VARIANT === "A" && user?.role === "admin" && last) {
      const start = performance.now();
      const marked = await this.markRead(s, { conversationId: dto.conversationId, sequence: last.sequence });
      return { ok: true, ...page, operatorLastReadSequence: marked.operatorLastReadSequence,
        auditReadMs: performance.now() - start };
    }
    return { ok: true, ...page };
  }
  @SubscribeMessage("mark_read")''')
edit("backend/src/prisma.service.ts", '  async onModuleInit() {', '''  constructor() {
    super({ log: process.env.AUDIT_SQL === "1" ? ["query"] : [] });
  }
  async onModuleInit() {''')
