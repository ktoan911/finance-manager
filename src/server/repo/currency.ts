/**
 * D18: đổi đơn vị tiền của cả ứng dụng (JPY ↔ VND).
 *
 * - `relabel`: chỉ đổi `settings.currency`, mọi con số giữ nguyên.
 * - `convert`: quy đổi **mọi** số tiền theo tỷ giá phân số nguyên `rateNum/rateDen`, làm tròn
 *   half-even. Bất biến được giữ bằng cách dồn phần dư làm tròn vào phần tử cuối của nhóm:
 *   Σ dòng tách = số tiền giao dịch; Σ hạn mức cơ bản của một kỳ = quy đổi tổng cũ; chia tiền:
 *   phần của tôi + phần mọi người = tổng (= dòng tách đã quy đổi). Snapshot kỳ đã chốt: quy đổi
 *   từng cột thành phần rồi tính lại `adjustedLimit`/`remaining`; kỳ đã chốt nhận cờ xem lại.
 * - Một transaction; idempotent theo `currency_changes.idempotency_key` (UNIQUE).
 * - Sổ cái chỉ-thêm (`budget_movements`, `period_snapshots`) chỉ cho UPDATE khi
 *   `ledger_reset_guard` có dòng (migration 0010): mở và đóng ngay trong transaction này.
 *
 * Gọi trong `withWriteTransaction`.
 */
import { createHash } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import type { CurrencyChangeMode } from "@/contracts/enums";
import type { CurrencyChangeExampleVM } from "@/contracts/view-models/settings";
import * as s from "@/db/schema";
import { formatRangeVi, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import {
  convertGroupHalfEven,
  convertHalfEven,
  GroupConversionError,
  YenRangeError,
  type Currency,
} from "@/domain/money";
import type { Executor } from "./executor";
import { DEFAULT_SETTINGS, getSettings, readSettings } from "./settings";

type Cell = string | number | null;
type Row = Record<string, Cell>;

export interface CurrencyChangeRequest {
  idempotencyKey: string;
  to: Currency;
  mode: CurrencyChangeMode;
  rateNum?: number;
  rateDen?: number;
  previewFingerprint?: string;
}

export interface CurrencyChangeOutcome {
  changeId: string | null;
  from: Currency;
  to: Currency;
  mode: CurrencyChangeMode;
  rateNum: number | null;
  rateDen: number | null;
  /** Số bản ghi có số tiền bị đổi, theo bảng (relabel: chỉ `settings`). */
  affected: Record<string, number>;
  /** Tổng số bản ghi bị đổi. */
  affectedTotal: number;
  examples: CurrencyChangeExampleVM[];
  displayAffected: Record<string, number>;
  isEmpty: boolean;
  previewFingerprint: string | null;
  /** Kỳ đã chốt nhận cờ xem lại. */
  flaggedPeriodStarts: LocalDate[];
  replayed: boolean;
}

// ---------------------------------------------------------------------------
// SQL thô (tên bảng/cột là hằng trong file này, không đến từ người dùng)
// ---------------------------------------------------------------------------

const ident = (name: string) => sql.identifier(name);

async function selectRows(ex: Executor, table: string, cols: readonly string[]): Promise<Row[]> {
  const list = sql.join(
    ["id", ...cols].map((c) => ident(c)),
    sql`, `,
  );
  return ex.all<Row>(sql`SELECT ${list} FROM ${ident(table)} ORDER BY ${ident("id")}`);
}

async function updateRow(ex: Executor, table: string, id: Cell, values: Row): Promise<void> {
  const sets = sql.join(
    Object.entries(values).map(([c, v]) => sql`${ident(c)} = ${v}`),
    sql`, `,
  );
  await ex.run(sql`UPDATE ${ident(table)} SET ${sets} WHERE ${ident("id")} = ${id}`);
}

// ---------------------------------------------------------------------------
// Quy đổi
// ---------------------------------------------------------------------------

/**
 * Cột tiền đổi độc lập; `positive` = CHECK > 0 (không được về 0 sau quy đổi).
 * Loại trừ có chủ đích (D18): `savings_scenarios` (target_amount, best_final_total, input/result JSON)
 * là ảnh chụp kèm cột `currency` lúc lưu nên KHÔNG quy đổi; UI hiển thị theo đơn vị đã lưu và cho
 * tính lại thành kịch bản mới. `savings_rate_tables/rows` và `savings_reminders` không có cột tiền.
 */
const SIMPLE: readonly { table: string; cols: readonly string[]; positive?: readonly string[] }[] =
  [
    { table: "settings", cols: ["reserve_amount"] },
    { table: "accounts", cols: ["opening_balance"] },
    { table: "goals", cols: ["target_amount"], positive: ["target_amount"] },
    { table: "categories", cols: ["default_limit"] },
    { table: "planned_items", cols: ["amount"], positive: ["amount"] },
    { table: "budget_movements", cols: ["amount"], positive: ["amount"] },
    { table: "recurring_rules", cols: ["amount"], positive: ["amount"] },
    { table: "recurrence_exceptions", cols: ["override_amount"], positive: ["override_amount"] },
    { table: "card_statements", cols: ["closed_obligation"] },
    { table: "card_payment_allocations", cols: ["amount"], positive: ["amount"] },
    { table: "goal_spendings", cols: ["amount"], positive: ["amount"] },
    {
      table: "budget_template_applications",
      cols: ["income_basis_amount", "unassigned_before", "unassigned_after"],
    },
    { table: "budget_template_application_items", cols: ["before_amount", "after_amount"] },
    { table: "period_reflections", cols: ["savings_target"] },
    { table: "import_rows", cols: ["signed_amount", "balance"] },
    { table: "alert_events", cols: ["spent_at_trigger", "limit_at_trigger"] },
    { table: "reimbursement_links", cols: ["amount"], positive: ["amount"] },
    { table: "refund_links", cols: ["amount"], positive: ["amount"] },
    // D25b: khoản đặc biệt và số tư vấn muốn nạp quỹ. Nhật ký `advisor_actions` không quy đổi
    // (lịch sử; hoàn tác bị chặn theo `money_epoch`).
    { table: "advisor_special_items", cols: ["max_amount"], positive: ["max_amount"] },
    { table: "advisor_goal_targets", cols: ["target_amount"] },
    { table: "loans", cols: ["installment_amount"], positive: ["installment_amount"] },
    // D33: sổ gửi và điều chỉnh Tổng tiết kiệm.
    { table: "savings_books", cols: ["principal", "payout"], positive: ["principal"] },
    { table: "savings_adjustments", cols: ["amount"] },
  ];

const SNAPSHOT_PARTS = [
  "base",
  "adjustments",
  "transfer_in",
  "transfer_out",
  "advance_in",
  "advance_out",
  "rollover_in",
  "rollover_out",
  "spent",
] as const;

/** Khóa nhóm, thứ tự làm tròn và dữ liệu chọn ví dụ đi cùng các cột tiền. */
const SNAPSHOT_CONTEXT: Record<string, readonly string[]> = {
  accounts: ["name", "sort_order"],
  goals: ["name", "archived_at"],
  categories: ["name"],
  transactions: ["deleted_at", "date", "merchant"],
  transaction_splits: ["transaction_id", "sort_order"],
  budget_allocations: ["period_id", "category_id"],
  budget_movements: ["kind", "to_goal_id", "from_goal_id", "reverses_movement_id"],
  goal_spendings: ["goal_id", "transaction_id"],
  alert_thresholds: ["threshold_type"],
  cost_shares: ["split_id"],
  cost_share_participants: ["cost_share_id", "sort_order"],
};

const MONEY_SOURCES = [
  ...SIMPLE,
  { table: "transactions", cols: ["amount"] },
  { table: "transaction_splits", cols: ["amount"] },
  { table: "budget_allocations", cols: ["amount"] },
  { table: "period_snapshots", cols: [...SNAPSHOT_PARTS, "adjusted_limit", "remaining"] },
  { table: "alert_thresholds", cols: ["value"] },
  { table: "cost_shares", cols: ["total_amount", "my_share"] },
  { table: "cost_share_participants", cols: ["amount"] },
  { table: "reconciliations", cols: ["statement_balance", "book_balance", "difference"] },
  { table: "budget_method_configs", cols: ["params"] },
] as const;

function configAmounts(raw: Cell): number[] {
  const amounts: number[] = [];
  try {
    convertParams(JSON.parse(String(raw)), (amount) => {
      amounts.push(amount);
      return amount;
    });
  } catch {
    // Cấu hình JSON cũ không đọc được cũng bị bỏ qua khi quy đổi.
  }
  return amounts;
}

async function currencySnapshot(ex: Executor, selection: object) {
  const hash = createHash("sha256").update(JSON.stringify(selection));
  const displayAffected: Record<string, number> = {};
  let hasSavedMoney = false;
  for (const { table, cols } of MONEY_SOURCES) {
    const rows = await selectRows(ex, table, [...cols, ...(SNAPSHOT_CONTEXT[table] ?? [])]);
    let total = 0n;
    let count = 0;
    for (const row of rows) {
      if (table === "alert_thresholds" && row.threshold_type !== "amount") continue;
      const amounts =
        table === "budget_method_configs"
          ? configAmounts(row.params!)
          : cols.map((col) => row[col]).filter((v): v is number => typeof v === "number");
      if (amounts.some((amount) => amount !== 0)) {
        hasSavedMoney = true;
        if (row.deleted_at == null) count++;
      }
      for (const amount of amounts) if (Number.isSafeInteger(amount)) total += BigInt(amount);
    }
    if (count) displayAffected[table] = count;
    // Giữ cả từng dòng: thay đổi cân nhau cũng có thể làm khác kết quả làm tròn.
    hash.update(JSON.stringify([table, rows.length, String(total), rows]));
  }
  const closed = await ex
    .select({
      id: s.budgetPeriods.id,
      start: s.budgetPeriods.start,
      endExclusive: s.budgetPeriods.endExclusive,
    })
    .from(s.budgetPeriods)
    .where(eq(s.budgetPeriods.status, "closed"))
    .orderBy(desc(s.budgetPeriods.start));
  const [saved] = await ex.all<{ count: number }>(
    sql`SELECT count(*) AS count FROM savings_scenarios`,
  );
  const isEmpty = !hasSavedMoney && !saved?.count && closed.length === 0;
  hash.update(JSON.stringify([closed, saved?.count ?? 0]));
  return { displayAffected, isEmpty, closed, fingerprint: hash.digest("hex") };
}

class Converter {
  readonly affected: Record<string, number> = {};
  /** Số tiền dương bị làm tròn về 0 (vi phạm CHECK > 0). */
  readonly zeroed: Record<string, number> = {};

  constructor(
    private readonly ex: Executor,
    private readonly num: number,
    private readonly den: number,
    private readonly write: boolean,
  ) {}

  conv(v: Cell): Cell {
    return typeof v === "number" ? convertHalfEven(v, this.num, this.den) : v;
  }

  group(parts: readonly number[], target?: number): number[] {
    return convertGroupHalfEven(parts, this.num, this.den, target);
  }

  checkPositive(table: string, before: Cell, after: Cell) {
    if (typeof before === "number" && before > 0 && typeof after === "number" && after <= 0) {
      this.zeroed[table] = (this.zeroed[table] ?? 0) + 1;
    }
  }

  /** Bản ghi đã đổi (để đếm mỗi bản ghi một lần dù được chỉnh nhiều lượt). */
  private readonly changed = new Set<string>();
  /** Giá trị mới theo bảng → id (cho các bước cân sau, ví dụ số giữ của quỹ). */
  readonly final = new Map<string, Map<Cell, Row>>();

  async put(table: string, row: Row, values: Row) {
    let byId = this.final.get(table);
    if (!byId) this.final.set(table, (byId = new Map()));
    byId.set(row.id!, { ...row, ...values });
    const changed = Object.entries(values).some(([c, v]) => row[c] !== v);
    const k = `${table}|${String(row.id)}`;
    if (changed && !this.changed.has(k)) {
      this.changed.add(k);
      this.affected[table] = (this.affected[table] ?? 0) + 1;
    }
    if (changed && this.write) await updateRow(this.ex, table, row.id!, values);
  }

  /** Giá trị mới của một cột (hoặc giá trị cũ nếu chưa đổi). */
  valueOf(table: string, row: Row, col: string): number {
    const v = this.final.get(table)?.get(row.id!)?.[col] ?? row[col];
    return v as number;
  }
}

async function convertAll(c: Converter, ex: Executor) {
  const goalRows = await loadGoalRows(ex);
  for (const spec of SIMPLE) {
    for (const row of await selectRows(ex, spec.table, spec.cols)) {
      const values: Row = {};
      for (const col of spec.cols) {
        values[col] = c.conv(row[col] ?? null);
        if (spec.positive?.includes(col))
          c.checkPositive(spec.table, row[col] ?? null, values[col]!);
      }
      await c.put(spec.table, row, values);
    }
  }

  // Giao dịch + dòng tách: Σ dòng tách mới = số tiền giao dịch mới.
  const splits = await selectRows(ex, "transaction_splits", [
    "transaction_id",
    "amount",
    "sort_order",
  ]);
  const splitsByTx = new Map<Cell, Row[]>();
  for (const sp of splits) {
    const list = splitsByTx.get(sp.transaction_id!) ?? [];
    list.push(sp);
    splitsByTx.set(sp.transaction_id!, list);
  }
  const newSplitAmount = new Map<Cell, number>();
  for (const tx of await selectRows(ex, "transactions", ["amount"])) {
    const newAmount = c.conv(tx.amount!) as number;
    c.checkPositive("transactions", tx.amount!, newAmount);
    await c.put("transactions", tx, { amount: newAmount });
    const list = (splitsByTx.get(tx.id!) ?? []).sort(
      (a, b) =>
        (a.sort_order as number) - (b.sort_order as number) ||
        String(a.id).localeCompare(String(b.id)),
    );
    if (list.length === 0) continue;
    const old = list.map((sp) => sp.amount as number);
    const sumOld = old.reduce((a, b) => a + b, 0);
    const next = sumOld === tx.amount ? c.group(old, newAmount) : c.group(old);
    for (const [i, sp] of list.entries()) {
      newSplitAmount.set(sp.id!, next[i]!);
      c.checkPositive("transaction_splits", sp.amount!, next[i]!);
      await c.put("transaction_splits", sp, { amount: next[i]! });
    }
  }

  // Hạn mức cơ bản: tổng theo kỳ = quy đổi tổng cũ.
  const allocs = await selectRows(ex, "budget_allocations", ["period_id", "amount"]);
  const byPeriod = new Map<Cell, Row[]>();
  for (const a of allocs) {
    const list = byPeriod.get(a.period_id!) ?? [];
    list.push(a);
    byPeriod.set(a.period_id!, list);
  }
  for (const list of byPeriod.values()) {
    const next = c.group(list.map((a) => a.amount as number));
    for (const [i, a] of list.entries()) await c.put("budget_allocations", a, { amount: next[i]! });
  }

  // Snapshot kỳ đã chốt: quy đổi cột thành phần, tính lại cột suy ra.
  for (const snap of await selectRows(ex, "period_snapshots", [
    ...SNAPSHOT_PARTS,
    "adjusted_limit",
    "remaining",
  ])) {
    const v: Record<string, number> = {};
    for (const col of SNAPSHOT_PARTS) v[col] = c.conv(snap[col]!) as number;
    const adjusted =
      v.base! +
      v.adjustments! +
      v.transfer_in! -
      v.transfer_out! +
      v.advance_in! -
      v.advance_out! +
      v.rollover_in! -
      v.rollover_out!;
    await c.put("period_snapshots", snap, {
      ...v,
      adjusted_limit: adjusted,
      remaining: adjusted - v.spent!,
    });
  }

  // Ngưỡng cảnh báo: chỉ loại số tiền.
  for (const row of await selectRows(ex, "alert_thresholds", ["threshold_type", "value"])) {
    if (row.threshold_type !== "amount") continue;
    const value = c.conv(row.value!);
    c.checkPositive("alert_thresholds", row.value!, value);
    await c.put("alert_thresholds", row, { value });
  }

  // Chia tiền: phần của tôi + phần mọi người = tổng = dòng tách đã quy đổi.
  const participants = await selectRows(ex, "cost_share_participants", [
    "cost_share_id",
    "amount",
    "sort_order",
  ]);
  const partsByShare = new Map<Cell, Row[]>();
  for (const p of participants) {
    const list = partsByShare.get(p.cost_share_id!) ?? [];
    list.push(p);
    partsByShare.set(p.cost_share_id!, list);
  }
  const splitOld = new Map(splits.map((sp) => [sp.id!, sp.amount as number]));
  for (const cs of await selectRows(ex, "cost_shares", ["split_id", "total_amount", "my_share"])) {
    const total = cs.total_amount as number;
    const target =
      splitOld.get(cs.split_id!) === total && newSplitAmount.has(cs.split_id!)
        ? newSplitAmount.get(cs.split_id!)!
        : (c.conv(total) as number);
    const list = (partsByShare.get(cs.id!) ?? []).sort(
      (a, b) =>
        (a.sort_order as number) - (b.sort_order as number) ||
        String(a.id).localeCompare(String(b.id)),
    );
    const old = [cs.my_share as number, ...list.map((p) => p.amount as number)];
    const consistent = old.reduce((a, b) => a + b, 0) === total;
    const next = consistent ? c.group(old, target) : old.map((x) => c.conv(x) as number);
    c.checkPositive("cost_shares", total, target);
    await c.put("cost_shares", cs, { total_amount: target, my_share: next[0]! });
    for (const [i, p] of list.entries()) {
      c.checkPositive("cost_share_participants", p.amount!, next[i + 1]!);
      await c.put("cost_share_participants", p, { amount: next[i + 1]! });
    }
  }

  // Đối soát: chênh = sổ − sao kê.
  for (const r of await selectRows(ex, "reconciliations", [
    "statement_balance",
    "book_balance",
    "difference",
  ])) {
    const statement = c.conv(r.statement_balance!) as number;
    const book = c.conv(r.book_balance!) as number;
    await c.put("reconciliations", r, {
      statement_balance: statement,
      book_balance: book,
      difference: book - statement,
    });
  }

  await balanceGoals(c, goalRows);

  // Cấu hình phương pháp ngân sách (JSON): hạn mức phong bì, mức trích quỹ.
  for (const row of await selectRows(ex, "budget_method_configs", ["params"])) {
    let params: unknown;
    try {
      params = JSON.parse(String(row.params));
    } catch {
      continue;
    }
    const next = convertParams(params, (v) => c.conv(v) as number);
    const json = JSON.stringify(next);
    await c.put("budget_method_configs", row, { params: json });
  }
}

/**
 * R6-2: số giữ của từng quỹ sau quy đổi phải = quy đổi của số giữ cũ (≥ 0 nếu trước đó ≥ 0).
 * Các khoản vào (goal_hold, rollover → quỹ) và ra (goal_release, chi bằng quỹ) được quy đổi độc
 * lập nên có thể lệch vài đơn vị; dồn phần lệch, từng đơn vị, vào khoản lớn nhất còn chỉnh được
 * (không đụng movement đã bị đảo hoặc bản ghi đảo, không làm khoản nào về 0, khoản chi không vượt
 * số tiền giao dịch). Không cân được → `GroupConversionError`.
 */
interface GoalRows {
  movements: Row[];
  spendings: Row[];
}

/** Chụp số gốc của các khoản vào/ra quỹ TRƯỚC khi ghi (lượt ghi cập nhật DB ngay). */
async function loadGoalRows(ex: Executor): Promise<GoalRows> {
  const movements = await ex.all<Row>(sql`
    SELECT id, kind, amount, to_goal_id, from_goal_id, reverses_movement_id FROM budget_movements
    WHERE to_goal_id IS NOT NULL OR from_goal_id IS NOT NULL ORDER BY id`);
  const spendings = await ex.all<Row>(sql`
    SELECT gs.id AS id, gs.goal_id AS goal_id, gs.amount AS amount, gs.transaction_id AS tx_id,
      t.amount AS tx_amount FROM goal_spendings gs
    JOIN transactions t ON t.id = gs.transaction_id
    WHERE t.deleted_at IS NULL ORDER BY gs.id`);
  return { movements, spendings };
}

async function balanceGoals(c: Converter, { movements, spendings }: GoalRows) {
  if (movements.length === 0 && spendings.length === 0) return;
  const kindById = new Map(movements.map((m) => [m.id, m.kind as string]));
  const reversed = new Set<Cell>(
    movements.map((m) => m.reverses_movement_id ?? null).filter((x) => x !== null),
  );

  interface Item {
    table: "budget_movements" | "goal_spendings";
    row: Row;
    goalId: string;
    /** +1 vào quỹ, −1 ra quỹ. */
    dir: 1 | -1;
    oldAmount: number;
    newAmount: number;
    /** Giới hạn trên (chi bằng quỹ ≤ số tiền giao dịch mới). */
    max: number;
    adjustable: boolean;
  }
  const items: Item[] = [];
  for (const m of movements) {
    const base = m.kind === "reversal" ? kindById.get(m.reverses_movement_id) : (m.kind as string);
    const sign = m.kind === "reversal" ? -1 : 1;
    let goalId: Cell = null;
    let dir: 1 | -1 = 1;
    if ((base === "goal_hold" || base === "rollover") && m.to_goal_id) {
      goalId = m.to_goal_id;
      dir = sign === 1 ? 1 : -1;
    } else if (base === "goal_release" && m.from_goal_id) {
      goalId = m.from_goal_id;
      dir = sign === 1 ? -1 : 1;
    } else continue;
    items.push({
      table: "budget_movements",
      row: m,
      goalId: String(goalId),
      dir,
      oldAmount: m.amount as number,
      newAmount: c.valueOf("budget_movements", m, "amount"),
      max: Number.MAX_SAFE_INTEGER,
      adjustable: m.kind !== "reversal" && !reversed.has(m.id ?? null),
    });
  }
  for (const sp of spendings) {
    const txNew =
      c.valueOf("transactions", { id: sp.tx_id ?? null }, "amount") ?? (sp.tx_amount as number);
    const spNew = c.valueOf("goal_spendings", sp, "amount");
    items.push({
      table: "goal_spendings",
      row: sp,
      goalId: String(sp.goal_id),
      dir: -1,
      oldAmount: Math.min(sp.amount as number, sp.tx_amount as number),
      newAmount: Math.min(spNew, txNew),
      max: txNew,
      adjustable: spNew <= txNew,
    });
  }

  const byGoal = new Map<string, Item[]>();
  for (const it of items) {
    const list = byGoal.get(it.goalId) ?? [];
    list.push(it);
    byGoal.set(it.goalId, list);
  }
  for (const [goalId, list] of byGoal) {
    const oldHeld = list.reduce((a, it) => a + it.dir * it.oldAmount, 0);
    const target = c.conv(oldHeld) as number;
    let diff = target - list.reduce((a, it) => a + it.dir * it.newAmount, 0);
    const bySize = (xs: Item[]) => [...xs].sort((a, b) => b.newAmount - a.newAmount);
    while (diff !== 0) {
      const up = diff > 0; // cần tăng số giữ
      // Ưu tiên: tăng giữ = giảm khoản ra (> 1) hoặc tăng khoản vào; giảm giữ = ngược lại.
      const candidates = [
        ...bySize(
          list.filter((it) => it.adjustable && it.dir === (up ? -1 : 1) && it.newAmount > 1),
        ).map((it) => ({ it, delta: -1 })),
        ...bySize(
          list.filter((it) => it.adjustable && it.dir === (up ? 1 : -1) && it.newAmount < it.max),
        ).map((it) => ({ it, delta: 1 })),
      ];
      const pick = candidates[0];
      if (!pick)
        throw new GroupConversionError(`Không giữ được số giữ của quỹ ${goalId} sau quy đổi`);
      pick.it.newAmount += pick.delta;
      diff += up ? -1 : 1;
      await c.put(pick.it.table, pick.it.row, { amount: pick.it.newAmount });
    }
  }
}

/** Đổi các số tiền trong `params` của phương pháp ngân sách (envelopes[].limit, funds[].amount). */
function convertParams(params: unknown, conv: (v: number) => number): unknown {
  if (!params || typeof params !== "object") return params;
  const p = { ...(params as Record<string, unknown>) };
  if (Array.isArray(p.envelopes)) {
    p.envelopes = p.envelopes.map((e: Record<string, unknown>) =>
      typeof e?.limit === "number" ? { ...e, limit: conv(e.limit) } : e,
    );
  }
  if (Array.isArray(p.funds)) {
    p.funds = p.funds.map((f: Record<string, unknown>) =>
      typeof f?.amount === "number" ? { ...f, amount: conv(f.amount) } : f,
    );
  }
  return p;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

const sumValues = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

/** Một khoản thực cho mỗi nhóm tiêu biểu, theo cùng kết quả làm tròn với lượt ghi. */
async function previewExamples(
  ex: Executor,
  converter?: Converter,
): Promise<CurrencyChangeExampleVM[]> {
  const sources = [
    {
      table: "transactions",
      column: "amount",
      query: sql`SELECT id, amount AS before, COALESCE(NULLIF(merchant, ''), 'Giao dịch ' || date) AS label
        FROM transactions WHERE deleted_at IS NULL AND amount <> 0 ORDER BY date DESC, id LIMIT 1`,
    },
    {
      table: "accounts",
      column: "opening_balance",
      query: sql`SELECT id, opening_balance AS before, 'Số dư đầu · ' || name AS label
        FROM accounts WHERE opening_balance <> 0 ORDER BY sort_order, id LIMIT 1`,
    },
    {
      table: "budget_allocations",
      column: "amount",
      query: sql`SELECT a.id, a.amount AS before, 'Hạn mức · ' || COALESCE(c.name, 'Chưa phân bổ') AS label
        FROM budget_allocations a JOIN budget_periods p ON p.id = a.period_id
        LEFT JOIN categories c ON c.id = a.category_id WHERE a.amount <> 0
        ORDER BY p.start DESC, a.id LIMIT 1`,
    },
    {
      table: "goals",
      column: "target_amount",
      query: sql`SELECT id, target_amount AS before, 'Mục tiêu · ' || name AS label
        FROM goals WHERE target_amount > 0 AND archived_at IS NULL ORDER BY id LIMIT 1`,
    },
    {
      table: "settings",
      column: "reserve_amount",
      query: sql`SELECT id, reserve_amount AS before, 'Tiền dự phòng' AS label
        FROM settings WHERE id = 1 AND reserve_amount > 0`,
    },
  ];
  const selected = await Promise.all(
    sources.map(async ({ table, column, query }) => {
      const [row] = await ex.all<{ id: string | number; before: number; label: string }>(query);
      if (!row) return [];
      const after =
        converter?.valueOf(table, { id: row.id, [column]: row.before }, column) ?? row.before;
      return [{ table, recordId: row.id, label: row.label, before: row.before, after }];
    }),
  );
  return selected.flat();
}

function outcomeFromRow(
  row: s.CurrencyChangeRow,
  flagged: LocalDate[],
  replayed: boolean,
): CurrencyChangeOutcome {
  let affected: Record<string, number> = {};
  try {
    affected = JSON.parse(row.affected) as Record<string, number>;
  } catch {
    affected = {};
  }
  return {
    changeId: row.id,
    from: row.fromCurrency,
    to: row.toCurrency,
    mode: row.mode,
    rateNum: row.rateNum,
    rateDen: row.rateDen,
    affected,
    affectedTotal: sumValues(affected),
    examples: [],
    displayAffected: {},
    isEmpty: false,
    previewFingerprint: null,
    flaggedPeriodStarts: flagged,
    replayed,
  };
}

/**
 * Đổi đơn vị tiền. `dryRun` tính đúng số bản ghi bị ảnh hưởng nhưng không ghi gì (người gọi vẫn
 * nên chạy trong transaction rồi rollback để nhất quán). Gửi lại cùng khóa → bản gốc
 * (`replayed`); cùng khóa khác nội dung → CONFLICT. Số tiền dương bị làm tròn về 0 → VALIDATION.
 */
export async function changeCurrency(
  ex: Executor,
  req: CurrencyChangeRequest,
  options: { dryRun?: boolean } = {},
): Promise<CurrencyChangeOutcome> {
  const existing = await ex
    .select()
    .from(s.currencyChanges)
    .where(eq(s.currencyChanges.idempotencyKey, req.idempotencyKey))
    .get();
  if (existing) {
    const same =
      existing.toCurrency === req.to &&
      existing.mode === req.mode &&
      existing.rateNum === (req.mode === "convert" ? (req.rateNum ?? null) : null) &&
      existing.rateDen === (req.mode === "convert" ? (req.rateDen ?? null) : null);
    if (!same) throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
    return outcomeFromRow(existing, [], true);
  }

  const write = !options.dryRun;
  if (write && !req.previewFingerprint)
    throw new DomainError("VALIDATION", "Xem trước thay đổi trước khi xác nhận.");
  const { currency: from, moneyEpoch } = (await readSettings(ex)) ?? DEFAULT_SETTINGS;
  const rateNum = req.mode === "convert" ? (req.rateNum ?? null) : null;
  const rateDen = req.mode === "convert" ? (req.rateDen ?? null) : null;
  const { displayAffected, isEmpty, closed, fingerprint } = await currencySnapshot(ex, {
    from,
    moneyEpoch,
    to: req.to,
    mode: req.mode,
    rateNum,
    rateDen,
  });
  const flagged = closed.map((p) => p.start as LocalDate);
  if (write && req.previewFingerprint && req.previewFingerprint !== fingerprint) {
    throw new DomainError(
      "CONFLICT",
      "Dữ liệu vừa thay đổi. Xem trước lại trước khi xác nhận.",
      undefined,
      {
        currentRecordCount: sumValues(displayAffected),
        currentFlaggedPeriods: flagged.length,
        currentCurrency: from,
      },
    );
  }
  if (from === req.to)
    throw new DomainError("VALIDATION", "Ứng dụng đang dùng đơn vị này", {
      to: ["Chọn đơn vị khác đơn vị hiện tại"],
    });

  let affected: Record<string, number> = { settings: 1 };
  let check: Converter | undefined;
  if (req.mode === "convert") {
    if (!rateNum || !rateDen)
      throw new DomainError("VALIDATION", "Nhập tỷ giá quy đổi", { rateNum: ["Nhập tỷ giá"] });
    check = new Converter(ex, rateNum, rateDen, false);
    try {
      await convertAll(check, ex);
    } catch (error) {
      if (error instanceof YenRangeError)
        throw new DomainError("VALIDATION", "Tỷ giá làm số tiền vượt giới hạn cho phép", {
          rateNum: ["Tỷ giá quá lớn"],
        });
      if (error instanceof GroupConversionError)
        throw new DomainError(
          "VALIDATION",
          `Không quy đổi được mà vẫn giữ đúng tổng và không có số âm: ${error.message}. Thử tỷ giá khác hoặc chọn chỉ đổi ký hiệu.`,
          { rateNum: ["Không quy đổi được theo tỷ giá này"] },
        );
      throw error;
    }
    const zeroedTotal = sumValues(check.zeroed);
    if (zeroedTotal > 0)
      throw new DomainError(
        "VALIDATION",
        `Có ${zeroedTotal} số tiền sẽ thành 0 sau khi quy đổi. Kiểm tra lại tỷ giá hoặc chọn chỉ đổi ký hiệu.`,
        { rateNum: ["Tỷ giá làm một số khoản thành 0"] },
      );
    affected = { ...check.affected, settings: 1 };
  }

  if (!write) {
    return {
      changeId: null,
      from,
      to: req.to,
      mode: req.mode,
      rateNum,
      rateDen,
      affected,
      affectedTotal: sumValues(affected),
      displayAffected,
      isEmpty,
      previewFingerprint: fingerprint,
      examples: await previewExamples(ex, check),
      flaggedPeriodStarts: flagged,
      replayed: false,
    };
  }
  if (rateNum && rateDen) {
    await ex.run(sql`INSERT OR IGNORE INTO ledger_reset_guard (id) VALUES (1)`);
    await convertAll(new Converter(ex, rateNum, rateDen, true), ex);
    await ex.run(sql`DELETE FROM ledger_reset_guard`);
  }
  await flagClosedPeriods(ex, closed, from, req.to, req.mode);

  await getSettings(ex);
  await ex
    .update(s.settings)
    .set({ currency: req.to, moneyEpoch: moneyEpoch + 1 })
    .where(eq(s.settings.id, 1));
  const [row] = await ex
    .insert(s.currencyChanges)
    .values({
      idempotencyKey: req.idempotencyKey,
      mode: req.mode,
      fromCurrency: from,
      toCurrency: req.to,
      rateNum: req.mode === "convert" ? req.rateNum! : null,
      rateDen: req.mode === "convert" ? req.rateDen! : null,
      affected: JSON.stringify(affected),
    })
    .returning();
  return outcomeFromRow(row!, flagged, false);
}

async function flagClosedPeriods(
  ex: Executor,
  closed: readonly { id: string; start: string; endExclusive: string }[],
  from: Currency,
  to: Currency,
  mode: CurrencyChangeMode,
) {
  for (const p of closed) {
    const range = formatRangeVi({
      start: p.start as LocalDate,
      endExclusive: p.endExclusive as LocalDate,
    });
    const explanation =
      mode === "convert"
        ? "Số liệu đã được quy đổi, có thể lệch do làm tròn."
        : "Các con số giữ nguyên và hiển thị theo đơn vị mới.";
    await ex.insert(s.periodReviewFlags).values({
      periodId: p.id,
      reason: "allocation_changed",
      message: `Đơn vị tiền của kỳ đã chốt ${range} đổi từ ${from} sang ${to}. ${explanation}`,
    });
  }
}

/** Lịch sử đổi đơn vị (mới nhất trước). */
export async function listCurrencyChanges(ex: Executor): Promise<s.CurrencyChangeRow[]> {
  return ex
    .select()
    .from(s.currencyChanges)
    .orderBy(desc(s.currencyChanges.createdAt), desc(s.currencyChanges.id));
}
