/**
 * D57: dựng "Tiền ở quê" từ mọi lần gửi về: ₫ nhà nhận thật (nếu đã ghi), không thì ¥ × tỷ giá
 * dịch vụ lúc gửi, không thì ước tính ¥ × tỷ giá thị trường ngày gửi (trừ phí % của kế hoạch).
 */
import type { VnPotVM } from "@/contracts/tools";
import type { LocalDate } from "@/domain/dates";
import { rateOn } from "@/domain/remittance/advisor";
import { fxStats } from "@/domain/remittance";
import { potLedger, type PotDeposit } from "@/domain/remittance/vn-pot";
import type { Executor } from "./executor";
import {
  expenseCategories,
  listRemitSends,
  readFxStore,
  readRemitRecords,
  readRemittanceSettings,
  remittanceCategoryIds,
} from "./tools";

export async function buildVnPotVM(ex: Executor, today: LocalDate): Promise<VnPotVM> {
  const [settings, categories, fx, records] = await Promise.all([
    readRemittanceSettings(ex),
    expenseCategories(ex),
    readFxStore(ex),
    readRemitRecords(ex),
  ]);
  const plan = settings.plan;
  const ids = remittanceCategoryIds(settings, categories);
  const sends = await listRemitSends(ex, ids, today);
  const deposits: (PotDeposit & { id: string | null })[] = sends.map((s) => {
    const rec = records[s.id];
    if (rec?.receivedVnd)
      return { id: s.id, date: s.date, jpy: s.amount, vnd: rec.receivedVnd, estimated: false };
    if (rec?.rate)
      return {
        id: s.id,
        date: s.date,
        jpy: s.amount,
        vnd: Math.round(s.amount * rec.rate),
        estimated: false,
      };
    const market = fx.points.length > 0 ? rateOn(fx.points, s.date) : null;
    return {
      id: s.id,
      date: s.date,
      jpy: s.amount,
      vnd: market ? Math.round(s.amount * market * (1 - plan.feePct / 100)) : 0,
      estimated: true,
    };
  });
  const potSettings = {
    ratePct: plan.vnRatePct,
    termMonths: plan.vnTermMonths,
    openingVnd: plan.vnOpeningVnd,
    openingDate: plan.vnOpeningDate,
    usageDate: plan.usageDate,
  };
  return {
    today,
    ledger: potLedger(deposits, potSettings, today),
    deposits: deposits.slice(-24).reverse(),
    settings: potSettings,
    plan,
    rate: fxStats(fx.points)?.latest.rate ?? null,
  };
}
