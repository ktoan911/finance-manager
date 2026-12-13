# Bề mặt server Đợt 2/3 (điều phối chốt)

Mục đích: frontend và backend làm song song. Hợp đồng gồm Zod input và view-model (VM), nằm ở `src/contracts/wave2/**` và `src/contracts/wave3/**`. Tài liệu này chốt **tên hàm và file** phía server. Muốn đổi thì `ask` điều phối.

## Quy ước

- **Action** (`'use server'`, trả `Result<T>`): tên bằng tên schema bỏ hậu tố `InputSchema`. Ví dụ `createGoalInputSchema` → `createGoal(input)`. File: `src/server/actions/<tên file contract>.ts`, ví dụ `wave2/goals.ts` → `src/server/actions/goals.ts`.
- **Query** (server-only, gọi từ page): `getXxx(params)` trả VM. File: `src/server/queries/<tên file contract>.ts`.
- Mọi export đều phải `await requireOwner*()` trước tiên. Test tĩnh `tests/auth` sẽ kiểm việc này.
- Action có thể gửi lại phải nhận `idempotencyKey`. Action có thao tác "xem trước" thì nhận `dryRun?: boolean`, ghi thật rồi rollback, giống Đợt 1.

## Đợt 2

| File | Query | Action |
|---|---|---|
| `recurring.ts` | `getRecurringList({ time? })` → `RecurringListVM`; `previewSeriesChange(input)` → `SeriesChangePreviewVM` | `createRecurringRule`, `updateRecurringSeries`, `modifyOccurrence`, `skipOccurrence(occurrenceRef)`, `restoreOccurrence(occurrenceRef)`, `pauseRecurringRule`, `resumeRecurringRule`, `endRecurringRule` |
| `matching.ts` | `getMatchCandidates(query)` (`matchCandidatesQuerySchema`) → `MatchCandidatesVM` | Dùng lại `matchPlannedItem` / `unmatchPlannedItem` của Đợt 1 (đã có ở `src/server/actions/planned*.ts`) |
| `cards.ts` | `getCardOverview({ accountId })` → `CardOverviewVM`; `getCardStatement({ accountId, closeDate })` → `CardStatementVM` | `setCardSchedule`, `overrideStatementDueDate`, `setManualPaymentAllocations`, `linkStatementPlannedItem` |
| `goals.ts` | `getGoalsList()` → `GoalsListVM`; `getGoalDetail({ goalId })` → `GoalDetailVM` | `createGoal`, `updateGoal`, `archiveGoal`, `holdToGoal`, `releaseFromGoal`, `linkGoalSpending`, `unlinkGoalSpending` |
| `budget-methods.ts` | `getBudgetMethodConfig({ periodStart? })` → `BudgetMethodConfigVM` (kèm `IncomeBasisVM`) | `saveBudgetMethodConfig`, `previewBudgetTemplate` → `TemplatePreviewVM` (không ghi), `applyBudgetTemplate` (idempotent) |
| `kakeibo.ts` | `getKakeiboReflection({ periodStart })` → `KakeiboReflectionVM` | `saveReflection` |
| `simulation.ts` | — | `simulatePurchase` → `PurchaseSimulationVM` (không ghi gì), `savePlannedPurchase` (ghi giao dịch hoặc khoản kế hoạch khi người dùng xác nhận) |

`getCashflow` của Đợt 1 được mở rộng (thêm trường tùy chọn) để có: mốc trả thẻ theo kỳ sao kê, occurrence định kỳ, và quỹ đang giữ trong dự phòng (D7, không tính hai lần).

## Đợt 3

| File | Query | Action / Route |
|---|---|---|
| `reports.ts` | `getComparisonReport(input)` → `ComparisonReportVM` | — |
| `import.ts` | `getImportProfiles({ accountId })` → `ImportProfileVM[]` | `previewImport` → `ImportPreviewVM` (giới hạn kích thước tệp), `commitImport` → `ImportResultVM` (idempotent theo D13.5), `saveImportProfile`, `abandonImport` |
| `reconciliation.ts` | `getReconciliation(input)` → `ReconciliationVM` | `saveReconciliation` |
| `rules.ts` | `getCategoryRules()` → `CategoryRuleVM[]`; `getAlerts()` → `AlertVM[]` + `AlertThresholdVM[]` | `createCategoryRule`, `updateCategoryRule`, `deleteCategoryRule`, `reorderCategoryRules`, `testCategoryRules` → `RuleTestResultVM`, `createAlertThreshold` (schema `alertThresholdInputSchema`), `updateAlertThreshold`, `deleteAlertThreshold` |
| `sharing.ts` | `getPeopleBalances()` → `PeopleBalancesVM`; `getCostShare({ transactionId })` → `CostShareVM`; `getRefundStatus({ transactionId })` → `RefundStatusVM` | `createPerson`, `archivePerson`, `upsertCostShare`, `deleteCostShare`, `linkReimbursement`, `unlinkReimbursement`, `linkRefund`, `unlinkRefund` |
| `backup.ts` | — | Route `GET /api/export/transactions.csv?<bộ lọc>` (dùng `exportTransactionsCsvInputSchema`); route `GET /api/backup` tải JSON; action `previewRestore` → `RestorePreviewVM`, `confirmRestore` → `RestoreResultVM`. Route gọi `requireOwnerForRoute()`, trả `Cache-Control: private, no-store` và `Content-Disposition: attachment` |

## Route UI (frontend)

- Đợt 2: `/dong-tien` có tab **Dự báo / Kế hoạch / Định kỳ**, dùng `?tab=`; `/dong-tien/mo-phong` (mobile) hoặc panel (desktop); `/tai-khoan/[id]/the` (lịch thẻ, kỳ sao kê); `/quy-muc-tieu`, `/quy-muc-tieu/[id]`; `/ngan-sach/phuong-phap` (mẫu và phương pháp); `/ngan-sach/kakeibo`.
- Đợt 3: `/bao-cao` (so sánh, nhóm, cửa hàng/danh mục); `/giao-dich/nhap` (wizard CSV); `/tai-khoan/[id]/doi-soat`; `/nguoi` (chi hộ, chia tiền); `/cai-dat/quy-tac`, `/cai-dat/canh-bao`, `/cai-dat/sao-luu`.
