/**
 * Quét tĩnh (AST) kiểm tra mọi điểm vào server đã gọi cổng chủ sở hữu (D8, mục 7 đặc tả).
 *
 * Luật cho server action/query và route handler đã export:
 *  - phải là hàm async (khai báo, arrow hoặc function expression);
 *  - lệnh `await` ĐẦU TIÊN trong thân phải là `requireOwner*()` và trước nó không có lời gọi hàm nào khác;
 *  - export giá trị không phải hàm (hoặc bọc/gán lại hàm) bị coi là vi phạm vì không kiểm được;
 *  - re-export chỉ được phép từ module tương đối (chính file đó cũng bị quét);
 *  - ngoại lệ có chủ đích: comment `// auth-exempt: <lý do>` ngay trên khai báo.
 */
import ts from "typescript";

export const GUARD_NAMES = ["requireOwner", "requireOwnerForAction", "requireOwnerForRoute"];
export const ROUTE_GUARD_NAMES = ["requireOwnerForRoute"];

export interface Violation {
  name: string;
  reason: string;
}

function parse(source: string, fileName = "x.ts"): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function hasExportModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function hasDefaultModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
  );
}

function isAsync(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
  );
}

function isExempt(node: ts.Node, sf: ts.SourceFile): boolean {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
  return ranges.some((r) => /auth-exempt:\s*\S+/.test(sf.text.slice(r.pos, r.end)));
}

function calleeName(call: ts.CallExpression): string | undefined {
  const e = call.expression;
  return ts.isIdentifier(e) ? e.text : undefined;
}

/** Kiểm thân hàm: await đầu tiên phải là guard, và không có lời gọi nào trước đó. */
function checkBody(fn: ts.FunctionLikeDeclaration, guards: string[]): string | null {
  if (!isAsync(fn)) return "không phải hàm async nên không thể `await` cổng chủ sở hữu";
  const body = fn.body;
  if (!body) return "không có thân hàm";

  let firstAwait: ts.AwaitExpression | undefined;
  let firstOtherCall: ts.CallExpression | undefined;

  const visit = (node: ts.Node) => {
    if (firstAwait) return;
    // Không đi vào hàm lồng nhau (callback chưa chắc chạy trước).
    if (node !== body && ts.isFunctionLike(node)) return;
    if (ts.isAwaitExpression(node)) {
      firstAwait = node;
      return;
    }
    if (ts.isCallExpression(node)) firstOtherCall ??= node;
    ts.forEachChild(node, visit);
  };
  if (ts.isBlock(body)) body.statements.forEach(visit);
  else visit(body);

  if (!firstAwait) return `không có \`await ${guards[0]}()\``;
  const inner = firstAwait.expression;
  const guardCall = ts.isCallExpression(inner) ? inner : undefined;
  const name = guardCall ? calleeName(guardCall) : undefined;
  if (!guardCall || !name || !guards.includes(name)) {
    return `\`await\` đầu tiên không phải ${guards.join(" / ")}`;
  }
  // `firstOtherCall` được ghi nhận trước khi gặp await chứa guard (cha trước con): bỏ chính guard.
  if (firstOtherCall && firstOtherCall !== guardCall) {
    const c = firstOtherCall;
    if (c.getStart() < guardCall.getStart()) {
      return `gọi \`${c.expression.getText()}(...)\` trước ${name}()`;
    }
  }
  return null;
}

function initializerFunction(decl: ts.VariableDeclaration): ts.FunctionLikeDeclaration | undefined {
  let init = decl.initializer;
  while (init && (ts.isParenthesizedExpression(init) || ts.isAsExpression(init))) {
    init = init.expression;
  }
  if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) return init;
  return undefined;
}

export interface ScanOptions {
  guards: string[];
  /** Tên export không phải hàm được phép (ví dụ cấu hình route: dynamic, runtime…). */
  allowedValueExports?: string[];
  /** Chỉ kiểm các tên này (route handler: GET, POST…); export khác phải nằm trong allowedValueExports. */
  onlyNames?: string[];
}

export function scanSource(source: string, options: ScanOptions): Violation[] {
  const sf = parse(source);
  const violations: Violation[] = [];
  const allowedValues = new Set(options.allowedValueExports ?? []);
  const only = options.onlyNames ? new Set(options.onlyNames) : undefined;

  const check = (name: string, fn: ts.FunctionLikeDeclaration, node: ts.Node) => {
    if (isExempt(node, sf)) return;
    const reason = checkBody(fn, options.guards);
    if (reason) violations.push({ name, reason });
  };
  const rejectUncheckable = (name: string, node: ts.Node, reason: string) => {
    if (allowedValues.has(name) || isExempt(node, sf)) return;
    violations.push({ name, reason });
  };

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && hasExportModifier(stmt)) {
      const name = hasDefaultModifier(stmt) ? "default" : (stmt.name?.text ?? "default");
      if (only && !only.has(name)) {
        rejectUncheckable(name, stmt, "export không được phép trong file này");
        continue;
      }
      check(name, stmt, stmt);
    } else if (ts.isVariableStatement(stmt) && hasExportModifier(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        const name = decl.name.getText(sf);
        const fn = initializerFunction(decl);
        if (only && !only.has(name)) {
          rejectUncheckable(name, stmt, "export không được phép trong file này");
        } else if (fn) check(name, fn, stmt);
        else rejectUncheckable(name, stmt, "export không phải hàm trực tiếp, không kiểm được cổng");
      }
    } else if (ts.isExportAssignment(stmt)) {
      const e = stmt.expression;
      if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) check("default", e, stmt);
      else rejectUncheckable("default", stmt, "export default không phải hàm trực tiếp");
    } else if (ts.isExportDeclaration(stmt)) {
      if (stmt.isTypeOnly) continue;
      const spec = stmt.moduleSpecifier;
      const relative = spec && ts.isStringLiteral(spec) && spec.text.startsWith(".");
      if (relative) continue; // module đích cũng bị quét
      rejectUncheckable(
        stmt.getText(sf).slice(0, 60),
        stmt,
        "re-export từ module ngoài/cục bộ, không kiểm được",
      );
    }
  }
  return violations;
}

/** `true` nếu thân file có gọi hàm tên trong `names` (dùng cho page/layout). */
export function callsAny(source: string, names: string[]): boolean {
  const sf = parse(source, "x.tsx");
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const name = calleeName(n);
      if (name && names.includes(name)) found = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** `true` nếu có `export const dynamic = "force-dynamic"`. */
export function exportsForceDynamic(source: string): boolean {
  const sf = parse(source, "x.tsx");
  return sf.statements.some(
    (s) =>
      ts.isVariableStatement(s) &&
      hasExportModifier(s) &&
      s.declarationList.declarations.some(
        (d) =>
          d.name.getText(sf) === "dynamic" &&
          d.initializer !== undefined &&
          ts.isStringLiteral(d.initializer) &&
          d.initializer.text === "force-dynamic",
      ),
  );
}
