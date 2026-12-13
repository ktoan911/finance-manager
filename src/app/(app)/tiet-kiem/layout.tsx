import { SavingsProvider } from "@/components/savings/savings-context";
import { defaultSavingsTaxProfile } from "@/domain/money";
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
  // D18: hồ sơ thuế mặc định theo đơn vị (JPY → Nhật 20,315 %, VND → Không chịu thuế).
  return (
    <SavingsProvider
      today={status.today}
      currency={status.currency}
      defaultTaxKind={defaultSavingsTaxProfile(status.currency)}
    >
      <SavingsShell>{children}</SavingsShell>
    </SavingsProvider>
  );
}
