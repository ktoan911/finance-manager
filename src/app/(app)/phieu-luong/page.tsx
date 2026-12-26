import type { Metadata } from "next";
import { PayslipView } from "@/components/tools/payslip-view";
import {
  deletePayslip,
  readPayslip,
  savePayslip,
  updatePayslipBaseline,
} from "@/server/actions/tools";
import { requireOwner } from "@/server/auth/require-owner";
import { getPayslips } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Phiếu lương" };

/** D59: đọc ảnh phiếu lương, so với mức chuẩn để tham khảo (không ghi vào sổ). */
export default async function PayslipPage() {
  await requireOwner();
  const vm = await getPayslips();
  return (
    <PayslipView
      vm={vm}
      actions={{ readPayslip, savePayslip, deletePayslip, updatePayslipBaseline }}
    />
  );
}
