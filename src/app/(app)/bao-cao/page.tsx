import type { Metadata } from "next";
import { ComingSoon } from "@/components/states/coming-soon";
import { requireOwner } from "@/server/auth/require-owner";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Báo cáo" };

export default async function ReportsPage() {
  await requireOwner();
  return (
    <ComingSoon
      title="Báo cáo"
      description="Ở Đợt 3, bạn có thể so sánh chi tiêu theo kỳ, danh mục và cửa hàng."
      href="/"
      linkLabel="Xem so sánh trong Tổng quan"
    />
  );
}
