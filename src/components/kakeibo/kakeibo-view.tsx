"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft } from "lucide-react";
import type { Result } from "@/contracts";
import {
  KAKEIBO_ANSWER_MAX,
  KAKEIBO_NOTE_MAX,
  type KakeiboReflectionVM,
  type SaveReflectionInput,
} from "@/contracts/wave2";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { KpiCard } from "@/components/common/kpi-card";
import { Field, FormError } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { StatusPill, linkClass } from "@/components/cashflow/w2-ui";
import { firstError, useActionForm } from "@/hooks/use-action-form";
import { fmtDateFull } from "@/lib/ui/format";

/**
 * Kakeibo (wave2-spec §7): số thu, số chi, số đã giữ của kỳ + bốn câu hỏi + ghi chú cuối kỳ.
 * Lưu nháp hoặc lưu ghi chú; ghi được cả kỳ đã chốt vì không tạo phân bổ.
 */
export function KakeiboView({
  vm,
  filter,
  budgetHref,
  transactionsHref,
  saveReflection,
}: {
  vm: KakeiboReflectionVM;
  filter: React.ReactNode;
  budgetHref: string;
  transactionsHref: string;
  saveReflection: (i: SaveReflectionInput) => Promise<Result<KakeiboReflectionVM>>;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(vm.questions.map((q) => [q.id, q.answer])),
  );
  const [note, setNote] = useState(vm.closingNote);
  const [target, setTarget] = useState(vm.savingsTarget != null ? String(vm.savingsTarget) : "");
  const [updatedAt, setUpdatedAt] = useState(vm.updatedAt);

  const save = async (status: "draft" | "final") => {
    const targetError = money.error(target, { required: false, allowZero: true });
    if (targetError) {
      form.setFieldErrors({ savingsTarget: [targetError] });
      return;
    }
    const r = await form.run((_key, submitMoney) =>
      submitMoney(saveReflection, {
        periodStart: vm.period.start,
        answers,
        closingNote: note,
        status,
        savingsTarget: money.read(target),
        expectedUpdatedAt: updatedAt ?? undefined,
      }),
    );
    if (r?.ok) {
      setUpdatedAt(r.data.updatedAt);
      toast.success(status === "final" ? "Đã lưu ghi chú cuối kỳ." : "Đã lưu nháp.");
      router.refresh();
    } else if (r && !r.ok && r.error.code === "CONFLICT") {
      form.setFormError("Ghi chú vừa được sửa ở nơi khác. Tải lại trang để xem bản mới.");
    }
  };

  return (
    <div className="flex flex-col gap-5" data-testid="kakeibo-view">
      <header className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Quay lại Ngân sách">
          <Link href={budgetHref}>
            <ArrowLeft aria-hidden="true" />
          </Link>
        </Button>
        <div>
          <p className="text-sm text-muted-foreground">Ngân sách</p>
          <h1 className="type-page font-bold tracking-tight lg:type-page-lg">Kakeibo</h1>
        </div>
        {vm.status ? (
          <StatusPill tone={vm.status === "final" ? "positive" : "info"}>
            {vm.status === "final" ? "Đã lưu ghi chú" : "Bản nháp"}
          </StatusPill>
        ) : null}
      </header>
      {filter}
      {vm.period.status === "closed" ? (
        <Notice
          tone="info"
          title="Kỳ này đã chốt. Ghi chú cuối kỳ vẫn lưu được và không đổi số liệu."
        />
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard
          label="Thu trong kỳ"
          value={money.format(vm.figures.income)}
          testId="kakeibo-income"
          action={
            <Link href={transactionsHref} className={linkClass}>
              Xem giao dịch
            </Link>
          }
        />
        <KpiCard
          label="Chi trong kỳ"
          value={money.format(vm.figures.spent)}
          testId="kakeibo-spent"
          action={
            <>
              <Link
                href={`${transactionsHref}&type=expense&back=${encodeURIComponent("/ngan-sach/kakeibo")}`}
                className={linkClass}
              >
                Xem giao dịch chi
              </Link>
              <Link href={budgetHref} className={`${linkClass} text-muted-foreground`}>
                Xem ngân sách
              </Link>
            </>
          }
        />
        <KpiCard
          label="Đã giữ"
          value={money.format(vm.figures.saved)}
          testId="kakeibo-saved"
          action={
            <Link href="/quy-muc-tieu" className={linkClass}>
              Quỹ mục tiêu
            </Link>
          }
        />
      </div>
      <form
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save("final");
        }}
        noValidate
      >
        {vm.questions.map((q) => (
          <Field
            key={q.id}
            label={q.prompt}
            error={firstError(form.fieldErrors, `answers.${q.id}`)}
          >
            {(p) => (
              <Textarea
                {...p}
                value={answers[q.id] ?? ""}
                maxLength={KAKEIBO_ANSWER_MAX}
                onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
              />
            )}
          </Field>
        ))}
        <Field
          label={`Số muốn để dành (${money.code}, không bắt buộc)`}
          error={firstError(form.fieldErrors, "savingsTarget")}
        >
          {(p) => (
            <MoneyInput {...p} value={target} onValueChange={setTarget} className="max-w-xs" />
          )}
        </Field>
        <Field
          label="Ghi chú cuối kỳ"
          hint="Ghi chú không tạo phân bổ."
          error={firstError(form.fieldErrors, "closingNote")}
        >
          {(p) => (
            <Textarea
              {...p}
              rows={4}
              value={note}
              maxLength={KAKEIBO_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        {vm.lastEditedOn ? (
          <p className="num type-caption text-muted-foreground">
            Sửa lần cuối {fmtDateFull(vm.lastEditedOn)}
          </p>
        ) : null}
        <FormError message={form.formError} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => void save("draft")}
            disabled={form.pending}
            data-testid="kakeibo-draft"
          >
            {form.pending ? "Đang lưu…" : "Lưu nháp"}
          </Button>
          <Button type="submit" disabled={form.pending} data-testid="kakeibo-final">
            Lưu ghi chú
          </Button>
        </div>
      </form>
    </div>
  );
}
