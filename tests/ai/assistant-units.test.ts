import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { askAssistantInputSchema, PROPOSAL_KINDS } from "@/contracts/assistant";
import { scaledSize } from "@/lib/image-resize";
import { ALL_TOOLS, serializeToolResult, MAX_TOOL_RESULT_CHARS } from "@/server/ai/assistant";
import { APP_GUIDE_MARKDOWN } from "@/server/ai/app-guide";
import { parsePeriod } from "@/server/ai/read-tools";

describe("D24: hướng dẫn cho trợ lý", () => {
  it("khớp nguyên văn docs/user-guide.md", () => {
    const doc = readFileSync(join(process.cwd(), "docs/user-guide.md"), "utf8");
    expect(APP_GUIDE_MARKDOWN).toBe(doc);
  });
});

describe("D24: danh sách công cụ", () => {
  it("tên duy nhất, hợp lệ với API; mỗi loại đề xuất có đúng một công cụ ghi", () => {
    const names = ALL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-z_]{3,64}$/);
    const writeKinds = ALL_TOOLS.flatMap((t) => (t.kind === "write" ? [t.proposalKind] : []));
    expect([...writeKinds].sort()).toEqual([...PROPOSAL_KINDS].sort());
    for (const t of ALL_TOOLS) {
      expect(t.parameters).toMatchObject({ type: "object" });
      expect(t.description.length).toBeGreaterThan(10);
      // Công cụ ghi đều có tiền tố propose_ để model biết đó chỉ là đề xuất.
      expect(t.kind === "write").toBe(t.name.startsWith("propose_"));
    }
  });

  it("kết quả dài bị cắt", () => {
    const long = serializeToolResult({ s: "x".repeat(MAX_TOOL_RESULT_CHARS * 2) });
    expect(long.length).toBeLessThan(MAX_TOOL_RESULT_CHARS + 100);
    expect(long).toContain("đã cắt bớt");
    expect(serializeToolResult(undefined)).toBe("null");
  });

  it("bộ lọc thời gian sai thì bỏ (dùng kỳ mặc định)", () => {
    expect(parsePeriod({ kind: "month", anchor: "2026-12-01" })).toEqual({
      kind: "month",
      anchor: "2026-12-01",
    });
    expect(parsePeriod({ kind: "month", anchor: "12/2026" })).toBeUndefined();
    expect(parsePeriod("tháng này")).toBeUndefined();
  });
});

describe("D24: input của askAssistant", () => {
  const user = { role: "user" as const, content: "hi" };
  it("ảnh chỉ nhận data URL JPEG/PNG/WebP", () => {
    expect(askAssistantInputSchema.safeParse({ messages: [user] }).success).toBe(true);
    expect(
      askAssistantInputSchema.safeParse({
        messages: [user],
        image: "data:image/png;base64,iVBORw0KGgo=",
      }).success,
    ).toBe(true);
    for (const image of [
      "https://example.com/a.jpg",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:text/html;base64,PGI+",
    ]) {
      expect(askAssistantInputSchema.safeParse({ messages: [user], image }).success).toBe(false);
    }
  });
  it("tin cuối phải của người dùng; giới hạn lịch sử", () => {
    expect(
      askAssistantInputSchema.safeParse({ messages: [user, { role: "assistant", content: "x" }] })
        .success,
    ).toBe(false);
    expect(
      askAssistantInputSchema.safeParse({ messages: Array.from({ length: 31 }, () => user) })
        .success,
    ).toBe(false);
  });
});

describe("thu nhỏ ảnh hóa đơn", () => {
  it("giữ tỷ lệ, không phóng to", () => {
    expect(scaledSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(scaledSize(1000, 3000, 1600)).toEqual({ width: 533, height: 1600 });
    expect(scaledSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
});
