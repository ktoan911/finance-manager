import type { Metadata } from "next";
import { ComingSoon } from "@/components/states/coming-soon";
import { requireOwner } from "@/server/auth/require-owner";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quỹ mục tiêu" };

export default async function GoalsPage() {
  await requireOwner();
  return (
    <ComingSoon
      title="Quỹ mục tiêu"
      description="Ở Đợt 2, bạn có thể đặt mục tiêu và giữ tiền theo từng kỳ."
      href="/ngan-sach"
      linkLabel="Xem ngân sách"
    />
  );
}
