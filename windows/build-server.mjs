import { buildDesktopBundle } from "../tooling/desktop/build.mjs";

await buildDesktopBundle("worker");
await buildDesktopBundle("server");
