"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Sparkles } from "lucide-react";
import type { Result } from "@/contracts";
import {
  AUTOMATION_FEATURES,
  AUTOMATION_LABELS,
  type AutomationFeature,
  type UpdateAutomationSettingsInput,
} from "@/contracts/automation";
import { cn } from "@/lib/utils";

/** D51: Cài đặt → Tự động: mỗi tính năng tự động một công tắc. */
export function AutomationSettingsSection({
  enabled,
  update,
}: {
  enabled: Record<AutomationFeature, boolean>;
  update: (
    input: UpdateAutomationSettingsInput,
  ) => Promise<Result<{ enabled: Record<AutomationFeature, boolean> }>>;
}) {
  const id = useId();
  const router = useRouter();
  const [state, setState] = useState(enabled);
  const [pending, setPending] = useState<AutomationFeature | null>(null);

  const toggle = async (feature: AutomationFeature, on: boolean) => {
    setPending(feature);
    setState((s) => ({ ...s, [feature]: on }));
    try {
      const r = await update({ feature, enabled: on });
      if (r.ok) {
        setState(r.data.enabled);
        toast.success(`${on ? "Đã bật" : "Đã tắt"}: ${AUTOMATION_LABELS[feature].title}.`);
        router.refresh();
      } else {
        setState((s) => ({ ...s, [feature]: !on }));
        toast.error(r.error.message);
      }
    } catch {
      setState((s) => ({ ...s, [feature]: !on }));
      toast.error("Chưa lưu được. Thử lại.");
    } finally {
      setPending(null);
    }
  };

  return (
    <section
      id="tu-dong"
      aria-labelledby={`${id}-h`}
      data-testid="automation-settings"
      className="flex scroll-mt-24 flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-6"
    >
      <h2 id={`${id}-h`} className="flex items-center gap-2 type-block font-[650] lg:type-block-lg">
        <Sparkles aria-hidden="true" className="size-5 text-primary" />
        Tự động
      </h2>
      <p className="text-sm text-muted-foreground">
        App tự nhắc và gợi ý, không tự chuyển tiền thật. Bản tin sáng cần bật Báo về điện thoại ở
        trang Thông báo.
      </p>
      <ul className="flex flex-col divide-y divide-border">
        {AUTOMATION_FEATURES.map((f) => (
          <li key={f}>
            <label className="flex cursor-pointer items-start justify-between gap-4 py-3">
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{AUTOMATION_LABELS[f].title}</span>
                <span className="text-sm text-muted-foreground">{AUTOMATION_LABELS[f].hint}</span>
              </span>
              <span className="relative mt-1 inline-flex shrink-0">
                <input
                  type="checkbox"
                  role="switch"
                  className="peer sr-only"
                  checked={state[f]}
                  disabled={pending !== null}
                  onChange={(e) => void toggle(f, e.target.checked)}
                  data-testid={`automation-${f}`}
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
          </li>
        ))}
      </ul>
    </section>
  );
}
