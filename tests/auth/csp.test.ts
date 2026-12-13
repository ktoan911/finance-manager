import { describe, expect, it } from "vitest";
import { buildCsp, generateNonce } from "@/lib/csp";

describe("buildCsp", () => {
  it("production: nonce + strict-dynamic, no unsafe-inline/eval in script-src", () => {
    const csp = buildCsp("abc123", true);
    const script = csp.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(script).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toMatch(/ws:/);
  });
  it("dev: allows eval and websockets only outside production", () => {
    const csp = buildCsp("n", false);
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("ws:");
  });
  it("style-src keeps unsafe-inline (documented exception)", () => {
    expect(buildCsp("n", true)).toContain("style-src 'self' 'unsafe-inline'");
  });
  it("generates a fresh base64 nonce each call", () => {
    const a = generateNonce();
    const b = generateNonce();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9+/=]{20,}$/);
  });
});

describe("proxy matcher (SEC-8)", () => {
  it("khớp mọi route app, kể cả đường dẫn có dấu chấm; chỉ loại asset tĩnh thật", async () => {
    const { config } = await import("@/proxy");
    const re = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ["/", "/login", "/api/export.csv", "/reports/2026.12", "/foo.bar", "/nope"]) {
      expect(re.test(p), p).toBe(true);
    }
    for (const p of [
      "/_next/static/chunks/a.js",
      "/_next/image",
      "/favicon.ico",
      "/logo.png",
      "/f.woff2",
    ]) {
      expect(re.test(p), p).toBe(false);
    }
  });
});
