import { TextLink } from "@/components/common/text-link";
import { Notice } from "@/components/states/notice";
import { getAlerts } from "@/server/queries/rules";
import { getAppStatus } from "@/server/queries/settings";
import { alertSentence, LEVEL_LABELS } from "./alert-text";

/**
 * Cảnh báo trong ứng dụng ở Tổng quan và Ngân sách (wave3-spec §5): chỉ ngưỡng đang bật, đã đạt/vượt
 * và chưa ẩn ở kỳ hiện hành. Lỗi tải cảnh báo không làm hỏng trang chứa nó.
 */
export async function AlertsBanner({ context }: { context: "overview" | "budget" }) {
  let alerts;
  let currency: Awaited<ReturnType<typeof getAppStatus>>["currency"];
  try {
    alerts = (await getAlerts()).alerts;
    currency = (await getAppStatus()).currency;
  } catch {
    return null;
  }
  const active = alerts.filter(
    (a) =>
      a.threshold.enabled && a.level !== "below" && !a.dismissed && a.unsupportedReason === null,
  );
  if (active.length === 0) return null;
  return (
    <section
      aria-label="Cảnh báo theo ngưỡng"
      className="flex flex-col gap-2"
      data-testid="alerts-banner"
    >
      {active.map((a) => (
        <Notice
          key={a.alertKey ?? a.threshold.id}
          tone={a.level === "exceeded" ? "negative" : "warning"}
          title={LEVEL_LABELS[a.level]}
          action={
            <TextLink
              href={
                a.threshold.scope === "cashflow"
                  ? "/dong-tien"
                  : context === "budget"
                    ? "/cai-dat/canh-bao"
                    : `/ngan-sach?range=payPeriod&anchor=${a.period.start}`
              }
            >
              {a.threshold.scope === "cashflow"
                ? "Xem dòng tiền"
                : context === "budget"
                  ? "Quản lý cảnh báo"
                  : "Xem ngân sách"}
            </TextLink>
          }
        >
          <span className="num">{alertSentence(a, currency)}</span>
        </Notice>
      ))}
    </section>
  );
}
