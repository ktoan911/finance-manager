import type { PayslipVM } from "@/contracts/tools";
import type { LocalDate } from "@/domain/dates";
import {
  DEFAULT_PAYSLIP_BASELINE,
  EMPTY_PAYSLIP,
  PAYSLIP_FIELDS,
  comparePayslip,
  type PayslipBaseline,
  type PayslipData,
} from "@/domain/payslip";
import type { Executor } from "./executor";
import { SERVER_KEYS, readServerValue, writeServerValue } from "./server-kv";

/** D59: kho phiếu lương (chỉ số, không ảnh), giữ 36 tháng gần nhất. */
interface PayslipStore {
  baseline: PayslipBaseline;
  slips: Record<string, { data: PayslipData; savedAt: number; source: "image" | "manual" }>;
}
const MAX_SLIPS = 36;

function cleanData(v: unknown): PayslipData {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = { ...EMPTY_PAYSLIP };
  for (const f of PAYSLIP_FIELDS) {
    const n = o[f.key];
    out[f.key] = typeof n === "number" && Number.isFinite(n) ? Math.round(n) : null;
  }
  return out;
}

export async function readPayslipStore(ex: Executor): Promise<PayslipStore> {
  const v = await readServerValue<Partial<PayslipStore>>(ex, SERVER_KEYS.payslips);
  const b = (v?.baseline ?? {}) as Partial<PayslipBaseline>;
  const pick = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  const baseline: PayslipBaseline = {
    standardMonthly: pick(b.standardMonthly, DEFAULT_PAYSLIP_BASELINE.standardMonthly),
    pensionPct: pick(b.pensionPct, DEFAULT_PAYSLIP_BASELINE.pensionPct),
    healthPct: pick(b.healthPct, DEFAULT_PAYSLIP_BASELINE.healthPct),
    employmentPct: pick(b.employmentPct, DEFAULT_PAYSLIP_BASELINE.employmentPct),
    incomeTaxMonthly:
      b.incomeTaxMonthly === null
        ? null
        : pick(b.incomeTaxMonthly, DEFAULT_PAYSLIP_BASELINE.incomeTaxMonthly ?? 0),
    residentTaxMonthly: pick(b.residentTaxMonthly, DEFAULT_PAYSLIP_BASELINE.residentTaxMonthly),
  };
  const slips: PayslipStore["slips"] = {};
  if (v?.slips && typeof v.slips === "object")
    for (const [month, s] of Object.entries(v.slips))
      if (/^\d{4}-\d{2}$/.test(month) && s && typeof s === "object")
        slips[month] = {
          data: cleanData((s as { data?: unknown }).data),
          savedAt: typeof s.savedAt === "number" ? s.savedAt : 0,
          source: s.source === "image" ? "image" : "manual",
        };
  return { baseline, slips };
}

async function writeStore(ex: Executor, store: PayslipStore): Promise<void> {
  const months = Object.keys(store.slips).sort();
  for (const m of months.slice(0, Math.max(0, months.length - MAX_SLIPS))) delete store.slips[m];
  await writeServerValue(ex, SERVER_KEYS.payslips, store);
}

export async function savePayslipRecord(
  ex: Executor,
  month: string,
  data: PayslipData,
  source: "image" | "manual",
): Promise<void> {
  const store = await readPayslipStore(ex);
  store.slips[month] = { data: cleanData(data), savedAt: Date.now(), source };
  await writeStore(ex, store);
}

export async function deletePayslipRecord(ex: Executor, month: string): Promise<void> {
  const store = await readPayslipStore(ex);
  delete store.slips[month];
  await writeStore(ex, store);
}

export async function writePayslipBaseline(ex: Executor, baseline: PayslipBaseline): Promise<void> {
  const store = await readPayslipStore(ex);
  await writeStore(ex, { ...store, baseline });
}

export async function buildPayslipVM(ex: Executor, today: LocalDate): Promise<PayslipVM> {
  const store = await readPayslipStore(ex);
  const months = Object.keys(store.slips).sort().reverse();
  return {
    today,
    baseline: store.baseline,
    slips: months.map((month, i) => {
      const s = store.slips[month]!;
      const prevMonth = months[i + 1];
      return {
        month,
        source: s.source,
        data: s.data,
        comparison: comparePayslip(
          s.data,
          store.baseline,
          prevMonth ? store.slips[prevMonth]!.data : null,
        ),
      };
    }),
  };
}
