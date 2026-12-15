"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { SettingsVM } from "@/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/field";
import { useApproxVndPref } from "@/components/common/approx-vnd";
import { useCurrency } from "@/components/providers/currency-provider";
import { formatApproxVnd, rateToText, suggestRateFromHistory } from "@/lib/ui/approx-vnd";
import { parseRate } from "@/lib/ui/rate";

/**
 * D30: Cài đặt → Đơn vị tiền → "Quy đổi phụ ≈ ₫". Tắt mặc định; bật thì cần tỷ giá 1 ¥ = x ₫
 * (gợi ý sẵn từ lần quy đổi D18 gần nhất nếu có). Lưu trên Turso (D34), dùng chung mọi thiết bị, không đổi dữ liệu sổ.
 */
export function ApproxVndSettings({ history }: { history: SettingsVM["currencyChanges"] }) {
  const currency = useCurrency();
  const [pref, save] = useApproxVndPref();
  const suggested = suggestRateFromHistory(history);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const rateText = draft ?? (pref ? rateToText(pref) : suggested ? rateToText(suggested) : "");
  const enabled = pref?.enabled ?? false;

  if (currency !== "JPY") {
    return (
      <div className="flex flex-col gap-1" data-testid="approx-vnd-settings">
        <p className="text-sm font-medium">Quy đổi phụ ≈ ₫</p>
        <p className="type-caption font-medium text-muted-foreground">
          Chỉ dùng khi sổ ghi bằng yên. Sổ đang dùng đồng nên các số đã là ₫.
        </p>
      </div>
    );
  }

  const readRate = (): { num: number; den: number } | null => {
    const r = parseRate(rateText);
    if (r === "invalid" || r === "out_of_range") {
      setError(
        r === "invalid"
          ? "Nhập tỷ giá là số dương, ví dụ 170 hoặc 170,5."
          : "Tỷ giá quá lớn hoặc quá nhiều chữ số lẻ.",
      );
      return null;
    }
    setError(undefined);
    return r;
  };

  const preview = (() => {
    const r = parseRate(rateText);
    return typeof r === "object" ? formatApproxVnd(10_000, r) : null;
  })();

  return (
    <form
      className="flex flex-col gap-3"
      data-testid="approx-vnd-settings"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const r = readRate();
        if (!r) return;
        save({ enabled: true, ...r });
        setDraft(null);
        toast.success("Đã bật quy đổi phụ ≈ ₫.");
      }}
    >
      <div>
        <p className="text-sm font-medium">Quy đổi phụ ≈ ₫</p>
        <p className="type-caption font-medium text-muted-foreground">
          Hiện thêm số tiền khoảng bằng đồng cạnh các số chính ở Trang chủ, Giao dịch và Ngân sách.
          Chỉ để tham khảo, không đổi dữ liệu trong sổ. Dùng chung trên mọi thiết bị.
        </p>
      </div>
      <Field
        label="Tỷ giá: 1 ¥ bằng bao nhiêu ₫"
        className="w-full sm:w-64"
        error={error}
        hint={preview ? `Ví dụ ¥10.000 ${preview}` : "Ví dụ 170"}
      >
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={rateText}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(undefined);
            }}
            data-testid="approx-vnd-rate"
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={enabled ? "outline" : "default"} data-testid="approx-vnd-on">
          {enabled ? "Lưu tỷ giá" : "Hiện số quy đổi ≈ ₫"}
        </Button>
        {enabled ? (
          <Button
            type="button"
            variant="ghost"
            data-testid="approx-vnd-off"
            onClick={() => {
              if (pref) save({ ...pref, enabled: false });
              toast.success("Đã tắt quy đổi phụ ≈ ₫.");
            }}
          >
            Tắt
          </Button>
        ) : null}
      </div>
      <p className="text-sm" role="status" data-testid="approx-vnd-status">
        {enabled ? "Đang hiện số quy đổi ≈ ₫." : "Đang tắt."}
      </p>
    </form>
  );
}
