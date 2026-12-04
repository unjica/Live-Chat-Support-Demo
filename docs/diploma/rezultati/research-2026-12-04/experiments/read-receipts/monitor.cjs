const { monitorEventLoopDelay } = require("node:perf_hooks");
const { Adapter } = require("/app/node_modules/socket.io-adapter");
const broadcast = Adapter.prototype.broadcast;
Adapter.prototype.broadcast = function(packet, opts) {
  const name = packet.data?.[0];
  if (typeof name === "string")
    process.stdout.write(JSON.stringify({ probe: "broadcast", epochMs: Date.now(), event: name })+"\n");
  return broadcast.call(this, packet, opts);
};
const delay = monitorEventLoopDelay({resolution: 10});
delay.enable();
setInterval(() => {
  process.stdout.write(JSON.stringify({
    probe: "loop", epochMs: Date.now(), p95Ms: delay.percentile(95)/1e6,
    maxMs: delay.max/1e6, samples: delay.count
  })+"\n");
  delay.reset();
}, 250).unref();
