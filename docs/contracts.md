# Hợp đồng dữ liệu (Đợt 1)

Tài liệu ngắn cho ba phần làm song song: **backend**, **auth**, **frontend**. Ràng buộc gốc nằm ở
`docs/decisions.md` (D1–D12, D4a/D6a/D7a). Muốn đổi hợp đồng thì hỏi điều phối trước.

## 1. Ai sở hữu gì (D2)

| Đường dẫn                                                                        | Chủ                | Ghi chú                                                         |
| -------------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------- |
| `src/contracts/**`                                                               | chung              | Đổi = đổi hợp đồng: báo điều phối, cập nhật stub + test         |
| `src/domain/money.ts`, `src/domain/dates/**`                                     | nền móng → backend | Logic thuần, không IO (ESLint chặn import db/server/next/react) |
| `src/domain/budget/**`, `src/domain/cashflow/**`                                 | backend            | `computeBudgetPeriod`, dòng tiền (D6/D7)                        |
| `src/db/schema.ts`, `drizzle/**`, `scripts/**`                                   | backend            | `src/db/auth-schema.ts` thuộc auth                              |
| `src/server/repo/**`                                                             | backend            | Truy cập DB                                                     |
| `src/server/queries/**`, `src/server/actions/**`                                 | backend (thân)     | **Chữ ký cố định**; frontend chỉ gọi                            |
| `src/server/auth/**`, `src/app/(auth)/**`, `src/app/api/auth/**`, `src/proxy.ts` | auth               | `requireOwner*`                                                 |
| `src/app/**` (còn lại), `src/components/**`                                      | frontend           | ESLint chặn import `@/db*`, `@/server/repo*`                    |
| `src/fixtures/**`                                                                | chung              | Dữ liệu hư cấu (D11)                                            |

Frontend **không** import `src/db/**` hay `src/server/repo/**`; chỉ dùng `src/server/queries/*`,
`src/server/actions/*` và type/schema trong `src/contracts/*` (`import … from "@/contracts"`).

## 2. Kiểu nền

- **Tiền** `Yen` (`src/domain/money.ts`): số nguyên yên có nhãn, |x| ≤ 1e12 (D3). Tạo bằng `yen(n)`,
  `parseYenInput(s)` hoặc schema Zod; cộng trừ bằng `addYen/subYen/sumYen` (kiểm lại phạm vi).
  Hiển thị: `formatYen(36000)` → `¥36.000`, `formatYen(-4000)` → `−¥4.000` (U+2212), luôn `tabular-nums`.
  Chia: `splitEvenly`, `allocateByWeights` (làm tròn xuống, phần dư dồn phần tử cuối).
- **Ngày** `LocalDate` = chuỗi `YYYY-MM-DD` giờ Tokyo (D4). Khoảng luôn nửa mở `DateRange { start, endExclusive }`.
  "Hôm nay" = `todayInTokyo(clock)`; ở server dùng `getToday()` (`src/server/clock.ts`, cố định được bằng
  `APP_FIXED_NOW` khi dev/test). Hiển thị: `formatRangeVi` → `25/11–24/12`, `formatDateVi`.
- **Timestamp kỹ thuật**: ms epoch (number). **Id**: string.

## 3. Kết quả action: `Result<T>` (`src/contracts/result.ts`)

```ts
type Result<T> =
  | { ok: true; data: T; warnings?: Warning[]; replayed?: boolean }
  | {
      ok: false;
      error: {
        code: ErrorCode;
        message: string;
        fieldErrors?: Record<string, string[]>;
        /** Dữ liệu máy đọc được kèm lỗi (bổ sung UI-12). */
        details?: Record<string, string | number | boolean | null>;
      };
    };
```

- `ErrorCode`: `UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION` (kèm `fieldErrors`, khóa là đường dẫn
  `"splits.0.amount"`), `NOT_FOUND`, `CONFLICT`, `PERIOD_CLOSED`, `ARCHIVED`, `NOT_IMPLEMENTED`, `INTERNAL`.
- `Warning.code`: `SOURCE_PERIOD_NEGATIVE` (ứng làm kỳ nguồn âm, D6), `SOURCE_CATEGORY_NEGATIVE`,
  `CLOSED_PERIOD_FLAGGED`, `OVERSPENT_CATEGORIES`, `PLANNED_ITEM_OVERDUE`, `FUTURE_DATE`.
- `replayed: true`: gửi lại cùng `idempotencyKey` (hoặc chốt/thiết lập kỳ đã có) → trả kết quả gốc, không ghi thêm.
- `message` là câu tiếng Việt hiển thị được ngay.
- `ARCHIVED`: mutation tham chiếu tới tài khoản/danh mục đã lưu trữ (giao dịch, chuyển, khoản kế hoạch,
  hạn mức cơ bản, chuyển/ứng ngân sách). `fieldErrors` chỉ gồm đúng các trường đó (`accountId`,
  `toAccountId`, `splits.0.categoryId`, `fee.categoryId`, `categoryId`, `items.1.categoryId`,
  `fromCategoryId`, `toCategoryId`…). Nếu cùng lúc có lỗi dữ liệu khác thì trả `VALIDATION` kèm tất cả
  các trường. Sửa bản ghi cũ vẫn giữ được tham chiếu đã lưu trữ sẵn có.

Query (cho Server Component) trả thẳng view-model và **ném** (`AppError`, hoặc redirect `/login` từ `requireOwner()`).

## 4. Input của mutation (`src/contracts/inputs/*`)

Mỗi schema xuất `xxxInputSchema`, `XxxInput` (= `z.input`, kiểu form gửi lên) và `XxxData` (= `z.output`,
kiểu backend nhận sau parse). Trường tiền nhận cả số lẫn chuỗi gõ tay (`"¥36.000"`, chữ số full-width).

| Nhóm      | Action (`src/server/actions/…`)                                                                                                                                                                             | Schema                                                             | idempotencyKey                  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------- |
| Thiết lập | `settings.completeOnboarding`, `settings.updateSettings`                                                                                                                                                    | `completeOnboarding…`, `updateSettings…`                           | –                               |
| Đơn vị tiền | `settings.changeCurrency` | `changeCurrencyInputSchema` | có |
| Tài khoản | `accounts.createAccount`, `updateAccount`, `archiveAccount`                                                                                                                                                 | `create/update/archiveAccount…`                                    | tạo: có (FND-3)                 |
| Danh mục  | `categories.createCategory`, `updateCategory`, `archiveCategory`                                                                                                                                            | có `rolloverPolicy`, `defaultLimit` (D6a)                          | tạo: có (FND-3)                 |
| Giao dịch | `transactions.createTransaction`, `updateTransaction`, `deleteTransaction`                                                                                                                                  | union theo `type`; dòng tách tổng = amount                         | tạo: có                         |
| Chuyển    | `transactions.createTransfer`, `updateTransfer`                                                                                                                                                             | `fee?: { amount, categoryId, accountId? }`                         | tạo: có                         |
| Kế hoạch  | `planned.createPlannedItem`, `updatePlannedItem`, `cancelPlannedItem`, `matchPlannedItem`, `unmatchPlannedItem`                                                                                             |                                                                    | tạo: có                         |
| Ngân sách | `budget.setupBudgetPeriod` (D6a), `setBaseAllocations` (sửa hạn mức cơ bản), `transferBudget`, `advanceBudget`, `adjustBudget` (điều chỉnh có lý do), `reverseMovement`, `closePeriod`, `resolveReviewFlag` | kỳ định danh bằng `periodStart`; `categoryId: null` = Chưa phân bổ | có (trừ set base/close/resolve) |

- Sửa có `expectedUpdatedAt?` (optimistic concurrency → `CONFLICT`).
- `matchPlannedItem` (D20): `{ plannedItemId, transactionId, remainder?: "keep" | "close", remainderDate? }`.
  Giao dịch phải cùng hướng và tài khoản với kế hoạch (trả thẻ: chuyển từ tài khoản trả sang đúng thẻ),
  sai → `VALIDATION` ở `transactionId`. Số thực tế ≥ dự kiến: khớp đủ. Số thực tế < dự kiến mà thiếu
  `remainder` → `VALIDATION` ở `remainder`. `keep` tạo khoản kế hoạch còn lại (số chênh, ngày
  `remainderDate` hoặc ngày gốc) trong cùng transaction, idempotent theo khóa `remainder:<id gốc>`
  (cũng là liên kết ngược tới kế hoạch gốc). `close` đóng kế hoạch. `unmatchPlannedItem` hủy khoản còn
  lại chưa khớp. Gợi ý khớp xếp theo độ lệch số tiền rồi độ lệch ngày.
- `transferBudget`, `advanceBudget`, `closePeriod` có `dryRun`: không ghi, trả cùng dạng dữ liệu + cảnh báo,
  để UI xác nhận trước (D6 "UI phải xác nhận lại").
- `changeCurrency({ dryRun: true, … })` trả thêm `ChangeCurrencyResult.examples` (D18).
  Mỗi phần tử có `table`, `recordId`, `label`, `before`, `after`. Máy chủ chọn tối đa 5 bản ghi
  thực tiêu biểu từ giao dịch, số dư đầu, hạn mức cơ bản, mục tiêu quỹ và dự phòng.
  `before` và `after` là số nguyên lần lượt theo `from` và `to`. Khi chỉ đổi ký hiệu, hai số bằng nhau.
  Khi quy đổi, `after` lấy từ cùng phép tính dùng lúc ghi, kể cả làm tròn theo nhóm.
  Mảng rỗng khi không có bản ghi phù hợp, khi ghi hoặc khi phát lại thao tác đã ghi.
- Khóa idempotency: client sinh `crypto.randomUUID()` **một lần mỗi lần mở form**, gửi lại y nguyên khi retry.

Mẫu gọi từ Client Component:

```ts
import { createTransaction } from "@/server/actions/transactions";
import type { CreateTransactionInput } from "@/contracts";

const res = await createTransaction(input satisfies CreateTransactionInput);
if (!res.ok) showErrors(res.error.fieldErrors ?? { _form: [res.error.message] });
else if (res.warnings) confirmOrToast(res.warnings);
```

Mẫu thân action (backend giữ nguyên thứ tự; test tĩnh `tests/auth/static-guards.test.ts` kiểm):

```ts
export async function createTransaction(
  input: CreateTransactionInput,
): Promise<Result<TransactionResult>> {
  const auth = await requireOwnerForAction(); // luôn là await đầu tiên
  if (!auth.ok) return auth;
  const parsed = parseInput(createTransactionInputSchema, input); // src/server/action-utils.ts
  if (!parsed.ok) return parsed;
  try {
    /* repo + domain, một transaction DB */
  } catch (error) {
    return toErr(error); // AppError giữ mã, lỗi lạ → INTERNAL
  }
}
```

## 5. Query và view-model (`src/server/queries/*`, `src/contracts/view-models/*`)

| Màn       | Query                                           | View-model                              |
| --------- | ----------------------------------------------- | --------------------------------------- |
| Tổng quan | `getOverview({ time? })`                        | `OverviewVM`                            |
| Giao dịch | `listTransactions(query)`, `getTransaction(id)` | `TransactionListVM`, `TransactionRowVM` |
| Tài khoản | `getAccounts()`                                 | `AccountsVM`                            |
| Ngân sách | `getBudgetPeriod({ anchor? })`                  | `BudgetPeriodVM`                        |
| Dòng tiền | `getCashflow({ time? })`                        | `CashflowVM`                            |
| Cài đặt   | `getSettings()`, `getAppStatus()`               | `SettingsVM`, `AppStatusVM`             |
| Form      | `getFormOptions()`                              | `FormOptionsVM`                         |

`SettingsVM.currencyChanges` là lịch sử từ bảng `currency_changes`, mới nhất trước. Mỗi mục có
`id`, `createdAt` (ms epoch, hiển thị theo giờ Tokyo), `from`, `to`, `mode`, `rateNum` và `rateDen`.
Hai trường tỷ giá bằng `null` khi chỉ đổi ký hiệu, còn khi quy đổi thì 1 `from` = `rateNum / rateDen` `to`.

Điểm chính:

- **Ngân sách** (D6): mỗi dòng `BudgetLineVM` có đủ cột `base, adjustments, transferIn, transferOut,
advanceIn, advanceOut, rolloverIn, rolloverOut, adjustedLimit, spent, remaining` (`BudgetLineAmounts`,
  cũng là cấu trúc `period_snapshots`). Kỳ chưa tạo (D6a): `period.status = "not_created"`,
  `isPreview = true`, `setup.previewAllocations` lấy từ `default_limit`; query **không** tự tạo kỳ.
- **Kỳ đã chốt** (D6, không sửa báo cáo đã chốt trong im lặng): `BudgetPeriodVM.closedSnapshot`
  (tùy chọn) = `{ closedAt: ISO string, lines: BudgetLineSnapshot[] }` là "Số liệu khi chốt" bất biến
  (`BudgetLineSnapshot` = các cột `BudgetLineAmounts` + `categoryId`/`category`, `null` = Chưa phân bổ,
  xếp cuối); `null` với kỳ đang mở/chưa tạo. Mỗi `BudgetLineVM.snapshotDiff` (tùy chọn) = chênh
  "Hiện tại − khi chốt" chỉ ở các cột lệch (`BudgetLineDiff`), `null` nếu không lệch, bỏ trống với kỳ
  chưa chốt. `lines` luôn là số sống; UI hiện song song hai cột khi có cờ xem lại.
- **Ứng kỳ sau**: `advanceSummary` (Tổng quan và trang Ngân sách) → "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000".
- **Kỳ chuyển tiếp** (D6b): `PeriodRefVM.transition` (tùy chọn) = `{ days, fullPeriodDays, prorated, label }`
  với `label` "Kỳ chuyển tiếp N ngày · hạn mức theo tỷ lệ"; `null` với kỳ thường.
- **Bộ lọc "Kỳ lương"** (D4c): khoảng = kỳ đã lưu chứa ngày neo, hoặc kỳ dự kiến theo lịch có hiệu lực tại
  ngày neo; đơn vị mặc định theo chế độ của kỳ chứa hôm nay. Áp dụng cho mọi màn.
- **Điều hướng và độ phủ dữ liệu** (FE-4/FE-6): `TimeFilterNavVM` (tùy chọn) ở `OverviewVM.filter.nav`,
  `TransactionListVM.nav`, `CashflowVM.historyNav`, `BudgetPeriodVM.nav` = `{ prevAnchor, nextAnchor,
dataStartDate, periodHasData, previousPeriodHasData }`. Nút kỳ trước/sau dùng `prevAnchor`/`nextAnchor`
  (theo D4c, không tự tính theo `payDay`). `dataStartDate` = min(ngày số dư đầu các tài khoản, giao dịch
  đầu tiên), `null` nếu chưa có gì. `periodHasData`/`previousPeriodHasData` ∈ `none | partial | full`:
  `none` khi khoảng kết thúc trước `dataStartDate` (hoặc chưa có dữ liệu), `partial` khi bắt đầu trước,
  `full` còn lại; UI hiện "kỳ thiếu dữ liệu" thay vì ¥0/"Bằng kỳ trước". Ở Tổng quan,
  `previousPeriodHasData` tính trên đúng khoảng so sánh (cùng số ngày đầu kỳ trước).
- **Bộ lọc ở Tổng quan** (D4a): `time` quyết định `spending`, so sánh kỳ trước và phần thực tế của
  `cashflowSeries`; khối `budget` + `advanceSummary` dùng kỳ đã lưu chứa ngày neo (`filter.anchor`);
  `headline`, `shortfall`, `upcoming`, dự báo luôn tính từ hôm nay. Ở Dòng tiền bộ lọc chỉ áp vào lịch sử.
- **Dòng tiền Đợt 2** (D7, D13, D13.1/D13.3, D14.1, D19; mọi trường đều tùy chọn, tính khi đọc, query không ghi DB):
  - `CashflowVM.goalReserve = { total, byGoal: { goal, amount }[] }`: tiền đang giữ cho quỹ, đã trừ chi bằng
    quỹ và đã gồm chuyển dư `to_goal`; đúng bằng một dòng `components` kind `goal_hold` (không trừ lại).
  - `CashflowVM.virtualOccurrences: VirtualOccurrenceVM[]`: lần định kỳ chưa có `planned_items`, đã vào dự
    báo và "Còn tiêu được" dạng ảo; lần đã ghi thay thế lần ảo cùng `occurrenceKey` (`ruleId:originalDate`).
  - `CashflowVM.cardPayments: CardPaymentMilestoneVM[]`: mốc trả thẻ theo kỳ sao kê trong tầm dự báo (và kỳ
    trả trong 31 ngày qua): `due`, `paid`, `outstanding = due − paid` (quẹt/trả qua giao dịch thường phản
    ánh ngay), `plannedItemId` (kế hoạch đã lưu, số tiền hiển thị = `outstanding`) hoặc `virtual: true`.
    Dư nợ đầu của thẻ là dòng `statementKey: "opening"`, trả vào ngày trích của kỳ đầu tiên chốt sau ngày
    số dư đầu (W2-3). Lần quẹt thẻ không vào dòng tiền; chỉ khoản trả theo kỳ.
  - `AvailableComponentVM` và `ForecastEventVM` có thêm `source?: "planned" | "transaction" | "recurring" | "card"`
    và `occurrenceKey?`; với khoản ảo `plannedItemId = null`.
  - `CardStatementVM.plannedItem.amount` = còn phải trả tính khi đọc; `paymentDate` của dòng dư nợ đầu như trên.
- **Dòng tiền** (D7): `components` cộng lại đúng bằng `availableUntilPayday`; `series` gồm điểm `actual`
  (nét liền) rồi `forecast` (nét đứt), số dư **cuối ngày**; `lowestPoint`, `milestones`, `shortfall`.

### TimeFilter và URL (`src/contracts/time-filter.ts`, `transaction-filter.ts`)

```ts
type TimeFilter =
  | { kind: "payPeriod" | "month" | "quarter" | "year" | "week"; anchor: LocalDate }
  | { kind: "custom"; start: LocalDate; endExclusive: LocalDate };
```

- Mặc định `defaultTimeFilter(today, budgetMode)`: `pay_period` → Kỳ lương, `calendar_month` → Tháng.
- URL: `?range=payPeriod&anchor=2026-12-13`, tùy chọn `?range=custom&from=2026-11-25&to=2026-12-24`
  (`to` **tính cả ngày đó**; code đổi sang `endExclusive`). `timeFilterToSearchParams` /
  `timeFilterFromSearchParams(params, fallback)` nhận cả `URLSearchParams` lẫn `searchParams` (đã await) của Next.
- Giao dịch: `transactionQueryToSearchParams` / `transactionQueryFromSearchParams` thêm
  `account`, `category`, `type`, `q`, `page`, `size`; giá trị sai bị bỏ riêng từng trường.
- `resolveTimeFilter`, `shiftTimeFilter` (kỳ trước/sau), `toDateRangeVM` (kèm nhãn hiển thị).

## 6. Fixture (`src/fixtures/*`)

- `buildFixture(today)`: dữ liệu **hư cấu**, xác định theo ngày. Kỳ trước (P), kỳ hiện tại (A, chứa
  `today`), kỳ kế (B). Có ca bắt buộc D6 (A · Ăn ngoài 36.000/36.000/0; B · Ăn ngoài 26.000), lương
  ngày 25, tiền nhà, quẹt thẻ + trả thẻ (khớp kế hoạch), nạp PASMO + đi tàu, rút ATM có phí, hoàn tiền,
  giao dịch tách dòng, kế hoạch quá hạn/sắp đến/đã hủy, thu đã và chưa xác nhận. Id cố định trong `FX`,
  khóa idempotency mẫu trong `FIXTURE_KEYS`.
- `fixture*VM(fx, …)`: view-model stub (tính **ngây thơ**, không phải engine). Query stub dùng chúng
  qua `src/server/stubs.ts` (`// TODO(backend)`); backend thay thân query/action rồi xóa `stubs.ts`.
- `insertFixture(db, fx, { reset })`: ghi vào DB (seed dev `pnpm db:seed`, test tích hợp).
- Test tích hợp tạo DB mới đã migrate bằng `createTestDb()` (`tests/support/test-db.ts`).

## 7. DB (tóm tắt)

`src/db/schema.ts`: `settings` (1 dòng), `pay_schedule_history`, `accounts`, `goals`, `categories`
(`default_limit`), `transactions` (+ `idempotency_key` UNIQUE, `external_id`, `fee_of_transaction_id`,
`deleted_at`), `transaction_splits`, `planned_items` (`matched_transaction_id` UNIQUE), `budget_periods`
(UNIQUE `start`), `budget_allocations` (UNIQUE kỳ+danh mục), `budget_movements` (chỉ thêm; UNIQUE
idempotency, rollover một lần mỗi (kỳ, danh mục), `reverses_movement_id` UNIQUE), `period_snapshots`,
`period_review_flags`. CHECK khóa enum, `amount > 0`, dạng ngày, hình dạng movement theo `kind`.
Movement `reversal` chép nguyên các phía + số tiền của bản gốc; engine trừ tác động bản gốc.
Kết nối: `getDb()` (`src/db/client.ts`, server-only) bật `PRAGMA foreign_keys = ON`.

## Bổ sung D16 (dạng thêm vào, tương thích ngược)

- `updateTransaction`: mỗi dòng trong `splits` có thêm `id?` (cập nhật tại chỗ; không `id` = dòng mới; dòng hiện có vắng mặt = xóa) và có `confirmDetach?: boolean` ở cấp giao dịch. Dòng bị bỏ (hoặc giao dịch đổi sang loại không phải chi) đang có chia tiền / liên kết hoàn tiền → `CONFLICT` với `fieldErrors.detach` là danh sách; gửi lại với `confirmDetach: true` để gỡ. Dòng giữ lại đổi số tiền thì phần của chủ sở hữu trong bộ chia hấp thụ chênh lệch; nếu không đủ (nhỏ hơn phần đã chia người khác hoặc số đã hoàn liên kết) → `CONFLICT`.
- `confirmRestore`: bắt buộc `content` (tệp đã xem trước) và `previewHash` (= `RestorePreviewVM.previewHash`); server băm lại `content`, lệch → `CONFLICT`. Không còn `fileSha256` trong input.

## Bổ sung UI-12 (dạng thêm vào, tương thích ngược): chặn race khi ứng kỳ sau / chuyển ngân sách

- `transferBudget` và `advanceBudget` nhận thêm `expectedSourceRemaining?: number`: số "còn lại" của phía nguồn mà người dùng đã thấy ở bản xem trước (`effects[].remainingBefore` của lần `dryRun`). Phía nguồn là (kỳ, `fromCategoryId`) với chuyển ngân sách, và (kỳ `fromPeriodStart`, `fromCategoryId`) với ứng kỳ sau. `null` nghĩa là Chưa phân bổ.
- Server đọc lại số còn lại của nguồn **trong cùng transaction ghi**, ngay trước khi ghi. Nếu khác `expectedSourceRemaining` thì trả `CONFLICT` và không ghi gì. Lỗi kèm:
  - `error.details = { expectedSourceRemaining, currentSourceRemaining }` để UI hiện số mới;
  - `fieldErrors.expectedSourceRemaining = ["Hiện còn ¥…"]`.
  
  UI nên xem trước lại rồi hỏi xác nhận.
- Vì các transaction ghi được xếp hàng, khi hai yêu cầu song song cùng gửi một số đã xem, yêu cầu ghi sau sẽ thấy số đã đổi và nhận `CONFLICT`.
- Gửi lại một `idempotencyKey` đã ghi thì không kiểm, và vẫn trả `replayed: true`. Không gửi trường này thì hành vi giữ như cũ.
- `AppErrorShape` có thêm `details?` (cùng kiểu với `Warning.details`). `AppError`/`DomainError` nhận `details` ở tham số thứ tư.


## Bổ sung D25 (tư vấn phân bổ + đánh giá tháng)

Hợp đồng ở `src/contracts/advisor.ts` (import `@/contracts/advisor`, không re-export qua index).

| Loại | Hàm | Trả về |
| --- | --- | --- |
| Query `src/server/queries/advisor.ts` | `getLatestMonthlyReview()`, `getMonthlyReview({ periodStart })` | `MonthlyReviewVM \| null` |
| Action `src/server/actions/advisor.ts` | `ensureMonthlyReview()` | `Result<EnsureMonthlyReviewResult>` (tạo lười, idempotent theo kỳ, không revalidate) |
| | `regenerateMonthlyReview({ periodStart })` | `Result<MonthlyReviewVM>`; sớm hơn 10 phút → CONFLICT `rate_limited` + `retryAfterMs` |
| | `dismissMonthlyReview({ periodStart })` | `Result<MonthlyReviewVM>` |
| | `planAllocation({ variant, targetPeriodStart?, desiredSavings?, priorityGoalIds?, goalWhatIf? })` | `Result<AdvisorPlanResult>` (chỉ đọc) |
| | `applyAllocationPlan({ moneyEpoch, idempotencyKey, variant, targetPeriodStart?, desiredSavings?, priorityGoalIds?, planHash, reviewPeriodStart? })` | `Result<ApplyAllocationPlanResult>`; `planHash` lệch → CONFLICT `plan_changed` |

Id tham chiếu dùng chung giữa bộ tính và lời khuyên AI: `cat:<categoryId>`, `goal:<goalId>`, `plan:<variant>`, `emergency`, `savings`.

## Bổ sung D27 (cho vay và đang nợ)

- Contract: `src/contracts/loans.ts` (Zod input + VM), hàm thuần `src/domain/loans`.
- Query (`src/server/queries/loans.ts`): `getLoans()`, `getLoan({ id })`, `getLoanReminders()`,
  `getLoansByCounterparty()`, `getLoanRepaymentsDue({ start, endExclusive })` (xô 20 % của 50/30/20).
- Action (`src/server/actions/loans.ts`, `Result<LoanResult>`): `createLoan`, `recordLoanPayment`,
  `settleLoan`, `updateLoan`, `archiveLoan`, `writeOffLoan` (xóa nợ khó đòi / được miễn nợ), `deleteLoan`
  và `restoreLoan` (xóa khoản nhập nhầm + hoàn tác). Có `moneyEpoch` (trừ lưu trữ, xóa, khôi phục) và
  `idempotencyKey` (tạo, trả, xóa nợ).
- `AccountType` mở rộng thêm `loan_receivable`/`loan_payable`; `ACCOUNT_TYPES` vẫn là 4 loại người dùng
  tự tạo (`UserAccountType`), `ALL_ACCOUNT_TYPES` cho DB, `isLoanAccountType()` để lọc.
- Dòng tiền: `CashflowSourceVM`/`PlannedFlow.origin` thêm `"loan"` (khoản trả nợ ảo, id `loan:<id>:<lần>`).
