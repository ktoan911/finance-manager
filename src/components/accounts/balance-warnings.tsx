import type { AccountBalanceWarningVM } from "@/contracts";
import { TextLink } from "@/components/common/text-link";
import { Notice } from "@/components/states/notice";

/**
 * #30 (D28): tiền mặt/ví điện tử đang âm. Câu đã dựng ở server theo đơn vị sổ; nút dẫn tới
 * Đối soát để nhập số dư thật (tạo giao dịch điều chỉnh).
 */
export function BalanceWarnings({ warnings }: { warnings: readonly AccountBalanceWarningVM[] }) {
  if (warnings.length === 0) return null;
  return (
    <section
      aria-label="Cảnh báo số dư"
      className="flex flex-col gap-2"
      data-testid="balance-warnings"
    >
      {warnings.map((w) => (
        <Notice
          key={w.accountId}
          tone="warning"
          title={`${w.accountName} đang âm`}
          action={
            <TextLink href={`/tai-khoan/${encodeURIComponent(w.accountId)}/doi-soat`}>
              Điều chỉnh số dư
            </TextLink>
          }
        >
          <span className="num">{w.message}</span>
        </Notice>
      ))}
    </section>
  );
}
