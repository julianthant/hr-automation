import { join } from "node:path";
import { argv } from "node:process";
import { buildDesktopBundle, buildDesktopEntry } from "../../../../tooling/desktop/build.mjs";

const desktop = argv[2];
await buildDesktopBundle("worker", desktop);
await buildDesktopEntry("src/core/daemon/worker-launch.ts", join(desktop, "launcher.mjs"));
