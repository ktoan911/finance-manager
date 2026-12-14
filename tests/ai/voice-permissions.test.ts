import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

/**
 * Đề xuất thêm 3: nhập bằng giọng nói (Web Speech API) cần micro cho chính trang; mọi quyền nhạy
 * cảm khác vẫn tắt. Nút giọng nói không tải script ngoài nên CSP không đổi.
 */
describe("giọng nói trong trợ lý: quyền micro và CSP", () => {
  it("Permissions-Policy chỉ cho micro ở chính trang, vẫn chặn camera/vị trí/thanh toán", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const policy = rules
      .flatMap((r) => r.headers)
      .find((h) => h.key === "Permissions-Policy")?.value;
    expect(policy).toContain("microphone=(self)");
    for (const off of ["camera=()", "geolocation=()", "payment=()", "usb=()"]) {
      expect(policy).toContain(off);
    }
  });

  it("nút giọng nói không nạp tài nguyên ngoài, chỉ dùng API của trình duyệt", () => {
    const src = readFileSync(
      join(process.cwd(), "src/components/assistant/voice-input.tsx"),
      "utf8",
    );
    expect(src).not.toMatch(/https?:\/\//);
    expect(src).toContain('rec.lang = "vi-VN"');
    expect(src).toContain("webkitSpeechRecognition");
  });
});
