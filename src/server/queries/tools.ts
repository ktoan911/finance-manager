import "server-only";
/** D38: サブスク, gửi tiền về nhà + tỷ giá, thử thách không chi tiêu. */
import { buildRemitAdvice } from "@/server/repo/remit-advice";
import { buildRemitSendOptions } from "@/server/repo/remit-send";
import type { RemitAdvice } from "@/domain/remittance/advisor";
import type {
  ChallengesVM,
  RemittanceVM,
  ReturnPlanVM,
  SubscriptionsVM,
  VnPotVM,
} from "@/contracts/tools";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildChallengesVM, buildRemittanceVM, buildSubscriptionsVM } from "@/server/repo/tools";
import { buildReturnPlanVM } from "@/server/repo/return-plan";
import { buildVnPotVM } from "@/server/repo/vn-pot";
import { buildPayslipVM } from "@/server/repo/payslip";
import type { PayslipVM } from "@/contracts/tools";

export async function getSubscriptions(): Promise<SubscriptionsVM> {
  await requireOwner();
  return buildSubscriptionsVM(await getDb(), getToday());
}

export async function getRemittance(): Promise<RemittanceVM> {
  await requireOwner();
  const db = await getDb();
  const today = getToday();
  const [vm, advice, send] = await Promise.all([
    buildRemittanceVM(db, today),
    // D52: gợi ý lỗi thì trang vẫn hiện phần còn lại.
    buildRemitAdvice(db, today).catch((error: unknown) => {
      console.error("[remit] advice failed", error instanceof Error ? error.message : error);
      return null;
    }),
    // D53: lựa chọn nguồn tiền cho quy trình Gửi tiền về nhà.
    buildRemitSendOptions(db, today).catch((error: unknown) => {
      console.error("[remit] send options failed", error instanceof Error ? error.message : error);
      return null;
    }),
  ]);
  return { ...vm, advice, send };
}

export async function getChallenges(): Promise<ChallengesVM> {
  await requireOwner();
  return buildChallengesVM(await getDb(), getToday());
}

/** D52: gợi ý gửi tiền về nhà (cho trợ lý). */
export async function getRemitAdvice(): Promise<RemitAdvice | null> {
  await requireOwner();
  return buildRemitAdvice(await getDb(), getToday());
}

/** D56: kế hoạch về nước. */
export async function getReturnPlan(): Promise<ReturnPlanVM> {
  await requireOwner();
  return buildReturnPlanVM(await getDb(), getToday());
}

/** D57: tiền ở quê (cộng dồn mọi lần gửi + lãi theo tháng). */
export async function getVnPot(): Promise<VnPotVM> {
  await requireOwner();
  return buildVnPotVM(await getDb(), getToday());
}

/** D59: phiếu lương đã lưu, so với mức chuẩn (tham khảo). */
export async function getPayslips(): Promise<PayslipVM> {
  await requireOwner();
  return buildPayslipVM(await getDb(), getToday());
}
