import { PageHeader } from "@/components/shell/page-header";
import { requireOwner } from "@/server/auth/require-owner";

export const dynamic = "force-dynamic";

/** D33: Tiết kiệm = Tổng tiết kiệm và sổ gửi ngân hàng (máy tính lãi D15 đã bỏ khỏi giao diện). */
export default async function SavingsLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Tiết kiệm"
        description="Tổng tiết kiệm tự cộng phần thu nhập chưa dành để tiêu; sổ gửi chỉ trích trong app."
        showAdd={false}
      />
      {children}
    </div>
  );
}
