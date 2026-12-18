process.env.TZ = "America/Los_Angeles";

process.env.TIMEKEEPER_NAME ??= "test-timekeeper";

const loader = new URL("./fixtures/offline-loader.ts", import.meta.url);
process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import=${loader.href}`].filter(Boolean).join(" ");
