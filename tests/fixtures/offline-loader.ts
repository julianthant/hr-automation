import { registerHooks } from "node:module";

const fixture = new URL("./offline-values.ts", import.meta.url).href;
const source = new URL("../../src/private-data.ts", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === fixture && specifier === "../../src/private-data.js") {
      return { url: source, shortCircuit: true };
    }
    const result = nextResolve(specifier, context);
    if (result.url === source && context.parentURL !== fixture) {
      return { url: fixture, shortCircuit: true };
    }
    return result;
  },
});
