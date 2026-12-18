import { isBuiltin } from "node:module";
import { parseAndGenerateServices } from "@typescript-eslint/typescript-estree";
import ts from "typescript";
import { fileBudget, measure, type Finding } from "./limits.js";

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

function callName(expression: ts.Expression): string {
  if (!ts.isParenthesizedExpression(expression)) return expression.getText().slice(0, 80);
  return printer.printNode(ts.EmitHint.Expression, expression, expression.getSourceFile()).slice(0, 80);
}

function owner(node: ts.Node): string {
  const parts: string[] = [];
  for (let parent: ts.Node | undefined = node; parent; parent = parent.parent) {
    if (ts.isFunctionLike(parent) || ts.isClassLike(parent) ||
        ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) ||
        ts.isPropertyDeclaration(parent)) {
      if (parent.name) parts.push(parent.name.getText());
    } else if (ts.isCallExpression(parent)) {
      parts.push(callName(parent.expression));
    }
  }
  return parts.reverse().join(".") || "<anonymous>";
}

function isEffect(node: ts.Node): boolean {
  if (ts.isIdentifier(node)) return node.text === "useEffect";
  if (!ts.isStringLiteralLike(node) || node.text !== "useEffect") return false;
  const parent = node.parent;
  return ts.isElementAccessExpression(parent) || ts.isBindingElement(parent) ||
    ts.isComputedPropertyName(parent) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent);
}

function effectKey(node: ts.Node): string {
  let target = node.parent;
  if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) target = target.parent;
  return "effect:" + owner(node) + ":" + target.getText();
}

function runtimeDependency(node: ts.Node): string | undefined {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    const bindings = clause?.namedBindings;
    if (clause?.isTypeOnly || (!clause?.name && bindings && ts.isNamedImports(bindings) &&
        bindings.elements.length && bindings.elements.every(item => item.isTypeOnly))) return;
    if (ts.isStringLiteral(node.moduleSpecifier)) return node.moduleSpecifier.text;
  }
  if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) {
    if (node.exportClause && ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.every(item => item.isTypeOnly)) return;
    if (ts.isStringLiteral(node.moduleSpecifier)) return node.moduleSpecifier.text;
  }
  if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) return node.expression.text;
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
    const arg = node.arguments[0];
    if (arg && ts.isStringLiteralLike(arg)) return arg.text;
  }
}

function serverOnly(name: string): boolean {
  if (/(?:^|\/)(?:private-data(?:\.[jt]s)?(?:[?#]|$)|private\/|config\/settings\.json)/i.test(name)) return true;
  return /^@hr-automation\/(tracker|platform|runtime|browser|services|systems|workflows|operations)(\/|$)/.test(name) || isBuiltin(name) || /^(?:node:|(?:@napi-rs\/keyring|playwright(?:-core)?|better-sqlite3)(?:\/|$))/.test(name);
}

export function inspectSource(path: string, code: string): Finding[] {
  const { ast, services } = parseAndGenerateServices(code, {
    filePath: path, project: false, comment: true, loc: true, preserveNodeMaps: true,
  });
  const source = services.esTreeNodeToTSNodeMap.get(ast);
  const findings: Finding[] = ast.comments.map(comment => ({
    line: comment.loc.start.line,
    key: "comment:" + comment.type + ":" + comment.value,
    message: "Move explanations to docs or a focused test. Code comments are prohibited.",
  }));
  const kind = fileBudget(path);
  const dashboard = /^(?:(?:temp_)?src\/dashboard|apps\/dashboard\/src)\//.test(path);
  const lineAt = (pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;
  if (kind) measure(findings, kind, 1, lineAt(code.trimEnd().length));
  function visit(node: ts.Node): void {
    if (isEffect(node)) findings.push({
      line: lineAt(node.getStart()), key: effectKey(node),
      message: "App-owned useEffect is prohibited. Use derivation, events or an external store.",
    });
    if (ts.isFunctionLike(node) && "body" in node && node.body) {
      const line = lineAt(node.getStart());
      const suite = kind === "test" && ts.isCallExpression(node.parent) &&
        /^(describe|suite)(\.|$)/.test(node.parent.expression.getText());
      if (!suite) measure(findings, "function", line, lineAt(node.end - 1) - line + 1, owner(node));
    }
    const module = dashboard && runtimeDependency(node);
    if (module && serverOnly(module)) findings.push({
      line: lineAt(node.getStart()), key: "server:" + module,
      message: "Keep " + module + " in the backend. The dashboard may import types only.",
    });
    ts.forEachChild(node, visit);
  }
  visit(source);
  return findings;
}
