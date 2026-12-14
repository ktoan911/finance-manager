import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMarkdown, parseBlocks } from "@/components/assistant/markdown";

const html = (text: string) => renderToStaticMarkup(createElement(AssistantMarkdown, { text }));

describe("UX #9: Markdown an toàn trong câu trả lời của trợ lý", () => {
  it("tiêu đề, danh sách, bảng, đậm thành phần tử, không còn ký hiệu thô", () => {
    const text = [
      "## Kế hoạch tiết kiệm",
      "Mỗi tháng để dành **¥50.000**:",
      "- Nạp quỹ ¥17.000",
      "- Tiết kiệm *tự do* ¥33.000",
      "",
      "| Nhóm | Số tiền |",
      "|------|--------:|",
      "| Nhu cầu | ¥120.000 |",
      "| Sở thích | ¥60.000 |",
      "",
      "1. Bước một",
      "2. Bước hai",
    ].join("\n");
    expect(parseBlocks(text).map((b) => b.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "table",
      "list",
    ]);
    const out = html(text);
    expect(out).toContain("<strong>¥50.000</strong>");
    expect(out).toContain("<em>tự do</em>");
    expect(out).toContain("<ul");
    expect(out).toContain("<ol");
    expect(out).toContain("<table");
    expect(out).toContain('<th scope="col"');
    expect(out).toContain("<td");
    expect(out).not.toMatch(/##|\*\*|\|---/);
  });

  it("không bao giờ dựng HTML thô; liên kết chỉ cho trang trong app", () => {
    const out = html(
      'Xem <script>alert(1)</script> <img src=x onerror="x"> [trang ngân sách](/ngan-sach) và [lừa](https://evil.example) [js](javascript:alert(1))',
    );
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain('href="/ngan-sach"');
    expect(out).not.toContain("evil.example");
    expect(out).not.toContain("javascript:");
    expect(out).toContain("lừa");
  });

  it("chữ thường giữ xuống dòng trong đoạn", () => {
    expect(html("Dòng một\nDòng hai")).toContain("Dòng một<br/>Dòng hai");
  });
});
