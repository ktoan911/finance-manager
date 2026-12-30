import "server-only";

/**
 * D63: kiểm số tiền trong câu trả lời của trợ lý. Lịch sử chat chỉ có chữ (không có kết quả công cụ
 * của các lượt trước), nên model hay dùng lại số cũ hoặc tự suy ra. Mỗi số tiền phải có trong nguồn
 * của LƯỢT NÀY (kết quả công cụ, câu người dùng vừa hỏi, ảnh chụp cố vấn) hoặc là tổng/hiệu của hai
 * số đó. Hàm thuần.
 */
const NUMBER = String.raw`\d{1,3}(?:[.,]\d{3})+|\d+`;
const MONEY = new RegExp(
  String.raw`[¥￥]\s?(${NUMBER})(?![\d]|[.,]\d)|(?<![\d.,])(${NUMBER})\s?(?:₫|円|yên\b|JPY\b|VND\b)`,
  "giu",
);
const ANY_NUMBER = new RegExp(String.raw`(?<![\d.,])(?:${NUMBER})(?![\d])`, "g");
/** Quá nhiều số thì chỉ ghép tổng/hiệu trong ngần này số đầu (tránh vòng lặp lớn). */
const MAX_COMBINED = 400;

const toInt = (raw: string) => Number(raw.replace(/[.,]/g, ""));

/** Các số tiền (> 0) nêu trong câu trả lời, không trùng. */
export function moneyAmounts(text: string): number[] {
  const out = new Set<number>();
  for (const m of text.matchAll(MONEY)) out.add(toInt(m[1] ?? m[2]!));
  out.delete(0);
  return [...out];
}

/** Gấp đôi một số không tính là tổng (công cụ đã có sẵn tổng). Số tiền trong `answer` không có trong `sources`, cũng không phải tổng/hiệu của hai số trong đó. */
export function unsupportedAmounts(answer: string, sources: readonly string[]): number[] {
  const amounts = moneyAmounts(answer);
  if (amounts.length === 0) return [];
  const known = new Set<number>();
  for (const text of sources) for (const m of text.matchAll(ANY_NUMBER)) known.add(toInt(m[0]));
  const base = [...known].slice(0, MAX_COMBINED);
  return amounts.filter(
    (n) =>
      !known.has(n) && !base.some((a) => (n !== 2 * a && known.has(n - a)) || known.has(n + a)),
  );
}

const REMINDER_PREFIX = "[Kiểm tra tự động của app, không phải người dùng]";

/** Lời nhắc kiểm số không phải câu hỏi của người dùng: khi cắt ngữ cảnh vẫn phải giữ câu hỏi thật. */
export const isGroundingReminder = (content: unknown): boolean =>
  typeof content === "string" && content.startsWith(REMINDER_PREFIX);

/** Lời nhắc gửi lại model đúng một lần khi có số không rõ nguồn. */
export function groundingReminder(amounts: readonly number[]): string {
  return (
    `${REMINDER_PREFIX} Các số ${amounts.join(", ")} không có trong kết quả công cụ của lượt này. ` +
    "Gọi công cụ để lấy số hiện tại rồi trả lời lại đầy đủ câu hỏi gần nhất. " +
    "Nếu là số bạn tính từ kết quả công cụ thì ghi phép tính. Không nhắc tới lời kiểm tra này."
  );
}
