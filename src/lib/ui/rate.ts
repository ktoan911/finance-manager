/**
 * Đọc tỷ giá người dùng nhập (D18): số thập phân dương, dấu phẩy là phần thập phân ("0,005",
 * "180", "1,5"). Trả phân số tối giản `{ num, den }` sao cho `mới = cũ × num / den`, không làm
 * tròn tỷ giá. Cả hai phần ≤ 1e9 (giới hạn hợp đồng), nếu không → "out_of_range".
 */
export function parseRate(text: string): { num: number; den: number } | "invalid" | "out_of_range" {
  const s = text.trim().replace(/\s/g, "");
  // Dấu chấm là nhóm nghìn ("1.000"), dấu phẩy là phần thập phân.
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(s);
  if (!m) return "invalid";
  const intPart = m[1]!.replace(/\./g, "");
  const frac = m[2] ?? "";
  const digits = (intPart + frac).replace(/^0+(?=\d)/, "");
  if (digits.length > 15) return "out_of_range";
  let num = BigInt(digits);
  let den = BigInt(10) ** BigInt(frac.length);
  if (num === BigInt(0)) return "invalid";
  const gcd = (a: bigint, b: bigint): bigint => (b === BigInt(0) ? a : gcd(b, a % b));
  const g = gcd(num, den);
  num /= g;
  den /= g;
  const max = BigInt(1_000_000_000);
  if (num > max || den > max) return "out_of_range";
  return { num: Number(num), den: Number(den) };
}
