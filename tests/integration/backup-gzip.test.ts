/** D17: sao lưu/khôi phục qua gzip (giới hạn body 4,5 MB của Vercel). */
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { privateJson } from "@/server/auth/http";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  const denied = { code: "UNAUTHORIZED", message: "Cần đăng nhập" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(async () =>
      state.authorized
        ? { ok: true, session }
        : { ok: false, response: privateJson({ error: denied }, { status: 401 }) },
    ),
  };
});
import { GET as backupRoute } from "@/app/api/backup/route";
import * as backupActions from "@/server/actions/backup";
import { MAX_RESTORE_WIRE_BYTES } from "@/contracts/wave3/backup";

const TODAY = "2026-12-13";
let t: TestDb;
let other: TestDb;
beforeEach(async () => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
  t = await createTestDb();
  other = await createTestDb();
  state.db = t.db;
  state.authorized = true;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => {
  t?.cleanup();
  other?.cleanup();
});

const req = (q = "") => new Request(`http://localhost/api/backup${q}`);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const key = () => crypto.randomUUID();

describe("GET /api/backup?format=gz", () => {
  it("trả .json.gz hợp lệ, giải nén ra đúng envelope; không đặt Content-Encoding", async () => {
    const res = await backupRoute(req("?format=gz"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="so-tien-sao-luu_2026-12-13.json.gz"',
    );
    expect(res.headers.get("content-type")).toBe("application/gzip");
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(res.headers.get("content-length")).toBe(String(bytes.length));
    const env = JSON.parse(gunzipSync(bytes).toString("utf8"));
    expect(env.format).toBe("so-tien-backup");
    const plain = await (await backupRoute(req())).text();
    expect(JSON.parse(plain).data.transactions.length).toBe(env.data.transactions.length);
    expect(bytes.length).toBeLessThan(plain.length);
  });
  it("format lạ → 400; chưa đăng nhập → 401", async () => {
    expect((await backupRoute(req("?format=zip"))).status).toBe(400);
    state.authorized = false;
    expect((await backupRoute(req("?format=gz"))).status).toBe(401);
  });
});

describe("khôi phục từ gzip", () => {
  const original = async () =>
    (await backupRoute(req("?format=gz"))).arrayBuffer().then((b) => new Uint8Array(b));

  it("round-trip: tải .json.gz → previewRestore/confirmRestore bằng gzip vào DB khác", async () => {
    const gz = await original();
    const plain = gunzipSync(gz).toString("utf8");
    state.db = other.db;
    const preview = await backupActions.previewRestore({
      fileName: "b.json.gz",
      contentGzipBase64: b64(gz),
    });
    if (!preview.ok) throw new Error(JSON.stringify(preview.error));
    expect(preview.data.canRestore).toBe(true);
    // hash tính trên nội dung đã giải nén: bằng hash khi gửi .json thường
    const plainPreview = await backupActions.previewRestore({ fileName: "b.json", content: plain });
    expect(plainPreview.ok && plainPreview.data.previewHash).toBe(preview.data.previewHash);
    const input = {
      idempotencyKey: key(),
      previewHash: preview.data.previewHash,
      previewToken: preview.data.previewToken,
      confirmReplaceAll: true as const,
      contentGzipBase64: b64(gz),
    };
    const done = await backupActions.confirmRestore(input);
    expect(done).toMatchObject({ ok: true });
    const again = await backupActions.confirmRestore(input);
    expect(again).toMatchObject({ ok: true, replayed: true });
    const n = await other.db.$client.execute("SELECT count(*) n FROM transactions");
    expect(Number(n.rows[0]?.n)).toBeGreaterThan(0);
  });

  it("gzip + hash lệch (nội dung khác lúc xem trước) → CONFLICT, không ghi", async () => {
    const gz = await original();
    state.db = other.db;
    const preview = await backupActions.previewRestore({
      fileName: "b.json.gz",
      contentGzipBase64: b64(gz),
    });
    if (!preview.ok) throw new Error("preview");
    const tampered = gzipSync(
      Buffer.from(gunzipSync(gz).toString("utf8").replace('"appVersion"', '"appVersion" ')),
    );
    const res = await backupActions.confirmRestore({
      idempotencyKey: key(),
      previewHash: preview.data.previewHash,
      previewToken: preview.data.previewToken,
      confirmReplaceAll: true,
      contentGzipBase64: b64(tampered),
    });
    expect(res).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    const n = await other.db.$client.execute("SELECT count(*) n FROM transactions");
    expect(Number(n.rows[0]?.n)).toBe(0);
  });

  it("bom nén bị chặn: 60 MB toàn số 0 nén còn vài chục KB nhưng giải nén vượt 50 MB", async () => {
    const bomb = gzipSync(Buffer.alloc(60 * 1024 * 1024, 0x20));
    expect(bomb.length).toBeLessThan(200 * 1024);
    const res = await backupActions.previewRestore({
      fileName: "bomb.json.gz",
      contentGzipBase64: b64(bomb),
    });
    expect(res).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", message: expect.stringContaining("50 MB") },
    });
  });

  it("payload nén > 4 MB trên đường truyền → lỗi tiếng Việt rõ ràng, gợi ý", async () => {
    const big = "A".repeat(MAX_RESTORE_WIRE_BYTES + 1);
    const res = await backupActions.previewRestore({
      fileName: "big.json.gz",
      contentGzipBase64: big,
    });
    expect(res).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", message: expect.stringMatching(/quá lớn để gửi.*4 MB/) },
    });
    const plainBig = await backupActions.previewRestore({
      fileName: "big.json",
      content: " ".repeat(MAX_RESTORE_WIRE_BYTES + 1),
    });
    expect(plainBig).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", message: expect.stringContaining("gzip") },
    });
  });

  it("tệp .gz hỏng / base64 sai / không phải gzip / gửi cả hai hoặc không gửi gì", async () => {
    const bad = (extra: object) =>
      backupActions.previewRestore({ fileName: "x", ...extra } as never);
    expect(await bad({ contentGzipBase64: "***" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(
      await bad({ contentGzipBase64: b64(Buffer.from("không phải gzip, chỉ là chữ thường thôi")) }),
    ).toMatchObject({ ok: false, error: { message: "Không phải tệp .json.gz hợp lệ." } });
    const gz = gzipSync(Buffer.from("{}"));
    const broken = Buffer.from(gz);
    broken[broken.length - 6] = (broken[broken.length - 6] ?? 0) ^ 0xff;
    expect(await bad({ contentGzipBase64: b64(broken) })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(await bad({ content: "{}", contentGzipBase64: b64(gz) })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(await bad({})).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("vẫn nhận .json thường khi nhỏ", async () => {
    const plain = await (await backupRoute(req())).text();
    state.db = other.db;
    const res = await backupActions.previewRestore({ fileName: "b.json", content: plain });
    expect(res).toMatchObject({ ok: true, data: { canRestore: true } });
    expect(FX.accounts.bank).toBeTruthy();
  });
});
