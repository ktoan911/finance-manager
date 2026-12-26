/**
 * D59: phiếu lương (給与明細) — đọc số, so với mức chuẩn để THAM KHẢO (không ghi gì vào sổ). Hàm
 * thuần.
 *
 * Mức chuẩn mặc định theo sổ tay của chủ: lương chuẩn tính bảo hiểm (標準報酬月額) 47 man;
 * 厚生年金 9,15 % (phần người lao động) ⇒ ¥43.005; 健康保険 協会けんぽ Tokyo 9,85 % + 0,23 % hỗ
 * trợ trẻ em, chia đôi ⇒ 5,04 % ⇒ ¥23.688; 雇用保険 0,5 % tổng lương; thuế thu nhập ≈ ¥7.200/tháng
 * (bậc 5 %); thuế thị dân 0 tới 5/2028. Mọi mức sửa được (tỷ lệ bảo hiểm y tế đổi mỗi tháng 3).
 * Làm tròn phần người lao động theo kiểu Nhật: phần lẻ ≤ 0,5 yên bỏ, > 0,5 yên làm tròn lên.
 */

export const PAYSLIP_FIELDS = [
  { key: "gross", label: "Tổng lương (総支給額)", kind: "pay" },
  { key: "commute", label: "Tiền tàu xe (通勤手当)", kind: "pay" },
  { key: "overtime", label: "Làm thêm giờ (時間外手当)", kind: "pay" },
  { key: "health", label: "Bảo hiểm y tế (健康保険)", kind: "deduction" },
  { key: "care", label: "Bảo hiểm điều dưỡng (介護保険)", kind: "deduction" },
  { key: "pension", label: "Nenkin (厚生年金)", kind: "deduction" },
  { key: "employment", label: "Bảo hiểm thất nghiệp (雇用保険)", kind: "deduction" },
  { key: "incomeTax", label: "Thuế thu nhập (所得税)", kind: "deduction" },
  { key: "residentTax", label: "Thuế thị dân (住民税)", kind: "deduction" },
  { key: "otherDeductions", label: "Khấu trừ khác", kind: "deduction" },
  { key: "totalDeductions", label: "Tổng khấu trừ (控除合計)", kind: "total" },
  { key: "net", label: "Thực nhận (差引支給額)", kind: "total" },
] as const;

export type PayslipKey = (typeof PAYSLIP_FIELDS)[number]["key"];
export type PayslipData = Record<PayslipKey, number | null>;

export const EMPTY_PAYSLIP: PayslipData = Object.fromEntries(
  PAYSLIP_FIELDS.map((f) => [f.key, null]),
) as PayslipData;

const DEDUCTION_KEYS = PAYSLIP_FIELDS.filter((f) => f.kind === "deduction").map((f) => f.key);

export interface PayslipBaseline {
  /** 標準報酬月額 (yên). */
  standardMonthly: number;
  pensionPct: number;
  healthPct: number;
  employmentPct: number;
  /** Thuế thu nhập dự kiến mỗi tháng (ước tính, null = không so). */
  incomeTaxMonthly: number | null;
  residentTaxMonthly: number;
}

export const DEFAULT_PAYSLIP_BASELINE: PayslipBaseline = {
  standardMonthly: 470_000,
  pensionPct: 9.15,
  healthPct: 5.04,
  employmentPct: 0.5,
  incomeTaxMonthly: 7_200,
  residentTaxMonthly: 0,
};

/** Phần lẻ ≤ 0,5 yên bỏ, > 0,5 yên làm tròn lên (cách tính phần người lao động trừ vào lương). */
export function roundEmployeeShare(v: number): number {
  return Math.ceil(v - 0.5 - 1e-9);
}

export type CheckStatus = "ok" | "high" | "low" | "missing";

export interface PayslipCheck {
  key: PayslipKey;
  label: string;
  actual: number | null;
  expected: number;
  diff: number | null;
  status: CheckStatus;
  note: string;
}

export interface PayslipComparison {
  checks: PayslipCheck[];
  /** Tổng lương − các khoản khấu trừ đọc được, so với thực nhận. */
  arithmetic: { computedNet: number; diff: number; ok: boolean; note: string } | null;
  /** Thay đổi đáng chú ý so với phiếu tháng trước. */
  changes: { key: PayslipKey; label: string; previous: number; actual: number }[];
}

const labelOf = (key: PayslipKey) => PAYSLIP_FIELDS.find((f) => f.key === key)!.label;

function check(
  key: PayslipKey,
  actual: number | null,
  expected: number,
  tolerance: number,
  note: string,
): PayslipCheck {
  if (actual === null)
    return { key, label: labelOf(key), actual, expected, diff: null, status: "missing", note };
  const diff = actual - expected;
  return {
    key,
    label: labelOf(key),
    actual,
    expected,
    diff,
    status: Math.abs(diff) <= tolerance ? "ok" : diff > 0 ? "high" : "low",
    note,
  };
}

export function comparePayslip(
  d: PayslipData,
  base: PayslipBaseline,
  previous: PayslipData | null = null,
): PayslipComparison {
  const checks: PayslipCheck[] = [
    check(
      "pension",
      d.pension,
      roundEmployeeShare((base.standardMonthly * base.pensionPct) / 100),
      2,
      `${base.pensionPct}% × lương chuẩn ${base.standardMonthly.toLocaleString("ja-JP")} yên. Lệch thì hỏi công ty: trừ thừa là lấy lại được.`,
    ),
    check(
      "health",
      d.health,
      roundEmployeeShare((base.standardMonthly * base.healthPct) / 100),
      2,
      `${base.healthPct}% × lương chuẩn. Tỷ lệ đổi mỗi tháng 3 (thường trừ từ lương tháng 4).`,
    ),
  ];
  if (d.gross !== null)
    checks.push(
      check(
        "employment",
        d.employment,
        roundEmployeeShare((d.gross * base.employmentPct) / 100),
        5,
        `${base.employmentPct}% × tổng lương tháng này (gồm tiền tàu xe).`,
      ),
    );
  if (base.incomeTaxMonthly !== null)
    checks.push(
      check(
        "incomeTax",
        d.incomeTax,
        base.incomeTaxMonthly,
        Math.max(500, Math.round(base.incomeTaxMonthly * 0.15)),
        "Ước tính theo bậc 5%; tháng có làm thêm hoặc sau khi khai người phụ thuộc sẽ khác. Lệch nhỏ là bình thường.",
      ),
    );
  checks.push(
    check(
      "residentTax",
      d.residentTax,
      base.residentTaxMonthly,
      100,
      base.residentTaxMonthly === 0
        ? "Năm đầu không có thuế thị dân (theo sổ tay: 0 tới 5/2028)."
        : "Theo thông báo thuế thị dân của thành phố.",
    ),
  );

  let arithmetic: PayslipComparison["arithmetic"] = null;
  if (d.gross !== null && d.net !== null) {
    const deductions = d.totalDeductions ?? DEDUCTION_KEYS.reduce((t, k) => t + (d[k] ?? 0), 0);
    const computedNet = d.gross - deductions;
    const diff = d.net - computedNet;
    const ok = Math.abs(diff) <= 1;
    arithmetic = {
      computedNet,
      diff,
      ok,
      note: ok
        ? "Tổng lương trừ khấu trừ khớp với thực nhận."
        : "Không khớp: có thể app đọc sai một số, hoặc phiếu có khoản khác (tạm ứng, phí công đoàn…). Kiểm tra lại các ô.",
    };
  }

  const changes: PayslipComparison["changes"] = [];
  if (previous)
    for (const f of PAYSLIP_FIELDS) {
      const a = d[f.key];
      const p = previous[f.key];
      if (a === null || p === null) continue;
      const delta = Math.abs(a - p);
      if (delta >= Math.max(1_000, Math.abs(p) * 0.02))
        changes.push({ key: f.key, label: f.label, previous: p, actual: a });
    }
  return { checks, arithmetic, changes };
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string") {
    const digits = value.replace(/[^\d-]/g, "");
    if (/^-?\d+$/.test(digits)) return Number(digits);
  }
  return null;
}

/** Parse câu trả lời JSON của model đọc ảnh (khoan dung); không có số nào thì null. */
export function parsePayslipJson(raw: string): { month: string | null; data: PayslipData } | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let o: Record<string, unknown>;
  try {
    const v = JSON.parse(raw.slice(start, end + 1));
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    o = v as Record<string, unknown>;
  } catch {
    return null;
  }
  const data = { ...EMPTY_PAYSLIP };
  let any = false;
  for (const f of PAYSLIP_FIELDS) {
    const n = num(o[f.key]);
    if (n !== null && Math.abs(n) <= 100_000_000) {
      data[f.key] = n;
      any = true;
    }
  }
  if (!any) return null;
  const month =
    typeof o.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(o.month) ? o.month : null;
  return { month, data };
}
