import { SavingsProvider } from "@/components/savings/savings-context";
import { SavingsShell } from "@/components/savings/savings-shell";
import { requireOwner } from "@/server/auth/require-owner";
import { getAppStatus } from "@/server/queries/settings";

export const dynamic = "force-dynamic";

/**
 * Máy tính lãi tiết kiệm (savings-spec): sáu màn dùng chung đầu vào nháp trong phiên.
 * Chỉ mô phỏng, không ghi giao dịch thật.
 */
export default async function SavingsLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const status = await getAppStatus();
  // TODO(D18): hồ sơ thuế mặc định theo settings.currency (JPY → Nhật, VND → Không chịu thuế).
  return (
    <SavingsProvider today={status.today} defaultTaxKind="japan">
      <SavingsShell>{children}</SavingsShell>
    </SavingsProvider>
  );
}
