import { checkChanges } from "./changes.js";

const args = process.argv.slice(2);
const base = args.find(arg => !arg.startsWith("-")) ?? "HEAD";
const errors = checkChanges(base, args.includes("--staged"));
if (errors.length) {
  process.stderr.write(errors.join("\n") + "\n");
  process.exitCode = 1;
} else {
  process.stdout.write("Architecture checks passed against " + base + "\n");
}
