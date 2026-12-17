import { readFileSync } from "node:fs";
import { join } from "node:path";

export function createMobileHtmlReader(path: string) {
  let html: string | undefined;
  return () => {
    if (!html) {
      try {
        html = readFileSync(path, "utf-8");
      } catch {
        html = "<!doctype html><html><body><h1>Capture client not found</h1></body></html>";
      }
    }
    return html;
  };
}

const heic2anyAssetPath = join(import.meta.dirname ?? ".", "../../../../node_modules/heic2any/dist/heic2any.min.js");
let heic2anyAssetCache: Buffer | undefined;

export function getHeic2anyAsset(): Buffer | undefined {
  if (heic2anyAssetCache) return heic2anyAssetCache;
  try {
    heic2anyAssetCache = readFileSync(heic2anyAssetPath);
    return heic2anyAssetCache;
  } catch {
    return undefined;
  }
}
