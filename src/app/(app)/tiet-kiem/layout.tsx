import { PageHeader } from "@/components/shell/page-header";
import { requireOwner } from "@/server/auth/require-owner";

export const dynamic = "force-dynamic";

/** D33/D44: Tiết kiệm = Tiết kiệm tự do và sổ gửi ngân hàng (máy tính lãi D15 đã bỏ khỏi giao diện). */
export default async function SavingsLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Tiết kiệm"
        description="Tiết kiệm tự do = tiền trong tài khoản chưa dành cho ngân sách kỳ này hay quỹ mục tiêu; sổ gửi ngân hàng là khoản riêng."
        showAdd={false}
      />
      {children}
    </div>
  );
}
