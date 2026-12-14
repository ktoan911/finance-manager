"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Ellipsis, LogOut, Plus } from "lucide-react";
import {
  SPENDING_GROUPS,
  SPENDING_GROUP_LABELS,
  type ArchiveCategoryInput,
  type CategoryKind,
  type CategoryResult,
  type CategorySettingsVM,
  type CreateCategoryInput,
  type GoalRef,
  type Result,
  type RolloverPolicy,
  type SettingsVM,
  type SpendingGroup,
  type UpdateCategoryInput,
  type UpdateSettingsInput,
  type UpdateSettingsResult,
} from "@/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { PageHeader } from "@/components/shell/page-header";
import { Notice } from "@/components/states/notice";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { authClient } from "@/lib/auth-client";
import { fmtDateFull } from "@/lib/ui/format";
import { ROLLOVER_UI } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";
import { ApproxVndSettings } from "./approx-vnd-settings";
import { CurrencySection, type ChangeCurrencyAction } from "./currency-section";

export interface SettingsActions {
  updateSettings: (input: UpdateSettingsInput) => Promise<Result<UpdateSettingsResult>>;
  createCategory: (input: CreateCategoryInput) => Promise<Result<CategoryResult>>;
  updateCategory: (input: UpdateCategoryInput) => Promise<Result<CategoryResult>>;
  archiveCategory: (input: ArchiveCategoryInput) => Promise<Result<CategoryResult>>;
  changeCurrency: ChangeCurrencyAction;
}

const section = "flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-6";
const h2 = "type-block font-[650] lg:type-block-lg";

function ScheduleForm({ vm, actions }: { vm: SettingsVM; actions: SettingsActions }) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const s = vm.settings;
  const [payDay, setPayDay] = useState(String(s.payDay));
  const [mode, setMode] = useState(s.budgetMode);
  const [reserve, setReserve] = useState(String(s.reserveAmount));
  const [extra, setExtra] = useState(String(s.forecastExtraDays));
  const [paydayEarly, setPaydayEarly] = useState(s.paydayEarly);
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };
  const scheduleChanged = Number(payDay) !== s.payDay || mode !== s.budgetMode;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    const pd = Number(payDay);
    if (!Number.isInteger(pd) || pd < 1 || pd > 31) v.payDay = ["Chọn một ngày từ 1 đến 31."];
    if (money.error(reserve, { allowZero: true }))
      v.reserveAmount = [`Nhập số nguyên ${money.unitWord} từ 0 trở lên.`];
    const ex = Number(extra);
    if (!/^\d+$/.test(extra) || ex > 366)
      v.forecastExtraDays = ["Nhập số ngày là số nguyên từ 0 đến 366."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((_key, submitMoney) =>
      submitMoney(actions.updateSettings, {
        payDay: pd,
        budgetMode: mode,
        reserveAmount: money.read(reserve) ?? 0,
        forecastExtraDays: ex,
        paydayEarly,
      }),
    );
    if (r?.ok) {
      toast.success(
        r.data.scheduleEffectiveFrom
          ? `Đã lưu cài đặt. Lịch mới áp dụng từ ${fmtDateFull(r.data.scheduleEffectiveFrom)}.`
          : "Đã lưu cài đặt.",
      );
      router.refresh();
    }
  };

  return (
    <form ref={ref} noValidate onSubmit={submit} className={section} aria-labelledby="ky-luong">
      <h2 id="ky-luong" className={h2}>
        Kỳ lương và ngân sách
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          label="Ngày nhận lương"
          hint="Nếu tháng có ít ngày hơn, Sổ Tiền dùng ngày cuối tháng."
          error={firstError(all, "payDay")}
        >
          {(p) => (
            <Input
              {...p}
              type="number"
              inputMode="numeric"
              min={1}
              max={31}
              className="num"
              value={payDay}
              onChange={(e) => setPayDay(e.target.value)}
            />
          )}
        </Field>
        <Field label="Kỳ ngân sách" error={firstError(all, "budgetMode")}>
          {(p) => (
            <NativeSelect
              {...p}
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
            >
              <option value="pay_period">Kỳ lương</option>
              <option value="calendar_month">Tháng dương lịch</option>
            </NativeSelect>
          )}
        </Field>
        <Field
          label={money.label("Tiền dự phòng")}
          hint="Số tiền này được trừ khi tính còn tiêu được."
          error={firstError(all, "reserveAmount")}
        >
          {(p) => <MoneyInput {...p} value={reserve} onValueChange={setReserve} />}
        </Field>
        <Field
          label="Dự báo thêm sau ngày lương (ngày)"
          hint="Mặc định 14 ngày. Nhập 0 để dự báo đến ngày lương kế tiếp."
          error={firstError(all, "forecastExtraDays")}
        >
          {(p) => (
            <Input
              {...p}
              type="number"
              inputMode="numeric"
              min={0}
              max={366}
              className="num"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            />
          )}
        </Field>
      </div>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-input bg-card p-3">
        <input
          type="checkbox"
          name="paydayEarly"
          checked={paydayEarly}
          onChange={(e) => setPaydayEarly(e.target.checked)}
          className="mt-1 size-4 accent-[var(--primary)]"
        />
        <span className="text-sm">
          <span className="block font-medium">
            Lương trả sớm khi rơi vào cuối tuần hoặc ngày lễ
          </span>
          <span className="text-muted-foreground">
            Theo thông lệ ở Nhật, tiền lương về ngày làm việc liền trước. Chỉ đổi ngày tiền về trong
            dự báo và &ldquo;còn tiêu được&rdquo;; kỳ ngân sách giữ nguyên.
          </span>
        </span>
      </label>
      <Notice
        tone={scheduleChanged ? "warning" : "info"}
        role={scheduleChanged ? "status" : undefined}
      >
        <span className="num">
          Lịch mới áp dụng từ {fmtDateFull(vm.schedule.nextEffectiveFrom)}. Kỳ đã tạo giữ nguyên
          ngày bắt đầu và kết thúc. Thay đổi ngày lương chỉ áp dụng cho các kỳ tương lai.
        </span>
      </Notice>
      <FormError message={form.formError} />
      <div>
        <Button type="submit" disabled={form.pending}>
          {form.pending ? "Đang lưu…" : "Lưu cài đặt"}
        </Button>
      </div>
    </form>
  );
}

function CategoryForm({
  initial,
  actions,
  goals,
  onDone,
  onCancel,
}: {
  initial?: CategorySettingsVM;
  actions: SettingsActions;
  /** Quỹ mục tiêu đang dùng (chính sách "Chuyển vào quỹ mục tiêu"). */
  goals: GoalRef[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const money = useMoney();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<CategoryKind>(initial?.kind ?? "expense");
  const [group, setGroup] = useState<SpendingGroup | "">(initial?.spendingGroup ?? "flexible");
  const [policy, setPolicy] = useState<RolloverPolicy>(initial?.rolloverPolicy ?? "carry");
  const [goalId, setGoalId] = useState(initial?.rolloverGoal?.id ?? "");
  // Quỹ đang gắn có thể đã lưu trữ: vẫn hiện trong danh sách để không mất lựa chọn.
  const goalOptions =
    initial?.rolloverGoal && !goals.some((g) => g.id === initial.rolloverGoal?.id)
      ? [...goals, initial.rolloverGoal]
      : goals;
  const [limit, setLimit] = useState(
    initial?.defaultLimit != null ? String(initial.defaultLimit) : "",
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!name.trim()) v.name = ["Nhập tên danh mục."];
    if (kind === "expense" && !group) v.spendingGroup = ["Chọn nhóm chi tiêu."];
    if (kind === "expense" && policy === "to_goal" && !goalId)
      v.rolloverGoalId = ["Chọn quỹ mục tiêu nhận phần dư."];
    if (kind === "expense" && limit.trim() && money.error(limit, { allowZero: true }))
      v.defaultLimit = [`Nhập hạn mức là số nguyên ${money.unitWord} từ 0 trở lên.`];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const defaultLimit = kind === "expense" && limit.trim() ? money.read(limit) : null;
    const r = await form.run((idempotencyKey, submitMoney) =>
      initial
        ? submitMoney(actions.updateCategory, {
            id: initial.id,
            name: name.trim(),
            ...(kind === "expense"
              ? {
                  spendingGroup: (group || undefined) as SpendingGroup | undefined,
                  rolloverPolicy: policy,
                  rolloverGoalId: policy === "to_goal" ? goalId : null,
                }
              : {}),
            defaultLimit,
          })
        : submitMoney(actions.createCategory, {
            idempotencyKey,
            name: name.trim(),
            kind,
            spendingGroup: kind === "expense" ? (group as SpendingGroup) : null,
            rolloverPolicy: kind === "expense" ? policy : "carry",
            ...(kind === "expense" && policy === "to_goal" ? { rolloverGoalId: goalId } : {}),
            defaultLimit,
          }),
    );
    if (r?.ok) onDone();
    else focusFirstInvalid(ref.current);
  };

  return (
    <form ref={ref} noValidate onSubmit={submit} className="flex flex-1 flex-col gap-4 p-4">
      <Field label="Tên danh mục" error={firstError(all, "name")}>
        {(p) => (
          <Input
            {...p}
            value={name}
            maxLength={60}
            placeholder="Ví dụ: Ăn ngoài"
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        )}
      </Field>
      <Field
        label="Loại danh mục"
        error={firstError(all, "kind")}
        hint={initial ? "Không đổi được loại danh mục." : undefined}
      >
        {(p) => (
          <NativeSelect
            {...p}
            value={kind}
            disabled={Boolean(initial)}
            onChange={(e) => setKind(e.target.value as CategoryKind)}
          >
            <option value="expense">Chi</option>
            <option value="income">Thu</option>
          </NativeSelect>
        )}
      </Field>
      {kind === "expense" ? (
        <>
          <Field label="Nhóm chi tiêu" error={firstError(all, "spendingGroup")}>
            {(p) => (
              <NativeSelect
                {...p}
                value={group}
                onChange={(e) => setGroup(e.target.value as SpendingGroup)}
              >
                {SPENDING_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {SPENDING_GROUP_LABELS[g]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            label={money.label("Hạn mức mặc định")}
            hint="Ví dụ: 30000 · Dùng cho các kỳ ngân sách tạo sau."
            error={firstError(all, "defaultLimit")}
          >
            {(p) => <MoneyInput {...p} value={limit} onValueChange={setLimit} />}
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Cách xử lý phần dư</legend>
            <div className="flex flex-col gap-2">
              {(["carry", "return_unassigned", "to_goal"] as const).map((pol) => (
                <label
                  key={pol}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm",
                    pol === "to_goal" && goalOptions.length === 0
                      ? "cursor-not-allowed opacity-70"
                      : "cursor-pointer",
                    policy === pol ? "border-primary bg-accent" : "border-input bg-card",
                  )}
                >
                  <input
                    type="radio"
                    name="rollover"
                    disabled={pol === "to_goal" && goalOptions.length === 0}
                    checked={policy === pol}
                    onChange={() => setPolicy(pol)}
                    className="size-4 accent-[var(--primary)]"
                  />
                  {ROLLOVER_UI[pol]}
                </label>
              ))}
            </div>
            {goalOptions.length === 0 ? (
              <p className="mt-1.5 type-caption font-medium text-muted-foreground">
                Tạo quỹ ở trang{" "}
                <Link
                  href="/quy-muc-tieu"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  Quỹ mục tiêu
                </Link>{" "}
                để chuyển phần dư của danh mục vào quỹ.
              </p>
            ) : null}
          </fieldset>
          {policy === "to_goal" ? (
            <Field label="Quỹ nhận phần dư" error={firstError(all, "rolloverGoalId")}>
              {(p) => (
                <NativeSelect {...p} value={goalId} onChange={(e) => setGoalId(e.target.value)}>
                  <option value="">Chọn quỹ</option>
                  {goalOptions.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          ) : null}
        </>
      ) : null}
      <FormError message={form.formError} />
      <div className="sticky bottom-0 mt-auto flex gap-2 border-t border-border bg-popover pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          className="hidden sm:inline-flex"
        >
          Hủy
        </Button>
        <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
          {form.pending ? "Đang lưu…" : "Lưu danh mục"}
        </Button>
      </div>
    </form>
  );
}

const emptySubscribe = () => () => {};

function ThemePicker() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const value = mounted ? (theme ?? "system") : "system";
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Giao diện</legend>
      <div className="grid grid-cols-3 gap-2 sm:max-w-md">
        {(
          [
            ["system", "Theo thiết bị"],
            ["light", "Sáng"],
            ["dark", "Tối"],
          ] as const
        ).map(([v, label]) => (
          <label
            key={v}
            className={cn(
              "flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border px-2 text-sm font-medium",
              value === v ? "border-primary bg-accent" : "border-input bg-card",
            )}
          >
            <input
              type="radio"
              name="theme"
              className="sr-only"
              checked={value === v}
              onChange={() => setTheme(v)}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Trang Cài đặt (design-spec mục 8). */
export function SettingsView({
  vm,
  actions,
  goals = [],
}: {
  vm: SettingsVM;
  actions: SettingsActions;
  /** Quỹ mục tiêu đang dùng, cho chính sách phần dư "Chuyển vào quỹ mục tiêu". */
  goals?: GoalRef[];
}) {
  const money = useMoney();
  const router = useRouter();
  const [editing, setEditing] = useState<CategorySettingsVM | "new" | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [archiving, setArchiving] = useState<CategorySettingsVM | null>(null);
  const [pending, setPending] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const active = vm.categories.filter((c) => !c.archived);
  const archived = vm.categories.filter((c) => c.archived);
  const open = (c: CategorySettingsVM | "new") => {
    setFormKey((k) => k + 1);
    setEditing(c);
  };

  const archive = async (c: CategorySettingsVM, value: boolean) => {
    setPending(true);
    try {
      const r = await actions.archiveCategory({ id: c.id, archived: value });
      if (r.ok) {
        toast.success(value ? `Đã lưu trữ ${c.name}.` : `Đã đưa ${c.name} vào sử dụng lại.`);
        setArchiving(null);
        router.refresh();
      } else toast.error(r.error.message);
    } catch {
      toast.error("Chưa lưu được. Thử lại nhé.");
    } finally {
      setPending(false);
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      await authClient.signOut();
    } finally {
      router.push("/login");
    }
  };

  const row = (c: CategorySettingsVM) => (
    <tr key={c.id} className="border-t border-border">
      <th scope="row" className="px-4 py-1 text-left font-medium">
        <span className="inline-flex min-h-11 items-center gap-2">
          {c.name}
          {c.archived ? <Badge variant="outline">Đã lưu trữ</Badge> : null}
        </span>
      </th>
      <td className="px-4 py-1">{c.kind === "expense" ? "Chi" : "Thu"}</td>
      <td className="px-4 py-1 text-muted-foreground">
        {c.kind === "expense"
          ? c.rolloverPolicy === "to_goal" && c.rolloverGoal
            ? `${ROLLOVER_UI.to_goal}: ${c.rolloverGoal.name}`
            : ROLLOVER_UI[c.rolloverPolicy]
          : "—"}
      </td>
      <td className="num px-4 py-1 text-right">
        {c.defaultLimit != null ? money.format(c.defaultLimit) : "—"}
      </td>
      <td className="px-2 py-1 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`Thao tác với ${c.name}`}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="min-h-11" onSelect={() => open(c)}>
              Sửa
            </DropdownMenuItem>
            {c.archived ? (
              <DropdownMenuItem className="min-h-11" onSelect={() => archive(c, false)}>
                Đưa vào sử dụng lại
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem className="min-h-11" onSelect={() => setArchiving(c)}>
                Lưu trữ
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Cài đặt" />
      <ScheduleForm vm={vm} actions={actions} />

      <section className={section} aria-labelledby="danh-muc">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="danh-muc" className={h2}>
            Danh mục
          </h2>
          <Button type="button" variant="outline" onClick={() => open("new")}>
            <Plus aria-hidden="true" />
            Thêm danh mục
          </Button>
        </div>
        <div className="relative overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[560px] text-sm">
            <caption className="sr-only">Danh mục thu chi</caption>
            <thead className="bg-muted">
              <tr>
                <th scope="col" className="px-4 py-2 text-left font-semibold">
                  Tên
                </th>
                <th scope="col" className="px-4 py-2 text-left font-semibold">
                  Loại
                </th>
                <th scope="col" className="px-4 py-2 text-left font-semibold">
                  Cách xử lý phần dư
                </th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">
                  Hạn mức mặc định
                </th>
                <th scope="col" className="w-14 px-2 py-2">
                  <span className="sr-only">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {active.map(row)}
              {archived.map(row)}
            </tbody>
          </table>
        </div>
      </section>

      <section className={section} aria-labelledby="giao-dien">
        <h2 id="giao-dien" className={h2}>
          Giao diện và vùng
        </h2>
        <ThemePicker />
        <p className="text-sm text-muted-foreground">Tiếng Việt · Giờ Tokyo</p>
        <CurrencySection
          currency={vm.settings.currency}
          changeCurrency={actions.changeCurrency}
          history={vm.currencyChanges}
          budgetMode={vm.settings.budgetMode}
        />
        <ApproxVndSettings history={vm.currencyChanges} />
      </section>

      <section className={section} aria-labelledby="du-lieu">
        <h2 id="du-lieu" className={h2}>
          Dữ liệu
        </h2>
        <p className="text-sm text-muted-foreground">
          Tải bản sao dữ liệu, khôi phục từ tệp (có xem trước) và xuất CSV ở{" "}
          <Link
            href="/cai-dat/sao-luu"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Sao lưu và khôi phục
          </Link>
          .
        </p>
      </section>

      <section className={section} aria-labelledby="phien">
        <h2 id="phien" className={h2}>
          Phiên đăng nhập
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            {vm.owner.name ? `${vm.owner.name} · ` : ""}
            {vm.owner.email}
          </p>
          <Button type="button" variant="outline" onClick={signOut} disabled={signingOut}>
            <LogOut aria-hidden="true" />
            Đăng xuất
          </Button>
        </div>
      </section>

      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-[520px]"
        >
          <SheetHeader className="border-b border-border pr-14">
            <SheetTitle className="type-block font-[650]">
              {editing === "new" ? "Thêm danh mục" : "Sửa danh mục"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              Tên, loại, hạn mức mặc định và cách xử lý phần dư
            </SheetDescription>
          </SheetHeader>
          {editing ? (
            <CategoryForm
              key={formKey}
              initial={editing === "new" ? undefined : editing}
              actions={actions}
              goals={goals}
              onCancel={() => setEditing(null)}
              onDone={() => {
                toast.success("Đã lưu danh mục.");
                setEditing(null);
                router.refresh();
              }}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={`Lưu trữ ${archiving?.name ?? ""}?`}
        confirmLabel="Lưu trữ"
        pending={pending}
        onConfirm={() => archiving && archive(archiving, true)}
      >
        {archiving ? (
          <p>Lịch sử vẫn xem được. {archiving.name} sẽ thôi xuất hiện khi tạo giao dịch mới.</p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
