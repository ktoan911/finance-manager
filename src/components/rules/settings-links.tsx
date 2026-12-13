import Link from "next/link";
import { BellRing, ChevronRight, DatabaseBackup, Wand2 } from "lucide-react";

const LINKS = [
  {
    href: "/cai-dat/quy-tac",
    label: "Quy tắc gợi ý",
    hint: "Gợi ý danh mục theo tên giao dịch khi nhập tay và nhập CSV.",
    icon: Wand2,
  },
  {
    href: "/cai-dat/canh-bao",
    label: "Cảnh báo theo ngưỡng",
    hint: "Báo khi danh mục, tổng ngân sách hoặc số dư dự kiến chạm ngưỡng.",
    icon: BellRing,
  },
  {
    href: "/cai-dat/sao-luu",
    label: "Sao lưu và khôi phục",
    hint: "Tải bản sao JSON hoặc khôi phục toàn bộ từ tệp.",
    icon: DatabaseBackup,
  },
] as const;

/** Lối vào Đợt 3 từ Cài đặt: Danh mục (quy tắc), Ngân sách (cảnh báo), Dữ liệu (sao lưu). */
export function SettingsWave3Links() {
  return (
    <section aria-labelledby="settings-more" className="flex flex-col gap-2">
      <h2 id="settings-more" className="text-block font-[650] lg:text-block-lg">
        Tự động hóa và dữ liệu
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
        {LINKS.map(({ href, label, hint, icon: Icon }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-muted focus-visible:bg-muted"
            >
              <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
              <span className="flex-1">
                <span className="block font-medium">{label}</span>
                <span className="text-sm text-muted-foreground">{hint}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
