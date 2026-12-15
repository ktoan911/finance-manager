"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { BalanceWarnings } from "@/components/accounts/balance-warnings";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Ellipsis, Plus } from "lucide-react";
import {
  ACCOUNT_TYPES,
  defaultIncludeInCashflow,
  isLoanAccountType,
  type AccountResult,
  type UserAccountType,
  type AccountVM,
  type AccountsVM,
  type ArchiveAccountInput,
  type CreateAccountInput,
  type Result,
  type UpdateAccountInput,
} from "@/contracts";
import type { LocalDate } from "@/domain/dates";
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
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/states/empty-state";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { transactionsHref } from "@/lib/ui/drilldown";
import { fmtDateFull } from "@/lib/ui/format";
import { ACCOUNT_TYPE_UI } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";

export interface AccountActions {
  createAccount: (input: CreateAccountInput) => Promise<Result<AccountResult>>;
  updateAccount: (input: UpdateAccountInput) => Promise<Result<AccountResult>>;
  archiveAccount: (input: ArchiveAccountInput) => Promise<Result<AccountResult>>;
}

function AccountForm({
  initial,
  today,
  actions,
  onDone,
  onCancel,
}: {
  initial?: AccountVM;
  today: LocalDate;
  actions: AccountActions;
  onDone: (mode: "create" | "edit") => void;
  onCancel: () => void;
}) {
  const money = useMoney();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [type, setType] = useState<UserAccountType | "">(
    initial && !isLoanAccountType(initial.type) ? initial.type : "",
  );
  const [openingDate, setOpeningDate] = useState<string>(initial?.openingDate ?? today);
  const isCard = type === "credit_card";
  const [opening, setOpening] = useState(
    initial ? String(isCard ? -initial.openingBalance : initial.openingBalance) : "",
  );
  const [include, setInclude] = useState(initial?.includeInCashflow ?? true);
  const [touchedInclude, setTouchedInclude] = useState(Boolean(initial));
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!name.trim()) v.name = ["Nhập tên tài khoản."];
    if (!type) v.type = ["Chọn loại tài khoản."];
    const m = money.error(opening, { allowZero: true });
    if (m)
      v.openingBalance = [
        isCard
          ? "Nhập dư nợ từ 0 trở lên."
          : `Nhập số dư đầu bằng số nguyên ${money.unitWord}, kể cả 0.`,
      ];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const raw = money.read(opening) ?? 0;
    // Thẻ: nhập dư nợ không âm, lưu thành số dư âm (design-spec mục 2).
    const openingBalance = isCard ? -raw : raw;
    const r = await form.run((idempotencyKey, submitMoney) =>
      initial
        ? submitMoney(actions.updateAccount, {
            id: initial.id,
            name: name.trim(),
            openingBalance,
            openingDate: openingDate as LocalDate,
            includeInCashflow: include,
          })
        : submitMoney(actions.createAccount, {
            idempotencyKey,
            name: name.trim(),
            type: type as UserAccountType,
            openingBalance,
            openingDate: openingDate as LocalDate,
            includeInCashflow: include,
          }),
    );
    if (r?.ok) onDone(initial ? "edit" : "create");
    else focusFirstInvalid(ref.current);
  };

  return (
    <form ref={ref} noValidate onSubmit={submit} className="flex flex-1 flex-col gap-4 p-4">
      <Field label="Tên tài khoản" error={firstError(all, "name")}>
        {(p) => (
          <Input
            {...p}
            value={name}
            maxLength={60}
            placeholder="Ví dụ: Ngân hàng chính"
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        )}
      </Field>
      <Field
        label="Loại tài khoản"
        error={firstError(all, "type")}
        hint={initial ? "Không đổi được loại khi tài khoản đã có lịch sử." : undefined}
      >
        {(p) => (
          <NativeSelect
            {...p}
            value={type}
            disabled={Boolean(initial)}
            onChange={(e) => {
              const t = e.target.value as UserAccountType;
              setType(t);
              if (!touchedInclude && t) setInclude(defaultIncludeInCashflow(t));
            }}
          >
            <option value="">Chọn loại tài khoản</option>
            {ACCOUNT_TYPES.map((t) => (
              <option key={t} value={t}>
                {ACCOUNT_TYPE_UI[t].label}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ngày số dư" error={firstError(all, "openingDate")}>
          {(p) => (
            <DateInput {...p} className="num" value={openingDate} onValueChange={setOpeningDate} />
          )}
        </Field>
        <Field
          label={money.label(isCard ? "Dư nợ đầu" : "Số dư đầu")}
          error={firstError(all, "openingBalance")}
          hint={isCard ? "Nhập dư nợ, ví dụ 12000." : "Nhập số dư tại ngày bạn chọn."}
        >
          {(p) => <MoneyInput {...p} value={opening} onValueChange={setOpening} />}
        </Field>
      </div>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-input bg-card p-3">
        <input
          type="checkbox"
          checked={include}
          onChange={(e) => {
            setInclude(e.target.checked);
            setTouchedInclude(true);
          }}
          className="mt-1 size-4 accent-[var(--primary)]"
        />
        <span className="text-sm">
          <span className="block font-medium">Tính vào dòng tiền</span>
          <span className="text-muted-foreground">
            Số dư tài khoản đang dùng được cộng vào số dư hiện tại khi bật.
          </span>
        </span>
      </label>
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
          {form.pending ? "Đang lưu…" : "Lưu tài khoản"}
        </Button>
      </div>
    </form>
  );
}

/** Trang Tài khoản: danh sách, số dư, tạo/sửa/lưu trữ, cờ tính vào dòng tiền (design-spec mục 5). */
export function AccountsView({ vm, actions }: { vm: AccountsVM; actions: AccountActions }) {
  const money = useMoney();
  const router = useRouter();
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [editing, setEditing] = useState<AccountVM | "new" | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [archiving, setArchiving] = useState<AccountVM | null>(null);
  const [archivePending, setArchivePending] = useState(false);
  const [detail, setDetail] = useState<AccountVM | null>(null);
  const list = vm.accounts.filter((a) => (tab === "active" ? !a.archived : a.archived));
  const today = vm.asOf;

  const open = (a: AccountVM | "new") => {
    setFormKey((k) => k + 1);
    setEditing(a);
  };

  const archive = async (a: AccountVM, archived: boolean) => {
    setArchivePending(true);
    try {
      const r = await actions.archiveAccount({ id: a.id, archived });
      if (r.ok) {
        toast.success(archived ? `Đã lưu trữ ${a.name}.` : `Đã đưa ${a.name} vào sử dụng lại.`);
        setArchiving(null);
        router.refresh();
      } else toast.error(r.error.message);
    } catch {
      toast.error("Chưa lưu được. Thử lại nhé.");
    } finally {
      setArchivePending(false);
    }
  };

  const menu = (a: AccountVM) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Thao tác với ${a.name}`}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild className="min-h-11">
          <Link
            href={transactionsHref({
              time: { kind: "year", anchor: today },
              accountId: a.id,
              back: "/tai-khoan",
            })}
          >
            Xem giao dịch
          </Link>
        </DropdownMenuItem>
        {a.type === "credit_card" ? (
          <DropdownMenuItem asChild className="min-h-11">
            <Link href={`/tai-khoan/${encodeURIComponent(a.id)}/the`}>Kỳ sao kê</Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem asChild className="min-h-11">
          <Link href={`/tai-khoan/${encodeURIComponent(a.id)}/doi-soat`}>Đối soát</Link>
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11" onSelect={() => open(a)}>
          Sửa
        </DropdownMenuItem>
        {a.archived ? (
          <DropdownMenuItem className="min-h-11" onSelect={() => archive(a, false)}>
            Đưa vào sử dụng lại
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem className="min-h-11" onSelect={() => setArchiving(a)}>
            Lưu trữ
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const balance = (a: AccountVM) => (
    <span className="flex flex-col items-end">
      <span className={cn("num font-semibold", a.balance < 0 && "text-negative")}>
        {money.format(a.balance)}
      </span>
      {a.type === "credit_card" && a.balance < 0 ? (
        <span className="num type-caption font-medium text-muted-foreground">
          Dư nợ {money.format(-a.balance)}
        </span>
      ) : null}
    </span>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Tài khoản"
        actions={
          <Button type="button" onClick={() => open("new")}>
            <Plus aria-hidden="true" />
            Thêm tài khoản
          </Button>
        }
      />
      <BalanceWarnings warnings={vm.warnings} />
      <dl className="grid grid-cols-3 gap-3 rounded-xl border border-border bg-card p-4 text-sm">
        <div>
          <dt className="text-muted-foreground">Số dư tính vào dòng tiền</dt>
          <dd className="num type-kpi-2 font-[650]">{money.format(vm.totals.liquid)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Dư nợ thẻ</dt>
          <dd className="num type-kpi-2 font-[650]">{money.format(vm.totals.creditCardDebt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Tổng số dư</dt>
          <dd className="num type-kpi-2 font-[650]">{money.format(vm.totals.net)}</dd>
        </div>
      </dl>
      {/* FE-3: bộ lọc danh sách là nhóm nút bật/tắt (không phải tab thiếu tabpanel). */}
      <div
        role="group"
        aria-label="Lọc tài khoản"
        className="inline-flex w-fit rounded-lg bg-muted p-1"
      >
        {(
          [
            ["active", "Đang dùng"],
            ["archived", "Đã lưu trữ"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              "min-h-11 rounded-md px-4 text-sm font-medium",
              tab === value
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        tab === "active" ? (
          <EmptyState
            title="Chưa có tài khoản đang dùng."
            action={<Button onClick={() => open("new")}>Thêm tài khoản</Button>}
          />
        ) : (
          <EmptyState title="Chưa có tài khoản đã lưu trữ." />
        )
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
            <table className="w-full text-sm" data-testid="accounts-table">
              <caption className="sr-only">Danh sách tài khoản và số dư</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Tên
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Loại
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Tính vào dòng tiền
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Số dư
                  </th>
                  <th scope="col" className="w-14 px-2 py-3">
                    <span className="sr-only">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((a) => {
                  const Icon = ACCOUNT_TYPE_UI[a.type].icon;
                  return (
                    <tr key={a.id} className="border-t border-border">
                      <th scope="row" className="px-4 py-1 text-left font-medium">
                        <button
                          type="button"
                          onClick={() => setDetail(a)}
                          className="inline-flex min-h-11 items-center gap-2 underline-offset-4 hover:underline"
                        >
                          <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
                          {a.name}
                        </button>
                      </th>
                      <td className="px-4 py-1">{ACCOUNT_TYPE_UI[a.type].label}</td>
                      <td className="px-4 py-1">{a.includeInCashflow ? "Có" : "Không"}</td>
                      <td className="px-4 py-1 text-right">{balance(a)}</td>
                      <td className="px-2 py-1 text-right">{menu(a)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card md:hidden">
            {list.map((a) => (
              <li key={a.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
                <button
                  type="button"
                  onClick={() => setDetail(a)}
                  className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-2 text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{a.name}</span>
                    <span className="type-caption font-medium text-muted-foreground">
                      {ACCOUNT_TYPE_UI[a.type].label}
                      {a.includeInCashflow ? " · Tính vào dòng tiền" : ""}
                    </span>
                  </span>
                  {balance(a)}
                </button>
                {menu(a)}
              </li>
            ))}
          </ul>
        </>
      )}

      <Sheet open={detail !== null} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent
          side="right"
          className="w-full overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-[480px]"
        >
          {detail ? (
            <>
              <SheetHeader className="border-b border-border pr-14">
                <SheetTitle className="type-block font-[650]">{detail.name}</SheetTitle>
                <SheetDescription>
                  {ACCOUNT_TYPE_UI[detail.type].label}
                  {detail.archived ? " · Đã lưu trữ" : ""}
                </SheetDescription>
              </SheetHeader>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 px-4 text-sm">
                <dt className="text-muted-foreground">
                  Số dư đầu · {fmtDateFull(detail.openingDate)}
                </dt>
                <dd className="num text-right">{money.format(detail.openingBalance)}</dd>
                <dt className="text-muted-foreground">Số dư hiện tại · {fmtDateFull(vm.asOf)}</dt>
                <dd className="num text-right font-semibold">{money.format(detail.balance)}</dd>
                <dt className="text-muted-foreground">Số giao dịch</dt>
                <dd className="num text-right">{detail.transactionCount}</dd>
                <dt className="text-muted-foreground">Tính vào dòng tiền</dt>
                <dd className="text-right">
                  {detail.includeInCashflow ? (
                    <Badge variant="secondary">Có</Badge>
                  ) : (
                    <Badge variant="outline">Không</Badge>
                  )}
                </dd>
              </dl>
              <div className="flex flex-wrap gap-2 px-4">
                <Button asChild variant="outline">
                  <Link
                    href={transactionsHref({
                      time: { kind: "year", anchor: vm.asOf },
                      accountId: detail.id,
                      back: "/tai-khoan",
                    })}
                  >
                    Xem giao dịch
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href={`/tai-khoan/${encodeURIComponent(detail.id)}/doi-soat`}>
                    Đối soát tài khoản
                  </Link>
                </Button>
                <Button
                  onClick={() => {
                    const a = detail;
                    setDetail(null);
                    open(a);
                  }}
                >
                  Sửa
                </Button>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-[520px]"
        >
          <SheetHeader className="border-b border-border pr-14">
            <SheetTitle className="type-block font-[650]">
              {editing === "new" ? "Thêm tài khoản" : "Sửa tài khoản"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              Tên, loại, số dư đầu và phạm vi dòng tiền
            </SheetDescription>
          </SheetHeader>
          {editing ? (
            <AccountForm
              key={formKey}
              initial={editing === "new" ? undefined : editing}
              today={vm.asOf}
              actions={actions}
              onCancel={() => setEditing(null)}
              onDone={(mode) => {
                toast.success(mode === "create" ? "Đã thêm tài khoản." : "Đã lưu tài khoản.");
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
        pending={archivePending}
        onConfirm={() => archiving && archive(archiving, true)}
      >
        {archiving ? (
          <>
            <p>Lịch sử vẫn xem được. {archiving.name} sẽ thôi xuất hiện khi tạo giao dịch mới.</p>
            {archiving.includeInCashflow ? (
              <p className="font-semibold">Tài khoản này sẽ rời phạm vi tính dòng tiền.</p>
            ) : null}
            {archiving.pendingPlannedCount > 0 ? (
              <p className="font-semibold">
                Kiểm tra {archiving.pendingPlannedCount} khoản kế hoạch dùng tài khoản này.
              </p>
            ) : null}
          </>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
