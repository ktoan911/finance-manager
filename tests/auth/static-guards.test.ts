/**
 * Test tĩnh: mọi điểm vào server phải gọi cổng chủ sở hữu (D8). Đỏ khi có hàm/route/page mới
 * quên kiểm tra. Khi thư mục chưa có file nào thì test vẫn xanh (chưa có gì để quét).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  callsAny,
  exportsForceDynamic,
  GUARD_NAMES,
  ROUTE_GUARD_NAMES,
  scanSource,
} from "./support/scan-guards";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const isSource = (f: string) =>
  /\.(ts|tsx)$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f) && !f.endsWith(".d.ts");
const rel = (f: string) => relative(ROOT, f).split(sep).join("/");

describe("scanner self-check (phải đỏ khi quên cổng)", () => {
  const opts = { guards: GUARD_NAMES };
  const flags = (src: string) => scanSource(src, opts).length > 0;

  it("accepts a correct guard-first function", () => {
    expect(
      flags(`export async function a() { const o = await requireOwner(); return db.q(o); }`),
    ).toBe(false);
    expect(flags(`export const a = async () => { await requireOwner(); await db.q(); };`)).toBe(
      false,
    );
    expect(
      flags(
        `export async function a() { const r = await requireOwnerForAction(); if (!r.ok) return r; }`,
      ),
    ).toBe(false);
  });
  it("flags missing, late, indirect or non-async guards", () => {
    expect(flags(`export async function a() { return db.q(); }`)).toBe(true);
    expect(
      flags(`export async function a() { const x = await db.q(); await requireOwner(); }`),
    ).toBe(true);
    expect(flags(`export async function a() { const p = getDb(); await requireOwner(); }`)).toBe(
      true,
    );
    expect(flags(`export function a() { requireOwner(); return 1; }`)).toBe(true);
    expect(flags(`export async function a() { await helper(); }`)).toBe(true);
    expect(
      flags(`export async function a() { return [1].map(async () => { await requireOwner(); }); }`),
    ).toBe(true);
    expect(flags(`export const a = withAuth(async () => 1);`)).toBe(true);
    expect(flags(`export const a = 5;`)).toBe(true);
    expect(flags(`export { x } from "some-lib";`)).toBe(true);
    expect(flags(`export default async function () { return 1; }`)).toBe(true);
  });
  it("ignores types, relative re-exports and explicit exemptions", () => {
    expect(flags(`export type T = number; export interface I { a: 1 }`)).toBe(false);
    expect(flags(`export { x } from "./x";`)).toBe(false);
    expect(
      flags(
        `// auth-exempt: hàm thuần không đụng dữ liệu\nexport async function a() { return 1; }`,
      ),
    ).toBe(false);
  });
  it("route handlers require requireOwnerForRoute and only known exports", () => {
    const route = {
      guards: ROUTE_GUARD_NAMES,
      onlyNames: ["GET", "POST"],
      allowedValueExports: ["dynamic", "runtime"],
    };
    expect(
      scanSource(
        `export const dynamic = "force-dynamic"; export async function GET() { const a = await requireOwnerForRoute(); if (!a.ok) return a.response; }`,
        route,
      ),
    ).toEqual([]);
    expect(scanSource(`export async function GET() { await requireOwner(); }`, route)).toHaveLength(
      1,
    );
    expect(
      scanSource(`export async function DELETE() { await requireOwnerForRoute(); }`, route),
    ).toHaveLength(1);
  });
  it("detects force-dynamic and guard calls on pages", () => {
    expect(exportsForceDynamic(`export const dynamic = "force-dynamic";`)).toBe(true);
    expect(exportsForceDynamic(`export const dynamic = "auto";`)).toBe(false);
    expect(
      callsAny(`export default async function P(){ await requireOwner(); }`, GUARD_NAMES),
    ).toBe(true);
    expect(callsAny(`export default function P(){ return null; }`, GUARD_NAMES)).toBe(false);
  });
});

describe("server actions and queries call requireOwner first (D8)", () => {
  const files = [
    ...walk(join(SRC, "server", "actions")),
    ...walk(join(SRC, "server", "queries")),
  ].filter(isSource);
  it.each(files.length ? files.map(rel) : ["(chưa có file nào để quét)"])("%s", (file) => {
    if (!files.length) return;
    const violations = scanSource(readFileSync(join(ROOT, file), "utf8"), { guards: GUARD_NAMES });
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });
});

describe("route handlers call requireOwnerForRoute (D8)", () => {
  const files = walk(join(SRC, "app", "api"))
    .filter((f) => /[\\/]route\.tsx?$/.test(f))
    .filter((f) => !rel(f).startsWith("src/app/api/auth/"));
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
  it.each(files.length ? files.map(rel) : ["(chưa có route nào để quét)"])("%s", (file) => {
    if (!files.length) return;
    const violations = scanSource(readFileSync(join(ROOT, file), "utf8"), {
      guards: ROUTE_GUARD_NAMES,
      onlyNames: METHODS,
      allowedValueExports: [
        "dynamic",
        "runtime",
        "revalidate",
        "fetchCache",
        "maxDuration",
        "preferredRegion",
        "dynamicParams",
      ],
    });
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });
});

describe("pages are owner-gated and dynamic (D8)", () => {
  const appDir = join(SRC, "app");
  const pages = walk(appDir).filter(
    (f) =>
      /[\\/]page\.tsx?$/.test(f) &&
      !rel(f).startsWith("src/app/(auth)/") &&
      !rel(f).startsWith("src/app/api/"),
  );
  /** Chính page + các layout tổ tiên bên dưới src/app (layout gốc bao cả /login nên không tính). */
  function chain(page: string): string[] {
    const result = [page];
    let dir = join(page, "..");
    while (dir !== appDir && dir.startsWith(appDir)) {
      for (const ext of ["tsx", "ts"]) {
        const layout = join(dir, `layout.${ext}`);
        if (existsSync(layout)) result.push(layout);
      }
      dir = join(dir, "..");
    }
    return result;
  }
  it.each(pages.length ? pages.map(rel) : ["(chưa có page nào để quét)"])("%s", (file) => {
    if (!pages.length) return;
    const sources = chain(join(ROOT, file)).map((f) => readFileSync(f, "utf8"));
    expect(
      sources.some((s) => callsAny(s, GUARD_NAMES)),
      "page hoặc layout tổ tiên phải gọi requireOwner()",
    ).toBe(true);
    expect(
      sources.some((s) => exportsForceDynamic(s)),
      'page hoặc layout tổ tiên phải `export const dynamic = "force-dynamic"`',
    ).toBe(true);
  });
});
