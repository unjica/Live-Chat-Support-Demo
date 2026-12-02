from pathlib import Path
src = Path("scripts/bench/latency-and-concurrency.cjs").read_text()
src = src.replace('const { io }', 'const assert = require("node:assert/strict");\nconst { io }')
start = src.index('  const foreign =')
end = src.index('  const t3 =',start)
src = src[:start] + '''  const seen = vs.map(() => []);
  const operatorMessages = [];
  vs.forEach((s, i) => s.on("receive_message", (m) => seen[i].push(m)));
  op2.on("receive_message", (m) => operatorMessages.push(m));
''' + src[end:]
start = src.index('  // Order check:')
src = src[:start] + '''  const reader = mk();
  await conn(reader);
  assert((await ack(reader, "user_join", { role: "admin", secret: SECRET })).ok);
  const histories = [];
  for (const id of ids) histories.push(await ack(reader, "select_conversation", { conversationId: id }));
  console.log(JSON.stringify({ date: new Date().toISOString(), node: process.version, ids, sends, replies,
    seen, operatorMessages, histories, latency: { up, down, ackT }, connectMs, burstMs }));
  assert.equal(new Set(ids).size, VISITORS);
  assert.equal(operatorMessages.length, VISITORS * (PER_VISITOR + 1));
  assert.equal(new Set(operatorMessages.map(m => m.id)).size, operatorMessages.length);
  for (const [i, id] of ids.entries()) {
    const expected = [...sends.slice(i * PER_VISITOR, (i + 1) * PER_VISITOR), replies[i]];
    assert(expected.every(r => r.ok));
    const ordered = expected.map(r => r.message).sort((a, b) => a.sequence - b.sequence);
    assert.equal(new Set(ordered.map(m => m.id)).size, PER_VISITOR + 1);
    assert(ordered.every((m, j) => m.conversationId === id && (!j || m.sequence > ordered[j - 1].sequence)));
    for (const rows of [seen[i], operatorMessages.filter(m => m.conversationId === id), histories[i].history]) {
      assert.deepEqual(rows.map(m => [m.id, m.sequence, m.conversationId, m.content]),
        ordered.map(m => [m.id, m.sequence, m.conversationId, m.content]));
    }
    assert(histories[i].ok && !histories[i].hasMore);
  }
  vs.forEach(s => s.disconnect()); op2.disconnect(); reader.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
'''
Path("scripts/bench/strengthened-audit.cjs").write_text(src)
