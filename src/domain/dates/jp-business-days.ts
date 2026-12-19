/**
 * Ngày làm việc của ngân hàng Nhật (#33, D28): dùng để dời ngày tiền lương về khi ngày lương rơi vào
 * cuối tuần hoặc ngày nghỉ. Chỉ đổi **ngày tiền về** trong dự báo; ranh giới kỳ ngân sách (D4) giữ nguyên.
 *
 * Nguồn ngày lễ quốc gia (国民の祝日, gồm 振替休日 và 国民の休日):
 * - Nội các phủ (内閣府) 「国民の祝日について」: https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html
 *   và tệp CSV https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv (2026, 2027 đã công bố).
 * - Xuân phân/thu phân năm 2028 (20/03, 22/09) là ngày tính trước theo lịch thiên văn của Đài thiên
 *   văn quốc gia (国立天文台 暦要項); chính phủ công bố chính thức vào tháng 2/2027. Cần kiểm lại khi có.
 * Ngày nghỉ ngân hàng ngoài ngày lễ: 31/12, 02/01, 03/01 (銀行法施行令 第5条).
 *
 * D46: ngoài 2026–2028, ngày lễ được TÍNH theo Luật ngày lễ quốc gia hiện hành (`computeJpHolidays`):
 * ngày cố định, Happy Monday, xuân/thu phân theo công thức gần đúng của Đài thiên văn (đúng cho
 * 1980–2099), 振替休日 và 国民の休日. Test đối chiếu công thức với bảng 2026–2028. Năm đã có lịch
 * chính thức thì có thể thêm vào bảng (bảng luôn được ưu tiên).
 */
import { addDays, isoWeekday, type LocalDate } from "./local-date";

export const JP_HOLIDAY_YEARS = { from: 2026, to: 2028 } as const;

/** Ngày lễ quốc gia Nhật 2026–2028 (YYYY-MM-DD). */
export const JP_HOLIDAYS: ReadonlyMap<LocalDate, string> = new Map(
  (
    [
      // 2026
      ["2026-01-01", "元日"],
      ["2026-01-12", "成人の日"],
      ["2026-02-11", "建国記念の日"],
      ["2026-02-23", "天皇誕生日"],
      ["2026-03-20", "春分の日"],
      ["2026-04-29", "昭和の日"],
      ["2026-05-03", "憲法記念日"],
      ["2026-05-04", "みどりの日"],
      ["2026-05-05", "こどもの日"],
      ["2026-05-06", "休日"],
      ["2026-07-20", "海の日"],
      ["2026-08-11", "山の日"],
      ["2026-09-21", "敬老の日"],
      ["2026-09-22", "休日"],
      ["2026-09-23", "秋分の日"],
      ["2026-10-12", "スポーツの日"],
      ["2026-11-03", "文化の日"],
      ["2026-11-23", "勤労感謝の日"],
      // 2027
      ["2027-01-01", "元日"],
      ["2027-01-11", "成人の日"],
      ["2027-02-11", "建国記念の日"],
      ["2027-02-23", "天皇誕生日"],
      ["2027-03-21", "春分の日"],
      ["2027-03-22", "休日"],
      ["2027-04-29", "昭和の日"],
      ["2027-05-03", "憲法記念日"],
      ["2027-05-04", "みどりの日"],
      ["2027-05-05", "こどもの日"],
      ["2027-07-19", "海の日"],
      ["2027-08-11", "山の日"],
      ["2027-09-20", "敬老の日"],
      ["2027-09-23", "秋分の日"],
      ["2027-10-11", "スポーツの日"],
      ["2027-11-03", "文化の日"],
      ["2027-11-23", "勤労感謝の日"],
      // 2028 (xuân phân/thu phân: ngày tính trước, xem đầu file)
      ["2028-01-01", "元日"],
      ["2028-01-10", "成人の日"],
      ["2028-02-11", "建国記念の日"],
      ["2028-02-23", "天皇誕生日"],
      ["2028-03-20", "春分の日"],
      ["2028-04-29", "昭和の日"],
      ["2028-05-03", "憲法記念日"],
      ["2028-05-04", "みどりの日"],
      ["2028-05-05", "こどもの日"],
      ["2028-07-17", "海の日"],
      ["2028-08-11", "山の日"],
      ["2028-09-18", "敬老の日"],
      ["2028-09-22", "秋分の日"],
      ["2028-10-09", "スポーツの日"],
      ["2028-11-03", "文化の日"],
      ["2028-11-23", "勤労感謝の日"],
    ] as const
  ).map(([d, name]) => [d as LocalDate, name]),
);

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}` as LocalDate;

/** Thứ Hai thứ `n` của tháng `m` năm `y`. */
function nthMonday(y: number, m: number, n: number): LocalDate {
  const first = ymd(y, m, 1);
  const offset = (8 - isoWeekday(first)) % 7; // số ngày tới thứ Hai đầu tiên
  return addDays(first, offset + (n - 1) * 7);
}

/** Ngày xuân phân / thu phân (công thức Đài thiên văn quốc gia, 1980–2099). */
function equinoxDay(y: number, base: number): number {
  return Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
}

/**
 * Ngày lễ quốc gia Nhật năm `y` tính theo luật hiện hành (国民の祝日に関する法律, sau 2020): gồm
 * 振替休日 (lễ rơi Chủ nhật ⇒ ngày thường kế tiếp không phải lễ) và 国民の休日 (ngày thường kẹp giữa
 * hai ngày lễ). Dùng cho năm ngoài bảng `JP_HOLIDAYS`.
 */
export function computeJpHolidays(y: number): Map<LocalDate, string> {
  const base: [LocalDate, string][] = [
    [ymd(y, 1, 1), "元日"],
    [nthMonday(y, 1, 2), "成人の日"],
    [ymd(y, 2, 11), "建国記念の日"],
    [ymd(y, 2, 23), "天皇誕生日"],
    [ymd(y, 3, equinoxDay(y, 20.8431)), "春分の日"],
    [ymd(y, 4, 29), "昭和の日"],
    [ymd(y, 5, 3), "憲法記念日"],
    [ymd(y, 5, 4), "みどりの日"],
    [ymd(y, 5, 5), "こどもの日"],
    [nthMonday(y, 7, 3), "海の日"],
    [ymd(y, 8, 11), "山の日"],
    [nthMonday(y, 9, 3), "敬老の日"],
    [ymd(y, 9, equinoxDay(y, 23.2488)), "秋分の日"],
    [nthMonday(y, 10, 2), "スポーツの日"],
    [ymd(y, 11, 3), "文化の日"],
    [ymd(y, 11, 23), "勤労感謝の日"],
  ];
  const out = new Map<LocalDate, string>(base);
  // 国民の休日: ngày (không phải Chủ nhật) nằm giữa hai ngày lễ.
  for (const [d] of base) {
    const mid = addDays(d, 1);
    if (!out.has(mid) && out.has(addDays(d, 2)) && isoWeekday(mid) !== 7) out.set(mid, "休日");
  }
  // 振替休日: lễ rơi Chủ nhật ⇒ ngày gần nhất sau đó không phải lễ.
  for (const [d] of base) {
    if (isoWeekday(d) !== 7) continue;
    let sub = addDays(d, 1);
    while (out.has(sub)) sub = addDays(sub, 1);
    out.set(sub, "休日");
  }
  return out;
}

const computedCache = new Map<number, Map<LocalDate, string>>();

/** Ngày lễ quốc gia: bảng chính thức trong `JP_HOLIDAY_YEARS`, ngoài đó tính theo luật. */
export function isJpNationalHoliday(date: LocalDate): boolean {
  const y = Number(date.slice(0, 4));
  if (y >= JP_HOLIDAY_YEARS.from && y <= JP_HOLIDAY_YEARS.to) return JP_HOLIDAYS.has(date);
  let table = computedCache.get(y);
  if (!table) {
    table = computeJpHolidays(y);
    computedCache.set(y, table);
  }
  return table.has(date);
}

/** Ngân hàng Nhật nghỉ: thứ Bảy, Chủ nhật, ngày lễ quốc gia, 31/12, 02/01, 03/01. */
export function isJpBankHoliday(date: LocalDate): boolean {
  const wd = isoWeekday(date);
  if (wd === 6 || wd === 7) return true;
  if (isJpNationalHoliday(date)) return true;
  const md = date.slice(5);
  return md === "12-31" || md === "01-02" || md === "01-03";
}

/** Ngày làm việc gần nhất ≤ `date` (chính `date` nếu đã là ngày làm việc). */
export function previousJpBusinessDay(date: LocalDate): LocalDate {
  let d = date;
  // Chuỗi ngày nghỉ dài nhất (Tuần lễ Vàng + cuối tuần, cuối năm) dưới 10 ngày.
  for (let i = 0; i < 14 && isJpBankHoliday(d); i++) d = addDays(d, -1);
  return d;
}

/** Số ngày tối đa một ngày lương có thể bị dời sớm (để mở rộng khoảng tính lần định kỳ). */
export const MAX_PAYDAY_SHIFT_DAYS = 14;

/**
 * Ngày tiền lương về cho ngày lương danh nghĩa `payday` (#33): bật `early` thì lùi về ngày làm
 * việc trước nếu `payday` là ngày nghỉ; tắt thì giữ nguyên.
 */
export function salaryArrivalDate(payday: LocalDate, early: boolean): LocalDate {
  return early ? previousJpBusinessDay(payday) : payday;
}
