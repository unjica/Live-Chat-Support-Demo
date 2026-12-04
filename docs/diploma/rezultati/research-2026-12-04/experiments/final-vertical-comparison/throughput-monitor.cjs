const { monitorEventLoopDelay } = require("node:perf_hooks");
const delay = monitorEventLoopDelay({resolution: 10});
delay.enable();
setInterval(() => {
  process.stdout.write(JSON.stringify({
    probe: "loop", epochMs: Date.now(), p95Ms: delay.percentile(95)/1e6,
    maxMs: delay.max/1e6, samples: delay.count
  })+"\n");
  delay.reset();
}, 250).unref();
