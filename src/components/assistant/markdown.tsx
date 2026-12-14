import Link from "next/link";
import { Fragment, type ReactNode } from "react";

/**
 * UX #9: hiển thị một tập Markdown an toàn trong câu trả lời của trợ lý. Chỉ dựng phần tử React
 * (không `dangerouslySetInnerHTML`, không HTML thô, hợp CSP nonce): đoạn, tiêu đề (hiện thành dòng
 * đậm), danh sách gạch đầu dòng/đánh số, bảng đơn giản, **đậm**, *nghiêng*, `mã`, và liên kết chỉ
 * khi trỏ vào trang trong app ("/…"). Thẻ HTML model viết ra hiện nguyên văn như chữ thường.
 */

type Block =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; header: string[]; rows: string[][] };

const HEADING = /^#{1,6}\s+(.*)$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
}

export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", text: heading[1]!.trim() });
      i += 1;
      continue;
    }
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]!)) {
      const header = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i]!)) {
        rows.push(cells(lines[i]!));
        i += 1;
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    if (bullet || ordered) {
      const isOrdered = !bullet;
      const pattern = isOrdered ? ORDERED : BULLET;
      const items: string[] = [];
      while (i < lines.length) {
        const m = pattern.exec(lines[i]!);
        if (!m) break;
        items.push(m[1]!);
        i += 1;
      }
      blocks.push({ kind: "list", ordered: isOrdered, items });
      continue;
    }
    const paragraph: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !HEADING.test(lines[i]!) &&
      !BULLET.test(lines[i]!) &&
      !ORDERED.test(lines[i]!) &&
      !(TABLE_ROW.test(lines[i]!) && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]!))
    ) {
      paragraph.push(lines[i]!);
      i += 1;
    }
    blocks.push({ kind: "paragraph", lines: paragraph });
  }
  return blocks;
}

const INLINE =
  /(\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*\s][^*]*)\*)/g;

/** Định dạng trong dòng: đậm, nghiêng, mã, liên kết nội bộ. Phần còn lại là chữ thường. */
export function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const [, , bold, boldAlt, code, linkText, href, italic] = m;
    if (bold ?? boldAlt) {
      out.push(<strong key={key++}>{bold ?? boldAlt}</strong>);
    } else if (code) {
      out.push(
        <code key={key++} className="rounded bg-muted px-1 font-mono text-[0.9em]">
          {code}
        </code>,
      );
    } else if (linkText && href) {
      out.push(
        href.startsWith("/") && !href.startsWith("//") ? (
          <Link key={key++} href={href} className="underline underline-offset-2">
            {linkText}
          </Link>
        ) : (
          linkText
        ),
      );
    } else if (italic) {
      out.push(<em key={key++}>{italic}</em>);
    }
    last = start + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function AssistantMarkdown({ text, className }: { text: string; className?: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className={`flex min-w-0 flex-col gap-2 text-sm break-words ${className ?? ""}`}>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "heading":
            return (
              <p key={i} className="font-semibold">
                {renderInline(b.text)}
              </p>
            );
          case "paragraph":
            return (
              <p key={i}>
                {b.lines.map((l, j) => (
                  <Fragment key={j}>
                    {j > 0 ? <br /> : null}
                    {renderInline(l)}
                  </Fragment>
                ))}
              </p>
            );
          case "list": {
            const Tag = b.ordered ? "ol" : "ul";
            return (
              <Tag
                key={i}
                className={`flex flex-col gap-0.5 pl-5 ${b.ordered ? "list-decimal" : "list-disc"}`}
              >
                {b.items.map((item, j) => (
                  <li key={j}>{renderInline(item)}</li>
                ))}
              </Tag>
            );
          }
          case "table":
            return (
              <div key={i} className="max-w-full overflow-x-auto">
                <table className="num w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      {b.header.map((h, j) => (
                        <th key={j} scope="col" className="px-2 py-1 font-semibold">
                          {renderInline(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r} className="border-b border-border/60 last:border-0">
                        {row.map((c, j) => (
                          <td key={j} className="px-2 py-1">
                            {renderInline(c)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </div>
  );
}
