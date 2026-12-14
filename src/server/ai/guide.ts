import "server-only";
import { APP_GUIDE_MARKDOWN } from "./app-guide";

/** D24a: mỗi lần chỉ trả một mục hướng dẫn, tối đa chừng này ký tự (không bao giờ cả tài liệu). */
export const GUIDE_MAX_CHARS = 1_500;

/** Tên mục cho model chọn → tiền tố tiêu đề `## ` trong `docs/user-guide.md`. */
export const GUIDE_TOPICS = {
  "nhap-giao-dich": "1.",
  "chi-so": "2.",
  "ngan-sach": "3.",
  "the-tin-dung": "4.",
  "dinh-ky-quy-mau": "5.",
  "tiet-kiem": "6.",
  "csv-chia-tien": "7.",
  "sao-luu": "8.",
  "hoi-dap": "Câu hỏi",
} as const;
export type GuideTopic = keyof typeof GUIDE_TOPICS;
export const GUIDE_TOPIC_NAMES = Object.keys(GUIDE_TOPICS) as GuideTopic[];

const SECTIONS = APP_GUIDE_MARKDOWN.split(/\n(?=## )/).filter((s) => s.startsWith("## "));

export function guideSectionFor(topic: GuideTopic): string | undefined {
  const prefix = `## ${GUIDE_TOPICS[topic]}`;
  return SECTIONS.find((s) => s.startsWith(prefix));
}

function words(q: string | undefined): string[] {
  return (q ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
}

function score(text: string, terms: string[]): number {
  const lower = text.toLowerCase();
  return terms.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0);
}

/** Cắt một mục về ≤ `GUIDE_MAX_CHARS`: ưu tiên đoạn khớp từ khóa, giữ thứ tự gốc. */
function fit(section: string, terms: string[]): string {
  if (section.length <= GUIDE_MAX_CHARS) return section;
  const paragraphs = section.split(/\n{2,}/);
  const heading = paragraphs.shift() ?? "";
  const ranked = paragraphs
    .map((p, i) => ({ p, i, s: score(p, terms) }))
    .sort((a, b) => b.s - a.s || a.i - b.i);
  const note = "\n\n…(còn nữa; hỏi cụ thể hơn bằng q)";
  let budget = GUIDE_MAX_CHARS - heading.length - note.length;
  const picked: { p: string; i: number }[] = [];
  for (const r of ranked) {
    if (r.p.length + 2 > budget) continue;
    picked.push(r);
    budget -= r.p.length + 2;
  }
  picked.sort((a, b) => a.i - b.i);
  return [heading, ...picked.map((r) => r.p)].join("\n\n") + note;
}

/** Mục hướng dẫn theo tên (hoặc mục khớp từ khóa nhất); không có thì trả danh sách tên mục. */
export function readGuide(topic: unknown, q: string | undefined): Record<string, unknown> {
  const terms = words(q);
  let name = GUIDE_TOPIC_NAMES.find((t) => t === topic);
  if (!name && terms.length > 0) {
    const best = GUIDE_TOPIC_NAMES.map((t) => ({ t, s: score(guideSectionFor(t) ?? "", terms) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)[0];
    name = best?.t;
  }
  const section = name ? guideSectionFor(name) : undefined;
  if (!name || !section) return { error: "Chọn topic", topics: GUIDE_TOPIC_NAMES };
  return { topic: name, text: fit(section, terms) };
}
