"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import type { AccountRef, CategoryRef, Result } from "@/contracts";
import {
  MAX_REGEX_PATTERN_LENGTH,
  type CategoryRuleKind,
  type CategoryRuleMatchType,
  type CategoryRuleVM,
  type CreateCategoryRuleInput,
  type ReorderCategoryRulesInput,
  type RuleTestResultVM,
  type UpdateCategoryRuleInput,
} from "@/contracts/wave3";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { EmptyState } from "@/components/states/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { cn } from "@/lib/utils";

export interface RuleActions {
  createCategoryRule: (input: CreateCategoryRuleInput) => Promise<Result<CategoryRuleVM>>;
  updateCategoryRule: (input: UpdateCategoryRuleInput) => Promise<Result<CategoryRuleVM>>;
  deleteCategoryRule: (input: { id: string }) => Promise<Result<{ id: string }>>;
  reorderCategoryRules: (input: ReorderCategoryRulesInput) => Promise<Result<CategoryRuleVM[]>>;
  testCategoryRules: (input: {
    name: string;
    accountId?: string;
  }) => Promise<Result<RuleTestResultVM>>;
}

export const MATCH_LABELS: Record<CategoryRuleMatchType, string> = {
  contains: "Tên chứa",
  exact: "Tên khớp chính xác",
  startsWith: "Tên bắt đầu bằng",
  regex: "Biểu thức",
};

/** Đích của quy tắc: danh mục gợi ý hoặc "Chuyển nội bộ → {tài khoản}". */
export function ruleTarget(r: CategoryRuleVM): string {
  if (r.kind === "transfer")
    return `Chuyển nội bộ → ${r.transferAccount?.name ?? "tài khoản đối ứng"}`;
  return r.category?.name ?? "—";
}

function ruleState(r: CategoryRuleVM): { label: string; tone: string } {
  if (r.invalidReason === "category_archived")
    return { label: "Danh mục của quy tắc đã lưu trữ", tone: "bg-warning-surface text-warning" };
  if (r.invalidReason === "unsafe_regex")
    return { label: "Biểu thức không an toàn", tone: "bg-negative-surface text-negative" };
  return r.enabled
    ? { label: "Đang bật", tone: "bg-positive-surface text-positive" }
    : { label: "Đã tắt", tone: "bg-muted text-muted-foreground" };
}

/** Quy tắc gợi ý danh mục (wave3-spec §5). */
export function RulesView({
  rules: initialRules,
  categories,
  accounts,
  actions,
}: {
  rules: CategoryRuleVM[];
  categories: CategoryRef[];
  accounts: AccountRef[];
  actions: RuleActions;
}) {
  const router = useRouter();
  const [rules, setRules] = useState(() =>
    [...initialRules].sort((a, b) => a.priority - b.priority),
  );
  const [editing, setEditing] = useState<CategoryRuleVM | "new" | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [deleting, setDeleting] = useState<CategoryRuleVM | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [status, setStatus] = useState("");

  const move = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (moving || target < 0 || target >= rules.length) return;
    const prev = rules;
    const next = [...rules];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setRules(next);
    setMoving(true);
    try {
      const r = await actions.reorderCategoryRules({ ids: next.map((x) => x.id) });
      if (r.ok) {
        setStatus(`${next[target]!.name} lên vị trí ${target + 1}.`);
        router.refresh();
      } else {
        setRules(prev);
        toast.error(`Chưa lưu được thay đổi. ${r.error.message}`);
      }
    } catch {
      setRules(prev);
      toast.error("Chưa lưu được thay đổi.");
    } finally {
      setMoving(false);
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>(`[data-move="${next[target]!.id}:${dir}"]`)
          ?.focus(),
      );
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      const r = await actions.deleteCategoryRule({ id: deleting.id });
      if (r.ok) {
        toast.success("Đã xóa quy tắc.");
        setRules(rules.filter((x) => x.id !== deleting.id));
        setDeleting(null);
        router.refresh();
      } else setDeleteError(`Chưa lưu được thay đổi. ${r.error.message}`);
    } catch {
      setDeleteError("Chưa xác nhận được kết quả. Thử lại để lấy trạng thái thao tác.");
    } finally {
      setDeletePending(false);
    }
  };

  const open = (r: CategoryRuleVM | "new") => {
    setFormKey((k) => k + 1);
    setEditing(r);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex justify-end">
        <Button type="button" onClick={() => open("new")}>
          <Plus aria-hidden="true" />
          Thêm quy tắc
        </Button>
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
      {rules.length === 0 ? (
        <EmptyState
          title="Chưa có quy tắc gợi ý."
          action={<Button onClick={() => open("new")}>Thêm quy tắc</Button>}
        />
      ) : (
        <ol
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
          data-testid="rules-list"
        >
          {rules.map((r, i) => {
            const st = ruleState(r);
            return (
              <li
                key={r.id}
                className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:gap-4"
              >
                <span className="num w-8 text-sm font-semibold text-muted-foreground">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{r.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {MATCH_LABELS[r.matchType]} “{r.pattern}” → {ruleTarget(r)}
                  </p>
                </div>
                <Badge variant="secondary" className={cn("h-6 text-sm", st.tone)}>
                  {st.label}
                </Badge>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    data-move={`${r.id}:-1`}
                    disabled={i === 0 || moving}
                    aria-label={`Lên: ${r.name}`}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    data-move={`${r.id}:1`}
                    disabled={i === rules.length - 1 || moving}
                    aria-label={`Xuống: ${r.name}`}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    aria-label={`Sửa quy tắc ${r.name}`}
                    onClick={() => open(r)}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    aria-label={`Xóa quy tắc ${r.name}`}
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting(r);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <RuleTester actions={actions} />

      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-[520px]"
        >
          <SheetHeader className="border-b border-border pr-14">
            <SheetTitle className="text-block font-[650]">
              {editing === "new" ? "Thêm quy tắc" : "Sửa quy tắc"}
            </SheetTitle>
            <SheetDescription>
              Quy tắc mới áp dụng cho gợi ý tiếp theo; giao dịch đã lưu chỉ đổi khi bạn sửa.
            </SheetDescription>
          </SheetHeader>
          {editing ? (
            <RuleForm
              key={formKey}
              initial={editing === "new" ? undefined : editing}
              categories={categories}
              accounts={accounts}
              actions={actions}
              onDone={() => {
                toast.success("Đã lưu quy tắc.");
                setEditing(null);
                router.refresh();
              }}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Xóa quy tắc ${deleting?.name ?? ""}?`}
        confirmLabel="Xóa"
        destructive
        pending={deletePending}
        onConfirm={remove}
        error={deleteError}
      >
        <p>Quy tắc sẽ thôi gợi ý cho các giao dịch tiếp theo.</p>
      </ConfirmDialog>
    </div>
  );
}

function RuleForm({
  initial,
  categories,
  accounts,
  actions,
  onDone,
}: {
  initial?: CategoryRuleVM;
  categories: CategoryRef[];
  accounts: AccountRef[];
  actions: RuleActions;
  onDone: () => void;
}) {
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const usable = categories.filter((c) => !c.archived && c.kind === "expense");
  const [name, setName] = useState(initial?.name ?? "");
  const [matchType, setMatchType] = useState<CategoryRuleMatchType>(
    initial?.matchType ?? "contains",
  );
  const [pattern, setPattern] = useState(initial?.pattern ?? "");
  const [kind, setKind] = useState<CategoryRuleKind>(initial?.kind ?? "category");
  const [categoryId, setCategoryId] = useState(
    initial?.category && !initial.category.archived ? initial.category.id : "",
  );
  const [transferAccountId, setTransferAccountId] = useState(
    initial?.transferAccount && !initial.transferAccount.archived ? initial.transferAccount.id : "",
  );
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!name.trim()) v.name = ["Nhập tên và cụm chữ cho quy tắc."];
    if (!pattern.trim()) v.pattern = ["Nhập tên và cụm chữ cho quy tắc."];
    else if (matchType === "regex" && pattern.length > MAX_REGEX_PATTERN_LENGTH)
      v.pattern = [`Biểu thức tối đa ${MAX_REGEX_PATTERN_LENGTH} ký tự`];
    if (kind === "category" && !categoryId) v.categoryId = ["Chọn danh mục đang dùng."];
    if (kind === "transfer" && !transferAccountId)
      v.transferAccountId = ["Chọn tài khoản đối ứng."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const body = {
      name: name.trim(),
      matchType,
      pattern: pattern.trim(),
      kind,
      categoryId: kind === "category" ? categoryId : null,
      transferAccountId: kind === "transfer" ? transferAccountId : null,
      enabled,
    };
    const r = await form.run(() =>
      initial
        ? actions.updateCategoryRule({ id: initial.id, ...body })
        : actions.createCategoryRule(body),
    );
    if (r?.ok) onDone();
    else focusFirstInvalid(ref.current);
  };

  return (
    <form
      ref={ref}
      noValidate
      onSubmit={submit}
      className="flex flex-1 flex-col gap-4 p-4"
      aria-label="Quy tắc gợi ý"
    >
      {initial?.invalidReason === "category_archived" ? (
        <p className="rounded-lg bg-warning-surface px-3 py-2 text-sm text-warning">
          Danh mục của quy tắc đã lưu trữ. Chọn danh mục khác.
        </p>
      ) : null}
      <Field label="Tên quy tắc" error={firstError(all, "name")}>
        {(p) => (
          <Input
            {...p}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        )}
      </Field>
      <Field label="Cách so khớp" error={firstError(all, "matchType")}>
        {(p) => (
          <NativeSelect
            {...p}
            value={matchType}
            onChange={(e) => setMatchType(e.target.value as CategoryRuleMatchType)}
          >
            {(Object.keys(MATCH_LABELS) as CategoryRuleMatchType[]).map((m) => (
              <option key={m} value={m}>
                {MATCH_LABELS[m]}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <Field
        label="Cụm chữ"
        error={firstError(all, "pattern")}
        hint="So sau khi chuẩn hóa Unicode, bỏ khoảng trắng thừa và không phân biệt hoa/thường; giữ dấu tiếng Việt."
      >
        {(p) => (
          <Input
            {...p}
            value={pattern}
            maxLength={200}
            onChange={(e) => setPattern(e.target.value)}
          />
        )}
      </Field>
      <Field label="Gợi ý thành" error={firstError(all, "kind")}>
        {(p) => (
          <NativeSelect
            {...p}
            value={kind}
            onChange={(e) => setKind(e.target.value as CategoryRuleKind)}
          >
            <option value="category">Danh mục</option>
            <option value="transfer">Chuyển nội bộ</option>
          </NativeSelect>
        )}
      </Field>
      {kind === "category" ? (
        <Field label="Danh mục gợi ý" error={firstError(all, "categoryId")}>
          {(p) => (
            <NativeSelect {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Chọn danh mục</option>
              {usable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      ) : (
        <Field
          label="Tài khoản đối ứng"
          error={firstError(all, "transferAccountId")}
          hint="Dùng cho trả thẻ, nạp PASMO, rút tiền: dòng khớp sẽ được gợi ý thành chuyển nội bộ."
        >
          {(p) => (
            <NativeSelect
              {...p}
              value={transferAccountId}
              onChange={(e) => setTransferAccountId(e.target.value)}
            >
              <option value="">Chọn tài khoản</option>
              {accounts
                .filter((a) => !a.archived)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </NativeSelect>
          )}
        </Field>
      )}
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="size-4 accent-[var(--primary)]"
        />
        <span className="text-sm">Đang bật</span>
      </label>
      <FormError message={form.formError ? `Chưa lưu được thay đổi. ${form.formError}` : null} />
      <div className="sticky bottom-0 mt-auto flex gap-2 border-t border-border bg-popover pt-3">
        <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
          {form.pending ? "Đang lưu…" : "Lưu quy tắc"}
        </Button>
      </div>
    </form>
  );
}

function RuleTester({ actions }: { actions: RuleActions }) {
  const [name, setName] = useState("");
  const [result, setResult] = useState<RuleTestResultVM | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const r = await actions.testCategoryRules({ name });
      if (r.ok) setResult(r.data);
      else setError(r.error.message);
    } catch {
      setError("Chưa thử được. Thử lại nhé.");
    } finally {
      setPending(false);
    }
  };
  return (
    <section
      aria-labelledby="tester-heading"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <h2 id="tester-heading" className="text-block font-[650]">
        Thử với tên giao dịch
      </h2>
      <form
        onSubmit={run}
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        aria-label="Thử quy tắc"
      >
        <Field label="Tên giao dịch" className="sm:w-80">
          {(p) => (
            <Input {...p} value={name} maxLength={256} onChange={(e) => setName(e.target.value)} />
          )}
        </Field>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Đang kiểm tra…" : "Thử"}
        </Button>
      </form>
      <div aria-live="polite" className="text-sm" data-testid="rule-test-result">
        {error ? <p className="text-negative">{error}</p> : null}
        {result ? (
          result.winner ? (
            <>
              <p className="font-semibold">
                Kết quả · {ruleTarget(result.winner)} · Quy tắc {result.winner.name}
              </p>
              {result.matched.length > 1 ? (
                <p className="text-muted-foreground">
                  {result.matched.length} quy tắc cùng khớp. Quy tắc {result.winner.name} được ưu
                  tiên.
                </p>
              ) : null}
            </>
          ) : (
            <p>Không có quy tắc khớp với tên này.</p>
          )
        ) : null}
        {result?.ignored.length ? (
          <ul className="mt-1 text-muted-foreground">
            {result.ignored.map((x) => (
              <li key={x.rule.id}>
                Bỏ qua {x.rule.name}: {x.reason}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
