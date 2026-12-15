// Only preloaded by benchmark.mjs. No metrics endpoint in the running app.
process.on("message", message => {
  if (message !== "sample") return;
  const {user, system} = process.cpuUsage();
  process.send({
    cpuMs:Math.round((user + system) / 1000),
    rssMiB:Math.round(process.memoryUsage.rss() / 1048576),
  });
});
