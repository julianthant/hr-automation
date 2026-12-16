import type { Finding } from "./limits.js";
import { inspectSource } from "./source.js";

const markup = /<!--[\s\S]*?-->|<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
const stringsAndComments = /@"(?:""|[^"])*"|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const css = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\*[\s\S]*?\*\//g;
const shell = /"(?:\\[\s\S]|[^"\\])*"|'[^']*'|(?:^|(?<=\s))#(?!\!)[^\n]*/gm;

export const supported = /\.(?:[mc]?[jt]sx?|css|html?|cs|sh|ps1)$/i;

export function inspect(path: string, code: string): Finding[] {
  if (/\.[mc]?[jt]sx?$/i.test(path)) return inspectSource(path, code);
  const findings: Finding[] = [];
  const pattern = /\.html?$/i.test(path) ? markup : /\.css$/i.test(path) ? css :
    /\.cs$/i.test(path) ? stringsAndComments : shell;
  for (const match of code.matchAll(pattern)) {
    const [token, tag, attrs, body] = match;
    if (/^["'@]/.test(token)) continue;
    const line = code.slice(0, match.index).split("\n").length;
    if (tag) {
      if (/\btype=["'](?:application\/(?:ld\+)?json|importmap)["']/i.test(attrs)) continue;
      const suffix = tag.toLowerCase() === "style" ? ".css" : ".js";
      for (const item of inspect(path + suffix, body)) {
        findings.push({ ...item, line: line - 1 + item.line });
      }
    } else {
      findings.push({ line, key: "comment:" + token, message: "Code comments are prohibited." });
    }
  }
  return findings;
}
