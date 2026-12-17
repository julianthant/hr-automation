import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { argv } from "node:process";
import { buildDesktopBundle, buildDesktopEntry } from "../../../../tooling/desktop/build.mjs";

const desktop = argv[2];
await buildDesktopBundle("worker", desktop);
await buildDesktopEntry(fileURLToPath(import.meta.resolve("@hr-automation/runtime/daemon/worker-launch")), join(desktop, "launcher.mjs"));
