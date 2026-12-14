"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Bot } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type { AdvisorSettingsVM, UpdateAdvisorSettingsInput } from "@/contracts/advisor";
import type { CategorySettingsVM } from "@/contracts/view-models/settings";
import { cn } from "@/lib/utils";

export type UpdateAdvisorSettingsAction = (
  input: UpdateAdvisorSettingsInput,
) => Promise<Result<AdvisorSettingsVM>>;

/**
 * D25b §4: công tắc "AI tự phân bổ và tự bù" (mặc định bật) và, khi bật, chọn danh mục giữ cách
 * chuyển dư cũ (dư cuối kỳ ở lại danh mục). Các danh mục "Giữ sang kỳ kế tiếp" khác được chuyển
 * dư vào tiết kiệm kỳ sau (quy tắc tiền thừa là tiết kiệm).
 */
export function AdvisorSettingsSection({
  settings: initial,
  categories,
  update,
}: {
  settings: AdvisorSettingsVM;
  categories: CategorySettingsVM[];
  update: UpdateAdvisorSettingsAction;
}) {
  const router = useRouter();
  const id = useId();
  const [settings, setSettings] = useState(initial);
  const [pending, setPending] = useState(false);
  const carryCategories = categories.filter(
    (c) => c.kind === "expense" && !c.archived && c.rolloverPolicy === "carry",
  );

  async function save(patch: UpdateAdvisorSettingsInput, done: string) {
    setPending(true);
    try {
      const res = await update(patch);
      if (res.ok) {
        setSettings(res.data);
        toast.success(done);
        router.refresh();
      } else toast.error(res.error.message);
    } catch {
      toast.error("Chưa lưu được. Thử lại nhé.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby={`${id}-h`}
      data-testid="advisor-settings"
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-6"
    >
      <h2 id={`${id}-h`} className="flex items-center gap-2 type-block font-[650] lg:type-block-lg">
        <Bot aria-hidden="true" className="size-5 text-primary" />
        Trợ lý tự động
      </h2>
      <label className="flex cursor-pointer items-start justify-between gap-4">
        <span className="flex flex-col gap-1">
          <span className="font-medium">AI tự phân bổ và tự bù</span>
          <span className="text-sm text-muted-foreground">
            Đầu kỳ tự áp dụng phương án 50/30/20 (sau khi bạn trả lời kế hoạch tháng, hoặc sau 3
            ngày). Khi một danh mục chi lố, tự chuyển hạn mức từ danh mục còn dư. Chỉ đổi hạn mức và
            quỹ, không bao giờ tạo giao dịch tiền thật; mọi việc đều có Hoàn tác. Tắt thì trợ lý chỉ
            đề xuất để bạn xác nhận.
          </span>
        </span>
        <span className="relative mt-1 inline-flex shrink-0">
          <input
            type="checkbox"
            role="switch"
            className="peer sr-only"
            checked={settings.autoEnabled}
            disabled={pending}
            onChange={(e) =>
              void save(
                { autoEnabled: e.target.checked },
                e.target.checked ? "Đã bật tự phân bổ và tự bù." : "Đã tắt; trợ lý chỉ đề xuất.",
              )
            }
            data-testid="advisor-auto-toggle"
          />
          <span
            aria-hidden="true"
            className={cn(
              "h-6 w-11 rounded-full bg-input transition-colors peer-checked:bg-primary",
              "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
              "after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-card after:shadow-xs after:transition-transform peer-checked:after:translate-x-5",
            )}
          />
        </span>
      </label>

      {settings.autoEnabled && carryCategories.length > 0 ? (
        <fieldset className="flex flex-col gap-2 border-t border-border pt-3">
          <legend className="text-sm font-semibold">Danh mục giữ phần dư lại cho kỳ sau</legend>
          <p className="text-sm text-muted-foreground">
            Khi tự động bật, phần chưa tiêu cuối kỳ được chuyển vào tiết kiệm kỳ sau. Chọn danh mục
            muốn giữ cách cũ (dư ở lại chính danh mục đó, ví dụ quỹ quà tặng tích dần).
          </p>
          <ul className="grid gap-1 sm:grid-cols-2">
            {carryCategories.map((c) => {
              const checked = settings.keepCarryCategoryIds.includes(c.id);
              return (
                <li key={c.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--primary)]"
                      checked={checked}
                      disabled={pending}
                      onChange={(e) => {
                        const ids = e.target.checked
                          ? [...settings.keepCarryCategoryIds, c.id]
                          : settings.keepCarryCategoryIds.filter((x) => x !== c.id);
                        void save(
                          { keepCarryCategoryIds: ids },
                          e.target.checked
                            ? `${c.name}: giữ phần dư trong danh mục.`
                            : `${c.name}: phần dư chuyển vào tiết kiệm kỳ sau.`,
                        );
                      }}
                    />
                    {c.name}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ) : null}
    </section>
  );
}
