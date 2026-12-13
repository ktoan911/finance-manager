/** Seed an toàn (brief backend mục 4, FND-8). */
import { describe, expect, it } from "vitest";
import { checkSeedTarget, isLocalDatabaseUrl, redactUrl } from "../../scripts/lib/seed-guard";

const base = { nodeEnv: "development", argv: [] as string[], seedConfirm: undefined };

describe("checkSeedTarget", () => {
  it("cho phép DB local (file:, localhost) và nhận --reset", () => {
    expect(checkSeedTarget({ ...base, url: "file:./.data/dev.db" })).toEqual({
      ok: true,
      remote: false,
      reset: false,
    });
    expect(checkSeedTarget({ ...base, url: "http://127.0.0.1:8080", argv: ["--reset"] })).toEqual({
      ok: true,
      remote: false,
      reset: true,
    });
    expect(isLocalDatabaseUrl("ws://localhost:8080")).toBe(true);
  });

  it("luôn từ chối production và URL chứa 'prod'", () => {
    expect(checkSeedTarget({ ...base, nodeEnv: "production", url: "file:./.data/dev.db" }).ok).toBe(
      false,
    );
    expect(
      checkSeedTarget({
        ...base,
        url: "libsql://so-tien-prod-acme.turso.io",
        argv: ["--allow-remote-dev"],
        seedConfirm: "dev",
      }).ok,
    ).toBe(false);
  });

  it("DB remote cần ĐỦ --allow-remote-dev VÀ SEED_CONFIRM=dev", () => {
    const url = "libsql://so-tien-dev-acme.turso.io";
    expect(checkSeedTarget({ ...base, url }).ok).toBe(false);
    expect(checkSeedTarget({ ...base, url, argv: ["--allow-remote-dev"] }).ok).toBe(false);
    expect(checkSeedTarget({ ...base, url, seedConfirm: "dev" }).ok).toBe(false);
    expect(
      checkSeedTarget({ ...base, url, argv: ["--allow-remote-dev"], seedConfirm: "yes" }).ok,
    ).toBe(false);
    expect(
      checkSeedTarget({
        ...base,
        url,
        argv: ["--allow-remote-dev", "--reset"],
        seedConfirm: "dev",
      }),
    ).toEqual({
      ok: true,
      remote: true,
      reset: true,
    });
  });

  it("che token khi in URL", () => {
    expect(redactUrl("libsql://user:secret@db.turso.io")).toBe("libsql://***@db.turso.io");
    expect(redactUrl("libsql://db.turso.io?authToken=abc")).toBe(
      "libsql://db.turso.io?authToken=***",
    );
  });
});
