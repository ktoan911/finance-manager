"use client";

/**
 * D38: thử thách không chi tiêu — tạo nhanh từ mẫu hoặc tự chọn danh mục/số ngày; mỗi thẻ có lịch
 * từng ngày (giữ được / đã chi / hôm nay), chuỗi hiện tại, tiền tiết kiệm ước tính.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Flame, Loader2, Plus, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type {
  ChallengeIdInput,
  ChallengesVM,
  ChallengeVM,
  CreateChallengeInput,
} from "@/contracts/tools";
import { CHALLENGE_MAX_DAYS, type ChallengeKind } from "@/domain/challenges";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useMoney } from "@/components/providers/currency-provider";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface ChallengesActions {
  createChallenge: (i: CreateChallengeInput) => Promise<Result<{ id: string }>>;
  endChallenge: (i: ChallengeIdInput) => Promise<Result<{ ended: true }>>;
  deleteChallenge: (i: ChallengeIdInput) => Promise<Result<{ deleted: true }>>;
}

const STATE_LABEL: Record<ChallengeVM["progress"]["state"], string> = {
  upcoming: "Sắp bắt đầu",
  active: "Đang chạy",
  completed: "Hoàn thành",
  failed: "Đã kết thúc",
  ended: "Đã dừng",
};

const DAY_TONE = {
  kept: "bg-positive text-white",
  broken: "bg-negative text-white",
  today: "bg-primary/20 text-primary ring-2 ring-primary",
  future: "bg-muted text-muted-foreground",
} as const;

function findCategory(cats: ChallengesVM["categories"], re: RegExp) {
  return cats.find((c) => re.test(c.name))?.id;
}

function ChallengeCard({
  c,
  vm,
  onEnd,
  onDelete,
  pending,
}: {
  c: ChallengeVM;
  vm: ChallengesVM;
  onEnd: () => void;
  onDelete: () => void;
  pending: boolean;
}) {
  const money = useMoney();
  const p = c.progress;
  const live = p.state === "active" || p.state === "upcoming";
  return (
    <article
      data-testid="challenge-card"
      className={cn(
        "flex flex-col gap-4 rounded-2xl border bg-card p-5",
        p.state === "completed" ? "border-positive/50" : "border-border",
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold">{c.name}</h2>
          <p className="text-xs text-muted-foreground">
            {c.kind === "no_spend"
              ? "Không chi gì (trừ hóa đơn cố định)"
              : `Không chi: ${c.categoryNames.join(", ")}`}{" "}
            · {fmtDate(c.start, vm.today)} → {fmtDate(p.lastDay, vm.today)}
          </p>
        </div>
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-xs font-semibold",
            p.state === "active"
              ? "bg-accent text-accent-foreground"
              : p.state === "completed"
                ? "bg-positive-surface text-positive"
                : "bg-muted text-muted-foreground",
          )}
        >
          {STATE_LABEL[p.state]}
        </span>
      </header>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-muted/60 p-2">
          <p className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
            <Flame aria-hidden="true" className="size-3.5 text-warning" />
            Chuỗi
          </p>
          <p className="num text-xl font-bold">{p.currentStreak} ngày</p>
        </div>
        <div className="rounded-xl bg-muted/60 p-2">
          <p className="text-xs text-muted-foreground">Giữ được</p>
          <p className="num text-xl font-bold">
            {p.keptDays}/{c.days}
          </p>
        </div>
        <div className="rounded-xl bg-muted/60 p-2">
          <p className="text-xs text-muted-foreground">Tiết kiệm ~</p>
          <p className="num text-xl font-bold text-positive">{money.format(p.savedEstimate)}</p>
        </div>
      </div>

      <ol className="flex flex-wrap gap-1.5" aria-label="Từng ngày">
        {p.days.map((d, i) => (
          <li
            key={d.date}
            title={`${fmtDate(d.date, vm.today)}${d.spent > 0 ? `: đã chi ${money.format(d.spent)}` : ""}`}
            className={cn(
              "flex size-8 items-center justify-center rounded-full text-xs font-semibold",
              DAY_TONE[d.status],
            )}
          >
            <span className="sr-only">
              {fmtDate(d.date, vm.today)}:{" "}
              {d.status === "kept"
                ? "giữ được"
                : d.status === "broken"
                  ? `đã chi ${money.format(d.spent)}`
                  : d.status === "today"
                    ? "hôm nay, chưa chi"
                    : "chưa tới"}
            </span>
            <span aria-hidden="true">{i + 1}</span>
          </li>
        ))}
      </ol>

      <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {p.brokenDays > 0
            ? `${p.brokenDays} ngày đã chi (${money.format(p.spentInScope)}). Chuỗi dài nhất ${p.bestStreak} ngày.`
            : p.state === "completed"
              ? "Giữ trọn mọi ngày. Tuyệt vời!"
              : `Ước tính theo mức chi trước đây ${money.format(c.baselinePerDay)}/ngày.`}
        </span>
        <span className="flex gap-1">
          {live ? (
            <Button type="button" variant="ghost" size="sm" onClick={onEnd} disabled={pending}>
              Dừng
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDelete}
            disabled={pending}
            aria-label={`Xóa ${c.name}`}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </Button>
        </span>
      </footer>
    </article>
  );
}

export function ChallengesView({ vm, actions }: { vm: ChallengesVM; actions: ChallengesActions }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [custom, setCustom] = useState(false);
  const [kind, setKind] = useState<ChallengeKind>("categories");
  const [days, setDays] = useState("7");
  const [cats, setCats] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<ChallengeVM | null>(null);

  const dining = findCategory(vm.categories, /ăn ngoài|外食|nhà hàng|cafe|cà phê/i);
  const shopping = findCategory(vm.categories, /mua sắm|shopping|買い物/i);
  const templates: { label: string; input: CreateChallengeInput }[] = [
    ...(dining
      ? [
          {
            label: "7 ngày không ăn ngoài",
            input: {
              kind: "categories" as const,
              categoryIds: [dining],
              days: 7,
              name: "7 ngày không ăn ngoài",
            },
          },
        ]
      : []),
    {
      label: "3 ngày không chi gì",
      input: { kind: "no_spend", days: 3, name: "3 ngày không chi gì" },
    },
    ...(shopping
      ? [
          {
            label: "30 ngày không mua sắm",
            input: {
              kind: "categories" as const,
              categoryIds: [shopping],
              days: 30,
              name: "30 ngày không mua sắm",
            },
          },
        ]
      : []),
  ];

  const create = (input: CreateChallengeInput) =>
    startTransition(async () => {
      const r = await actions.createChallenge(input);
      if (!r.ok) {
        toast.error(r.error.fieldErrors?.categoryIds?.[0] ?? r.error.message);
        return;
      }
      toast.success("Bắt đầu thử thách. Cố lên!");
      setCustom(false);
      router.refresh();
    });

  const submitCustom = () => {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > CHALLENGE_MAX_DAYS) {
      toast.error(`Số ngày từ 1 đến ${CHALLENGE_MAX_DAYS}.`);
      return;
    }
    if (kind === "categories" && cats.length === 0) {
      toast.error("Chọn ít nhất một danh mục.");
      return;
    }
    create({ kind, categoryIds: kind === "categories" ? cats : [], days: n });
  };

  const run = (fn: () => Promise<Result<unknown>>, message: string) =>
    startTransition(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success(message);
        router.refresh();
      }
    });

  const live = vm.items.filter(
    (c) => c.progress.state === "active" || c.progress.state === "upcoming",
  );
  const done = vm.items.filter((c) => !live.includes(c));

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Trophy aria-hidden="true" className="size-6 text-primary" />
            Thử thách không chi tiêu
          </h1>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            Chọn một thử thách; app tự đếm ngày theo giao dịch bạn ghi. Tiền tiết kiệm ước tính =
            mức chi trung bình mỗi ngày của 30 ngày trước × số ngày giữ được.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {templates.map((t) => (
            <Button
              key={t.label}
              type="button"
              variant="outline"
              className="bg-card"
              onClick={() => create(t.input)}
              disabled={pending}
            >
              {pending ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Flame aria-hidden="true" className="size-4" />
              )}
              {t.label}
            </Button>
          ))}
          <Button type="button" onClick={() => setCustom((v) => !v)} aria-expanded={custom}>
            <Plus aria-hidden="true" className="size-4" />
            Tự tạo
          </Button>
        </div>

        {custom ? (
          <div
            className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
            data-testid="challenge-form"
          >
            <div role="group" aria-label="Loại thử thách" className="flex flex-wrap gap-2">
              {(
                [
                  ["categories", "Không chi một số danh mục"],
                  ["no_spend", "Không chi gì"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                  className={cn(
                    "min-h-11 rounded-lg border px-3 text-sm font-medium",
                    kind === k
                      ? "border-primary bg-accent text-accent-foreground"
                      : "border-input hover:bg-muted",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {kind === "categories" ? (
              <div role="group" aria-label="Danh mục không chi" className="flex flex-wrap gap-2">
                {vm.categories.map((c) => {
                  const on = cats.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setCats(on ? cats.filter((x) => x !== c.id) : [...cats, c.id])}
                      className={cn(
                        "min-h-10 rounded-full border px-3 text-sm",
                        on
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input hover:bg-muted",
                      )}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Hóa đơn cố định (tiền nhà, điện nước tự trừ) không tính là phá thử thách.
              </p>
            )}
            <div className="flex items-end gap-2">
              <label className="flex flex-col gap-1 text-sm font-medium">
                Số ngày
                <Input
                  inputMode="numeric"
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                  className="w-24"
                />
              </label>
              <Button type="button" onClick={submitCustom} disabled={pending}>
                Bắt đầu từ hôm nay
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {vm.items.length === 0 ? (
        <Notice title="Chưa có thử thách nào">Chọn một mẫu ở trên để bắt đầu.</Notice>
      ) : null}

      {live.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {live.map((c) => (
            <ChallengeCard
              key={c.id}
              c={c}
              vm={vm}
              pending={pending}
              onEnd={() => run(() => actions.endChallenge({ id: c.id }), "Đã dừng thử thách.")}
              onDelete={() => setDeleting(c)}
            />
          ))}
        </div>
      ) : null}

      {done.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Đã xong</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {done.map((c) => (
              <ChallengeCard
                key={c.id}
                c={c}
                vm={vm}
                pending={pending}
                onEnd={() => undefined}
                onDelete={() => setDeleting(c)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Xóa thử thách?"
        confirmLabel="Xóa"
        destructive
        onConfirm={() => {
          const c = deleting;
          setDeleting(null);
          if (c) run(() => actions.deleteChallenge({ id: c.id }), "Đã xóa thử thách.");
        }}
      >
        {deleting ? <p>“{deleting.name}” sẽ bị xóa khỏi danh sách.</p> : null}
      </ConfirmDialog>
    </div>
  );
}
