import { readFileSync } from "node:fs";
import ts from "typescript";

const methods = new Set([
  "locator", "getByRole", "getByLabel", "getByText", "getByPlaceholder", "getByTestId", "frameLocator",
]);

export function inlineSelectors(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const calls: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const method = ts.isPropertyAccessExpression(expr) ? expr.name :
        ts.isElementAccessExpression(expr) ? expr.argumentExpression : undefined;
      if (method && (ts.isIdentifier(method) || ts.isStringLiteralLike(method)) && methods.has(method.text)) {
        calls.push(node.getText(tree).replace(/\r?\n\s*/g, " "));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return calls;
}

export function collectInlineSelectors(files: string[]): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  for (const file of files) {
    const calls = inlineSelectors(file, readFileSync(file, "utf8"));
    if (calls.length) found[file] = calls;
  }
  return found;
}
