import { resolve } from "node:path";

export function canonicalSourcePath(path: string): string {
  return resolve(path);
}
