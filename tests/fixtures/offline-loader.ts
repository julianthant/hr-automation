import { registerHooks } from "node:module";

const fixture = new URL("./offline-values.ts", import.meta.url).href;
const source = import.meta.resolve("@hr-automation/platform/private-data");

registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    if (result.url === source && context.parentURL !== fixture) {
      return { url: fixture, shortCircuit: true };
    }
    return result;
  },
});
