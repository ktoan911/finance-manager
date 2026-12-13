# `src/domain/planning`: domain thuần Đợt 2

Hàm thuần, không IO, không đọc đồng hồ. Backend đọc DB, dựng đầu vào, gọi hàm, rồi ghi kết quả
trong transaction. Import qua `@/domain/planning`.

Quy ước chung:

- Tiền là `Yen` (số nguyên, D3). Ngày là `LocalDate` Tokyo. Khoảng là nửa mở `[start, endExclusive)` (D4).
- Dữ liệu vào sai do lập trình (ngày hỏng, cấu hình vô nghĩa, số tiền ≤ 0) thì ném `PlanningInputError`. Backend chặn trước bằng Zod.
- Tình huống người dùng cần xử lý được trả trong `issues: PlanningIssue[]` (`code` + câu tiếng Việt).
- Không hàm nào sửa đầu vào. Có test với đối tượng đóng băng.

## 1. Lặp lịch: `recurrence.ts`

| API                                                           | Ý nghĩa                                                                                                                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expandRecurrence(rule, range)`                               | Các lần đến hạn trong khoảng. Lần đang hiệu lực chọn theo ngày hiệu lực; lần `skipped`/`paused` chọn theo ngày gốc. Sắp xếp xác định.                                                                     |
| `expandRecurrences(rules, range)`                             | Gộp nhiều luật.                                                                                                                                                                                           |
| `previewOccurrences(rule, from, count = 3)`                   | "Xem trước ba lần đầu" còn hiệu lực.                                                                                                                                                                      |
| `occurrenceKey(ruleId, originalDate)`                         | Khóa `ruleId:originalDate`, dùng làm UNIQUE cho `planned_items` sinh từ lịch.                                                                                                                             |
| `upsertException` / `removeException`                         | "Sửa lần này", "Bỏ qua lần này" / "Dùng lại lịch gốc".                                                                                                                                                    |
| `pauseRule` / `resumeRule`                                    | Tạm dừng / tiếp tục từ một ngày.                                                                                                                                                                          |
| `splitRecurrence(rule, pivot, changes, previewRange?)`        | "Sửa cả chuỗi" từ ngày gốc `pivot`: trả `head` (luật cũ kết thúc `pivot − 1`, hoặc `null`) và `tail` (luật mới, id mới), kèm `carriedExceptions`, `orphanedExceptions`, và `before`/`after` để xem trước. |
| `isOccurrenceDate`, `findOrphanExceptions`, `assertValidRule` | Tiện ích kiểm tra.                                                                                                                                                                                        |

Kiểu lặp có `monthly { dayOfMonth, intervalMonths? }`, `weekly { weekday (ISO 1–7), intervalWeeks? }` và `yearly { month, dayOfMonth }`. Ngày 29–31 dời về cuối tháng, khi đó `clamped: true`.
"Theo ngày nhận lương" là `monthly` với `dayOfMonth = settings.payDay`. Backend tự đọc Cài đặt.
`startDate`/`endDate` đều bao gồm. Với K > 1, pha lặp neo ở tháng hoặc tuần của `startDate`.

Sinh `planned_items`: gọi `expandRecurrence` trên tầm dự báo, rồi upsert theo `occurrence.key`
(`ON CONFLICT DO NOTHING`, hoặc cập nhật nếu chưa khớp). Lần `!active` không vào dự báo.
Khi tách chuỗi, backend xóa hoặc sinh lại các khoản **chưa khớp** của luật cũ có ngày gốc ≥ mốc, và giữ khoản đã khớp, đã qua, cùng khoản thuộc `orphanedExceptions`.

## 2. Thẻ tín dụng: `card-statement.ts` (D13.1, D13.3)

| API                                                                                   | Ý nghĩa                                                                                                                                  |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `validateCardSchedule(s)`                                                             | Lỗi hiển thị được. `same_month` cần `closingDay ≤ 27` và `paymentDay > closingDay`.                                                      |
| `closeDateFor`, `paymentDateForClose`                                                 | Ngày chốt và ngày trích thực tế, dời về cuối tháng nếu cần.                                                                              |
| `statementPeriodContaining(scheduleOrVersions, date)`                                 | Kỳ `[chốt trước + 1, chốt + 1)` chứa ngày mua, kèm `paymentDate` và `transitional`.                                                      |
| `listStatementPeriods(input, range)` / `nextStatementPeriods(input, from, n = 2)`     | Liệt kê kỳ, hoặc xem trước hai kỳ.                                                                                                       |
| `computeStatementObligations({ statements, charges, payments, openingDebt?, today })` | Nghĩa vụ từng kỳ (chi − hoàn theo ngày mua), phân khoản trả, `unassignedCharges`, `unallocatedCredit` (Số dư có), `totalDebt`, `issues`. |
| `cardPaymentPlans(result)`                                                            | Một kế hoạch trả cho mỗi kỳ còn nợ (ngày = ngày trích, số = còn phải trả). Key `statementKey` = ngày chốt, để UNIQUE(card, close).       |
| `shouldRegeneratePaymentPlan(item, effectiveFrom)`                                    | D13.3: chỉ sinh lại khoản chưa khớp có ngày ≥ ngày hiệu lực.                                                                             |

Lịch có thể là `CardSchedule` cố định hoặc danh sách `CardScheduleVersion { effectiveFrom }`. Phiên bản áp dụng cho các kỳ có ngày chốt ≥ `effectiveFrom`. Kỳ đầu sau khi đổi lịch là kỳ chuyển tiếp.

Thứ tự phân khoản trả, mỗi bước theo ngày rồi id:

1. Phân tay trước.
2. FIFO: trả kỳ cũ nhất còn nợ (dư nợ đầu trước), gồm cả trả một phần. FIFO có thể trả trước cho kỳ chưa chốt nếu các kỳ cũ đã đủ.
3. Kỳ có hoàn vượt chi tạo tín dụng `credit:<key>`, cũng đi theo FIFO.

## 3. Phương pháp ngân sách: `budget-methods.ts`, `budget-combine.ts`, `kakeibo.ts`

Đầu vào chung là `PlanningBudgetState` của một kỳ: `income` (từ `resolveIncomeBase`, D13.2), `categories[].base`, `goals[].heldThisPeriod/totalHeld/target/dueDate`, `otherUnassigned`, và `periodStatus` (`open`/`closed`/`not_created`).

**Đề xuất là giá trị tuyệt đối của kỳ.** Với danh mục, đó là hạn mức cơ bản. Với quỹ, đó là tổng tiền giữ cho quỹ trong kỳ này.

| API                                                                                                            | Ý nghĩa                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolveIncomeBase(items)`                                                                                     | Mỗi khoản dùng số thực tế nếu đã khớp, nếu chưa thì dùng số kế hoạch. `source`: `actual`/`planned`/`mixed`/`none`.                                                                       |
| `computeUnassigned(state)`                                                                                     | Tiền chưa phân bổ = thu nhập + khác − Σ hạn mức cơ bản − Σ giữ quỹ trong kỳ.                                                                                                             |
| `previewEnvelope(state, { envelopes })`                                                                        | Phong bì: giữ (`limit: null`) hoặc đặt hạn mức. Mỗi danh mục một hạn mức.                                                                                                                |
| `previewZeroBased(state, { remainderTo? })`                                                                    | KPI chưa phân bổ. Có thể đẩy phần dư vào một đích. Số âm trả issue `over_allocated`.                                                                                                     |
| `previewPayYourselfFirst(state, { basis?, funds })`                                                            | Trích quỹ theo thứ tự tới khi hết nguồn (`income` hoặc `unassigned`). Không tự đề xuất rút.                                                                                              |
| `previewSinkingFunds(state, { funds: [{ goalId, periods }] })` + `budgetPeriodsUntil(current, due, kind, ctx)` | Chia số còn cần cho số kỳ. Làm tròn xuống, phần dư vào kỳ cuối (¥10.001/3 → 3.333, 3.333, 3.335).                                                                                        |
| `previewFiftyThirtyTwenty(state, { ratios, assignments, distribute? })` + `validateRatios`                     | Tỷ lệ nguyên, tổng 100. Phần dư vào nhóm cuối. Có cờ `provisional` khi chưa có lương thực tế.                                                                                            |
| `previewKakeibo(state, { spent })`, `KAKEIBO_QUESTIONS`, `validateKakeiboNote`, `kakeiboSummary`               | Câu hỏi, ghi chú cuối kỳ (`draft`/`final`). Không tạo phân bổ.                                                                                                                           |
| `combineBudgetPreviews(state, previews, resolutions?)`                                                         | Gộp thành một dòng cho mỗi đích. Trạng thái dòng: `agreed`/`resolved`/`conflict`. Trả `unassignedBefore/After`, `issues`, `canApply`, và `operations` (`set_base_limit`, `goal_hold ±`). |
| `applyPlanToState(state, plan)`                                                                                | Áp kế hoạch lên bản sao, để xem trước chuỗi phương pháp.                                                                                                                                 |

Bất biến đã có test, gồm cả 200 tổ hợp ngẫu nhiên:

- Mỗi đích chỉ có một dòng.
- Bảo toàn: Σ hạn mức + Σ giữ quỹ trong kỳ + chưa phân bổ = thu nhập + khác.
- Chưa phân bổ giảm đúng Σ delta.

Hai phương pháp cùng giữ một quỹ thì không cộng dồn. Nếu đề xuất khác nhau, người dùng chọn qua `resolutions[targetKey] = { method } | { amount }`.

`canApply = false` khi:

- còn xung đột;
- chưa phân bổ sau < 0 (`over_source`);
- kỳ đã chốt mà hạn mức gốc bị đổi (`period_closed`).

Issue của từng phương pháp được chuyển tiếp với mã `method_issue` và không chặn áp dụng.
`requiresPeriodCreation` nghĩa là backend tạo kỳ theo D6a trong cùng transaction.
Thao tác `goal_hold` ghi movement giữa Chưa phân bổ của kỳ và quỹ (`to_goal_id`).

## 4. "Nếu mua món này?": `purchase-simulation.ts`

`simulatePurchase(baseline, purchase)`:

- `baseline = { today, nextPayday, forecast: { date, balance }[] (cuối ngày, liên tiếp), availableUntilPayday, budgetPeriods: { range, source, lines }[] }`. Hình dạng khớp `Forecast.points` và `BudgetLine` của Đợt 1.
- `purchase = { amount, date (≥ hôm nay), categoryId, method }`. `method` là `cash { accountId }` (ra ngay ngày mua) hoặc `card { cardAccountId, schedule?, paymentDate? }` (ra vào ngày trích; `paymentDate` thay lịch).
- Trả về:
  - `budget`: còn lại trước/sau theo kỳ chứa **ngày mua**;
  - `lowest`: đáy trước/sau, `amountDelta`, `dateChanged`;
  - `firstNegative`;
  - `availableUntilPayday`: chỉ đổi khi ngày ra thuộc `[hôm nay, ngày lương kế)`;
  - `outsideHorizon`, `afterForecast` (đường "Sau khi mua"), `statement`;
  - `gaps`: `no_forecast` / `no_budget_period` / `missing_card_schedule`.

## Ghi chú để gộp sau

- Không thêm tiện ích ngày/tiền chung nào. Các hàm `clampedDate`/`clampDay` (dời ngày về cuối tháng theo năm/tháng) đang viết riêng trong `recurrence.ts` và `card-statement.ts`. Có thể gộp vào `src/domain/dates` cạnh `paydayFor` (cùng logic).
- `ForecastPointLike`/`BudgetLineLike` là kiểu cấu trúc tối thiểu. Có thể thay bằng `ForecastPoint`/`BudgetLine` của `src/domain/cashflow` và `src/domain/budget` sau khi nhánh backend Đợt 1 được merge.
