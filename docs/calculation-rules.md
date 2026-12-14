# Quy tắc tính toán của Sổ Tiền

Tài liệu này mô tả chính xác cách backend tính mọi con số hiển thị. Nguồn quyết định: `docs/decisions.md` (D3–D7, D6a). Mã nguồn tương ứng:

| Phần                                     | File                             |
| ---------------------------------------- | -------------------------------- |
| Tiền, làm tròn                           | `src/domain/money.ts`            |
| Ngày, kỳ lịch                            | `src/domain/dates/`              |
| Giao dịch, số dư, kiểm tra dòng tách     | `src/domain/transactions/`       |
| Chi tiêu theo danh mục, so sánh kỳ trước | `src/domain/spending/`           |
| Kỳ ngân sách đã lưu, đổi lịch            | `src/domain/budget/periods.ts`   |
| Ngân sách (nguồn tính duy nhất)          | `src/domain/budget/compute.ts`   |
| Movement, cảnh báo, đảo                  | `src/domain/budget/movements.ts` |
| Chốt kỳ, snapshot, chuyển dư             | `src/domain/budget/close.ts`     |
| Dòng tiền, "Còn tiêu được", dự báo       | `src/domain/cashflow/`           |
| Đọc/ghi DB, transaction, idempotency     | `src/server/repo/`               |

## 1. Tiền và ngày

- Mọi số tiền là **số nguyên yên** (JPY), |x| ≤ 1.000.000.000.000. Không dùng số thực. Chia theo tỷ lệ thì làm tròn xuống, phần dư dồn vào phần tử cuối.
- Ngày nghiệp vụ là ngày địa phương Tokyo dạng `YYYY-MM-DD`. "Hôm nay" lấy từ đồng hồ tiêm được rồi đổi sang ngày Tokyo bằng `Intl` (không tự cộng +9 giờ).
- Mọi khoảng ngày là **nửa mở** `[start, endExclusive)`. Kỳ hiển thị "25/11–24/12" là `[2026-11-25, 2026-12-25)`.
- Ngày lương 29–31 dời về ngày cuối tháng nếu tháng ngắn hơn (có xét năm nhuận): ngày lương 31 → 28/02/2027, 29/02/2028.

## 2. Giao dịch và số dư tài khoản

### 2.1 Tác động lên số dư

| Loại                            | Tài khoản nguồn (`accountId`) | Tài khoản đích (`toAccountId`) |
| ------------------------------- | ----------------------------- | ------------------------------ |
| `income` (thu)                  | + amount                      | —                              |
| `expense` (chi)                 | − amount                      | —                              |
| `refund` (hoàn tiền)            | + amount                      | —                              |
| `transfer` (chuyển nội bộ)      | − amount                      | + amount                       |
| `adjustment` (điều chỉnh số dư) | ± amount (có dấu)             | —                              |

**Số dư tài khoản cuối ngày D** = `số dư đầu` + Σ tác động của các giao dịch còn hiệu lực (chưa xóa mềm) có ngày ≤ D. Không cho ghi giao dịch có ngày trước `ngày số dư đầu` của tài khoản.

### 2.2 Quy tắc ghi

- `income`/`expense`/`refund`: `amount > 0`, có ≥ 1 dòng tách (danh mục, số tiền > 0), **Σ dòng tách = amount**. Thu dùng danh mục thu; chi và hoàn dùng danh mục chi. Lệch tổng ⇒ từ chối (`VALIDATION`, lỗi ở trường `splits`), không ghi gì.
- `transfer`: nguồn ≠ đích, `amount > 0`, không dòng tách. Ghi nguyên tử trong một transaction DB.
- **Phí chuyển** là một giao dịch `expense` riêng (mặc định trên tài khoản nguồn, có danh mục chi), trỏ `feeOfTransactionId` về giao dịch chuyển và được tạo **trong cùng transaction DB**. Lỗi ở bất kỳ bước nào ⇒ rollback cả chuyển lẫn phí.
- `adjustment`: `amount ≠ 0` có dấu, không dòng tách, **không tính vào chi tiêu**.
- Sửa giao dịch thay toàn bộ nội dung và dòng tách; phí cũ bị xóa mềm và phí mới được tạo. Xóa là **xóa mềm** (`deleted_at`), kèm xóa mềm phí và bỏ khớp khoản kế hoạch đang trỏ tới.
- Gửi lại cùng `idempotencyKey` ⇒ trả giao dịch gốc (`replayed: true`), không tạo bản ghi mới. Cơ chế: `INSERT … ON CONFLICT(idempotency_key) DO NOTHING` rồi đọc lại bản gốc.

### 2.3 Thẻ tín dụng và PASMO

- **Quẹt thẻ** = `expense` trên tài khoản thẻ: chi tiêu tính vào **ngày mua**, số dư thẻ âm thêm (dư nợ tăng).
- **Trả thẻ** = `transfer` ngân hàng → thẻ: tiền rời ngân hàng, dư nợ giảm, **không** cộng thêm chi tiêu.
- Thẻ mặc định không thuộc thanh khoản (`include_in_cashflow = false`), nên khoản quẹt không làm giảm "Số dư hiện tại". Dòng tiền chỉ thấy khoản trả thẻ theo **ngày thanh toán** (khoản kế hoạch hoặc giao dịch chuyển), nên không tính trùng khoản mua và khoản trích.
- **Nạp PASMO** = `transfer` ngân hàng → ví (tổng thanh khoản không đổi, không phải chi tiêu). **Đi tàu bằng PASMO** = `expense` trên ví PASMO (danh mục Tàu điện).

## 3. Chi tiêu theo danh mục

**Chi tiêu ròng của danh mục C trong khoảng R** = Σ dòng tách C của giao dịch `expense` có ngày ∈ R − Σ dòng tách C của giao dịch `refund` có ngày ∈ R. Giao dịch đã xóa mềm bị loại. `transfer` và `adjustment` không bao giờ được tính. Kết quả có thể âm nếu hoàn tiền trong kỳ lớn hơn chi.

**So với kỳ trước** (`compareSpending`):

- `elapsedDays` = số ngày từ đầu kỳ hiện tại đến hết hôm nay (tối đa cả kỳ). Kỳ 25/11–24/12, hôm nay 13/12 ⇒ 19 ngày.
- `previousSameElapsed` = chi tiêu kỳ trước trong `[đầu kỳ trước, đầu kỳ trước + elapsedDays)` (cắt ở cuối kỳ trước).
- `previousFull` = chi tiêu cả kỳ trước. `deltaSameElapsed = current − previousSameElapsed`.

## 4. Kỳ ngân sách đã lưu

- Mỗi kỳ là một bản ghi `budget_periods [start, endExclusive)` (UNIQUE `start`). Kỳ tự nhiên: kỳ lương `[ngày lương tháng M, ngày lương tháng M+1)` hoặc tháng dương lịch.
- Lịch kỳ (ngày lương + chế độ) có lịch sử `pay_schedule_history.effective_from`. Kỳ bắt đầu tại S dùng lịch có `effective_from` lớn nhất ≤ S.
- **Đổi lịch**: `effective_from` = `endExclusive` của kỳ cuối đã tạo (chưa có kỳ nào thì là đầu kỳ tự nhiên chứa hôm nay theo lịch mới). Kỳ đã tạo giữ nguyên mốc; mở lại kỳ cũ luôn thấy đúng mốc đã lưu.
- Kỳ kế luôn bắt đầu đúng tại `endExclusive` của kỳ trước. Nếu mốc đó không trùng ranh giới của lịch mới, kỳ đó là **kỳ chuyển tiếp** (`is_transition`), kéo dài đến mốc đầu tiên của lịch mới. Ví dụ: kỳ `[25/11, 25/12)` theo ngày 25, đổi sang ngày 10 ⇒ kỳ chuyển tiếp `[25/12, 10/01)`, rồi `[10/01, 10/02)`.
- Tạo kỳ chỉ xảy ra trong thao tác ghi (thiết lập ngân sách, ứng từ kỳ tương lai, chốt kỳ cần kỳ kế). **Query đọc không tạo kỳ**: nếu kỳ chưa có, trả trạng thái "chưa có ngân sách" kèm bản xem trước theo hạn mức mặc định.
- **D6a**: khi một kỳ được tạo, cùng transaction sinh `budget_allocations` từ `default_limit` của các danh mục chi đang hoạt động (bỏ danh mục có `default_limit` null). Idempotent nhờ UNIQUE(period, category) + `ON CONFLICT DO NOTHING`, nên không ghi đè hạn mức đã sửa.
- **D6b – kỳ chuyển tiếp theo tỷ lệ**: hạn mức sinh cho kỳ chuyển tiếp = `floor(default_limit × số ngày kỳ chuyển tiếp / số ngày kỳ đầy đủ đầu tiên theo lịch mới)` (mọi danh mục chi, kể cả nhóm cố định; người dùng sửa lại được). Ví dụ đổi ngày lương 25 → 26: kỳ `[25/12, 26/12)` 1 ngày, kỳ đầy đủ đầu tiên `[26/12, 26/01)` 31 ngày ⇒ Ăn ngoài `floor(30.000 × 1/31) = 967`. Đổi 25 → 10: kỳ `[25/12, 10/01)` 16 ngày, kỳ `[10/01, 10/02)` 31 ngày ⇒ `floor(30.000 × 16/31) = 15.483`. Bản xem trước kỳ chưa tạo dùng cùng công thức. VM có `period.transition = { days, fullPeriodDays, prorated, label: "Kỳ chuyển tiếp N ngày · hạn mức theo tỷ lệ" }`.
- **D4c – bộ lọc "Kỳ lương"**: với ngày neo D, khoảng lọc là kỳ đã lưu chứa D; chưa lưu thì kỳ dự kiến theo lịch có hiệu lực tại D (gồm kỳ chuyển tiếp). Kỳ trước để so sánh cũng lấy theo cách đó. Đơn vị mặc định (Kỳ lương/Tháng) theo chế độ của kỳ chứa hôm nay, không theo `settings` vừa đổi. Áp dụng cho Tổng quan, Giao dịch, Dòng tiền, Ngân sách.

## 5. Ngân sách: một nguồn tính duy nhất

`computeBudgetPeriod(period, data)` là hàm duy nhất tính ngân sách, dùng cho Tổng quan, trang Ngân sách, cảnh báo ứng, chốt kỳ và snapshot. Đầu vào: hạn mức cơ bản của kỳ, mọi movement có `from_period` hoặc `to_period` là kỳ này, chi tiêu ròng theo danh mục trong kỳ (mục 3).

### 5.1 Các cột của một dòng danh mục

| Cột                                 | Cách tính                                                                                           |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `base` (hạn mức cơ bản)             | `budget_allocations.amount` của (kỳ, danh mục), 0 nếu không có                                      |
| `adjustments` (điều chỉnh/ngoại lệ) | Σ adjustment phía `to` − Σ adjustment phía `from`                                                   |
| `transferIn` / `transferOut`        | Σ movement `transfer` đến / đi khỏi danh mục trong kỳ                                               |
| `advanceIn`                         | Σ `advance` mà kỳ này là kỳ hưởng (nhận từ kỳ tương lai)                                            |
| `advanceOut` (phải bù)              | Σ `advance` mà kỳ này là kỳ chịu (bị kỳ trước ứng)                                                  |
| `rolloverIn` / `rolloverOut`        | Σ `rollover` nhận từ kỳ trước / chuyển sang kỳ kế hoặc quỹ                                          |
| `adjustedLimit`                     | `base + adjustments + transferIn − transferOut + advanceIn − advanceOut + rolloverIn − rolloverOut` |
| `spent` (đã chi)                    | chi tiêu ròng của danh mục trong kỳ (mục 3)                                                         |
| `remaining` (còn lại)               | `adjustedLimit − spent`                                                                             |

- Danh mục `null` là quỹ **"Chưa phân bổ"** của kỳ (dòng `unassigned`).
- Movement `reversal` chép nguyên các phía và số tiền của bản gốc; engine **trừ đi** tác động của bản gốc ở đúng cột (đảo một advance làm giảm `advanceIn`/`advanceOut`, không phải cột riêng).
- Chuyển ngân sách chỉ đổi phân bổ, không bao giờ chạm giao dịch hay số dư tài khoản.
- Dòng tổng (`totals`) cộng các dòng danh mục, không gồm "Chưa phân bổ".

### 5.2 Các movement (sổ cái chỉ thêm, không sửa)

| Loại         | Phía                                             | Ràng buộc                                                                                    |
| ------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `transfer`   | from (kỳ P, danh mục X) → to (kỳ P, danh mục Y)  | cùng kỳ, X ≠ Y; kỳ đã chốt ⇒ `PERIOD_CLOSED`                                                 |
| `advance`    | from (kỳ tương lai F, X) → to (kỳ hưởng P, Y)    | F bắt đầu sau P; F được tạo (kèm hạn mức mặc định) nếu chưa có; kỳ đã chốt ⇒ `PERIOD_CLOSED` |
| `adjustment` | chỉ một phía: to = tăng, from = giảm             | được dùng cả ở kỳ đã chốt, khi đó sinh cờ xem lại                                            |
| `rollover`   | from (kỳ P, X) → to (kỳ kế, …) hoặc quỹ mục tiêu | UNIQUE(from_period, from_category)                                                           |
| `reversal`   | chép phía của bản gốc                            | UNIQUE(`reverses_movement_id`): mỗi movement chỉ đảo một lần; không đảo một reversal         |

Mọi movement có `idempotency_key` UNIQUE: gửi lại trả bản gốc (`replayed: true`). Hai lần gửi song song cùng khóa vẫn chỉ ghi một lần: lần thứ hai gặp `ON CONFLICT DO NOTHING` và đọc lại bản gốc.

**Cảnh báo** (không chặn): sau khi ghi `advance`, nếu dòng nguồn của kỳ chịu có `remaining < 0` ⇒ `SOURCE_PERIOD_NEGATIVE`. Với `transfer` làm danh mục nguồn âm ⇒ `SOURCE_CATEGORY_NEGATIVE`. Bản xem trước (`previewAdvance`) cho kỳ chưa tạo dùng hạn mức mặc định và đánh dấu `projected`.

### 5.3 Chốt kỳ và chuyển dư

0. Chỉ chốt được kỳ đã kết thúc (hôm nay ≥ `endExclusive`), nếu không thì `CONFLICT`.
1. Bảo đảm có kỳ kế (tạo nếu chưa có, kèm hạn mức mặc định).
2. Tính `computeBudgetPeriod` của kỳ.
3. Với mỗi dòng có `remaining > 0`, sinh một movement `rollover` theo chính sách danh mục:
   - `carry` → cùng danh mục ở kỳ kế;
   - `return_unassigned` → "Chưa phân bổ" của kỳ kế;
   - `to_goal` → quỹ mục tiêu (`to_goal_id`);
   - dòng "Chưa phân bổ" dư → "Chưa phân bổ" của kỳ kế.
     Khóa idempotency cố định `rollover:<kỳ>:<danh mục|unassigned>` cùng UNIQUE(from_period, from_category) ⇒ chạy lại không sinh trùng.
4. Dòng `remaining < 0` **không** tự chuyển; được liệt kê (`overspent`) để người dùng bù bằng transfer/advance.
5. Lưu **snapshot** các dòng (đã gồm `rolloverOut`), rồi đánh dấu kỳ `closed`.

Phần đã chuyển đi để bù danh mục khác nằm trong `transferOut`, nên đã bị trừ khỏi `remaining` và không bị chuyển dư lần nữa. Chốt lại một kỳ đã chốt chỉ chạy lại chuyển dư từ snapshot (`rerunRollover`), không ghi gì mới nếu đã đủ.

### 5.4 Thay đổi sau khi chốt

- Tạo/sửa/xóa giao dịch có ngày (cũ hoặc mới) thuộc kỳ đã chốt ⇒ thêm `period_review_flags` (lý do, tham chiếu giao dịch) và action trả cảnh báo `CLOSED_PERIOD_FLAGGED`. Snapshot và rollover **giữ nguyên**, không tự sửa trong im lặng.
- Sửa hạn mức cơ bản của kỳ đã chốt ⇒ `PERIOD_CLOSED`. Transfer/advance chạm kỳ đã chốt ⇒ `PERIOD_CLOSED`.
- `adjustment` trên kỳ đã chốt được phép và sinh cờ `movement_created`; đảo movement chạm kỳ đã chốt sinh cờ `movement_reversed`.
- Người dùng xử lý cờ bằng movement `adjustment` (có thể kèm `resolvesReviewFlagIds` để đánh dấu đã xem trong cùng transaction) hoặc đánh dấu đã xem (`resolved_at`).
- Trang Ngân sách của kỳ đã chốt hiển thị **số liệu sống** từ `computeBudgetPeriod` (gồm cả thay đổi sau chốt) cùng danh sách cờ, **và** "Số liệu khi chốt" (`closedSnapshot`, bất biến). Mỗi dòng có `snapshotDiff` = hiện tại − khi chốt ở từng cột lệch. Ví dụ: sửa một khoản chi cũ +100 ⇒ `{ spent: +100, remaining: −100 }`; điều chỉnh +100 sau đó ⇒ `{ adjustments: +100, adjustedLimit: +100, spent: +100 }` (còn lại khớp lúc chốt).
- DB bảo đảm "chỉ thêm": trigger chặn UPDATE/DELETE trên `budget_movements` và `period_snapshots` (migration `0004_ledger_triggers.sql`). Chỉ thao tác reset dữ liệu dev (`pnpm db:seed --reset`) được xóa, bằng cách chèn một dòng vào `ledger_reset_guard` trong cùng transaction rồi xóa nó.

### 5.5 Ví dụ số: ca bắt buộc

Kỳ A = `[25/11/2026, 25/12/2026)`, kỳ B = `[25/12/2026, 25/01/2027)`. Danh mục Ăn ngoài có hạn mức mặc định 30.000.

| Bước                        | Ghi vào sổ                                                          |
| --------------------------- | ------------------------------------------------------------------- |
| Chi ăn ngoài trong A        | 20.000 (thẻ, 28/11) + 16.000 (ngân hàng, 10/12) = 36.000            |
| Chuyển 2.000 từ Mua sắm (A) | `transfer` A/Mua sắm → A/Ăn ngoài 2.000                             |
| Ứng 4.000 của B             | `advance` B/Ăn ngoài → A/Ăn ngoài 4.000; B được tạo với base 30.000 |

| Kỳ / Ăn ngoài | base   | transferIn | advanceIn | advanceOut | adjustedLimit | spent      | remaining  |
| ------------- | ------ | ---------- | --------- | ---------- | ------------- | ---------- | ---------- |
| A             | 30.000 | 2.000      | 4.000     | 0          | **36.000**    | **36.000** | **0**      |
| B             | 30.000 | 0          | 0         | 4.000      | 26.000        | 0          | **26.000** |

Gửi lại thao tác ứng cùng khóa, tuần tự hay song song, vẫn chỉ có một movement 4.000, và B vẫn còn 26.000. Tổng quan hiển thị: **"Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000"**.

Nếu Mua sắm A có base 10.000 và chi 5.000 thì khi chốt A: `remaining = 10.000 − 2.000 (đã chuyển bù) − 5.000 = 3.000`, nên chỉ 3.000 được chuyển dư sang B. Ăn ngoài A có `remaining 0` nên không chuyển gì.

## 6. Dòng tiền và "Còn tiêu được đến kỳ lương"

### 6.1 Phạm vi và ba chỉ số

- **Tài khoản thanh khoản**: `include_in_cashflow = true` và chưa lưu trữ (mặc định: tiền mặt, ngân hàng, ví/PASMO; không gồm thẻ tín dụng).
- **Số dư hiện tại** (`currentBalance`) = Σ số dư cuối ngày hôm nay của các tài khoản thanh khoản.
- **Ngày lương kế** = `endExclusive` của kỳ ngân sách đã lưu chứa hôm nay (nếu chưa có thì của kỳ dự kiến theo lịch).
  D28 (#33): bật "Lương trả sớm khi rơi vào cuối tuần/ngày lễ" (mặc định) ở chế độ kỳ lương thì đây là **ngày tiền về** = ngày làm việc ngân hàng Nhật liền trước mốc đó nếu mốc là ngày nghỉ; hôm nay đã tới ngày tiền về thì lấy ngày tiền về của mốc kỳ sau. Ranh giới kỳ không đổi.
- **Số dư dự kiến theo ngày** và **Còn tiêu được** là hai chỉ số riêng (mục 6.3, 6.2).

### 6.2 Còn tiêu được đến kỳ lương

Cửa sổ: `[hôm nay, ngày lương kế)` — ngày lương kế thuộc kỳ mới nên bị loại.

```
availableUntilPayday = currentBalance
                     + Σ khoản thu kế hoạch ĐÃ XÁC NHẬN trong cửa sổ
                     − Σ khoản chi kế hoạch trong cửa sổ
                     ± Σ giao dịch thật đã ghi trước cho ngày > hôm nay trong cửa sổ
                     − dự phòng (settings.reserve_amount + tiền đang giữ cho quỹ chưa tính là dòng ra)
```

- Chỉ khoản kế hoạch `status = planned` trên tài khoản thanh khoản. Khoản `matched` (đã khớp giao dịch thật) và `cancelled` không bao giờ được tính.
- Khoản thu chưa xác nhận không được cộng.
- Khoản kế hoạch **quá hạn** (ngày < hôm nay, chưa khớp) vẫn được tính, áp vào hôm nay và gắn cờ `overdue`.
- Kết quả trả kèm **dòng cấu thành** (số dư hiện tại, từng khoản thu/chi có ngày, dự phòng) để UI cho bấm xem.
- **Thiếu hụt**: đi từng ngày, số dư cuối ngày trừ dự phòng; ngày đầu tiên < 0 là ngày thiếu hụt, kèm các khoản chi của ngày đó và mức thiếu nhất. Ví dụ: số dư 320.000, chi 15.000 ngày 15/12 và 300.000 ngày 20/12, dự phòng 10.000 ⇒ còn tiêu được −5.000, thiếu hụt ngày 20/12 do "Tiền nhà".

### 6.2a Đợt 2: quỹ, định kỳ, trả thẻ (tính khi đọc, D19)

- **Tiền giữ cho quỹ** (D14.1): `Σ(goal_hold + rollover to_goal) − Σ goal_release ± reversal − Σ goal_spendings`, kẹp ≥ 0 theo từng quỹ (`computeGoalReserve`). Trừ đúng một lần khỏi "Còn tiêu được" (dòng `goal_hold`); khoản chi bằng tiền quỹ đã làm giảm số dư nên đã nằm trong `goal_spendings`, không trừ thêm. Dự báo số dư không trừ khoản này.
- **Định kỳ**: mỗi luật được nở ra trong `[hôm nay, hết tầm dự báo)`; lần chưa có bản ghi `recurring_occurrences` thành khoản ảo cùng ngày, số tiền, tài khoản (thu chỉ tính khi tự xác nhận). Lần đã ghi (kể cả đã khớp/hủy) thay thế lần ảo cùng `occurrenceKey`, nên không có lần nào bị tính hai lần. Không cần đồng bộ định kỳ ở runtime.
- **Trả thẻ** (D13.1/D13.3): nghĩa vụ mỗi kỳ sao kê tính lại từ giao dịch thật của thẻ (chi/hoàn/ứng tiền mặt) và khoản trả (phân tay trước, rồi FIFO). Kế hoạch trả đang `planned` của kỳ dùng số `outstanding = due − paid` (0 ⇒ rời dự báo); kỳ còn nợ mà chưa có kế hoạch ⇒ khoản ảo ở ngày trích. Dư nợ đầu thuộc kỳ đầu tiên có ngày chốt ≥ ngày số dư đầu. Thẻ không thuộc thanh khoản nên lần quẹt không bao giờ vào dòng tiền: không tính trùng. Ví dụ: kỳ chốt 24/12 phải trả 45.710, trả trước 5.000 hôm nay ⇒ số dư hôm nay −5.000 và khoản trả các kỳ giảm tổng 5.000 (theo FIFO), số dư cuối tầm dự báo không đổi.

### 6.3 Dự báo theo ngày

- Từ hôm nay đến `ngày lương kế + settings.forecast_extra_days` (nửa mở).
- Mỗi điểm là **số dư cuối ngày**: áp mọi dòng của ngày (thu trước hay chi trước không quan trọng) rồi mới ghi điểm. Dự báo không trừ dự phòng.
- Trả **điểm thấp nhất** (ngày sớm nhất nếu bằng nhau), các **mốc** đến hạn/thu và **ngày lương kế**.
- Ví dụ thẻ: quẹt 30.000 ngày 05/12 không đổi đường dự báo; kế hoạch "Trả thẻ" 30.000 ngày 20/12 làm số dư cuối ngày 20/12 giảm 30.000. Khi đã trả thật (transfer) và khớp kế hoạch, kế hoạch rời dự báo và số dư hiện tại đã phản ánh khoản trả: không trừ hai lần.

## 7. Idempotency, đồng thời và ràng buộc DB

- Thao tác gửi lại được (giao dịch, chuyển, khoản kế hoạch, movement, tạo tài khoản, tạo danh mục) mang `idempotencyKey` UUID do client tạo, lưu ở cột UNIQUE. Ghi bằng `INSERT … ON CONFLICT DO NOTHING`, rồi đọc lại bản gốc theo khóa (`replayed: true`). Không dùng kiểu "kiểm tra rồi chèn".
- Thiết lập kỳ (`setupBudgetPeriod`) idempotent theo UNIQUE(`budget_periods.start`); chốt kỳ idempotent theo UNIQUE snapshot/rollover; thiết lập ban đầu "giành quyền" bằng một câu `UPDATE settings … WHERE onboarding_completed = 0`, lần gửi thứ hai nhận `CONFLICT`.
- `dryRun` (chuyển/ứng/chốt kỳ) chạy đúng thao tác ghi thật trong transaction rồi rollback, nên bản xem trước và kết quả thật dùng chung một đường tính.
- Gửi lại: khóa được tra **trước** trong cùng transaction (BE-6), nên gửi lại sau khi tài khoản bị lưu trữ hay kỳ bị chốt vẫn trả bản gốc (`replayed: true`) thay vì báo lỗi. Bản gốc phải là **cùng thao tác** (BE-5): movement so loại, các phía, số tiền; giao dịch so loại, số tiền, tài khoản; kế hoạch so chiều, số tiền, tài khoản; tài khoản/danh mục so loại và tên. Khác ⇒ `CONFLICT` "Khóa gửi lại đã được dùng cho thao tác khác". UNIQUE vẫn chặn ca gửi song song.
- Mọi thao tác ghi nhiều bản ghi chạy trong một transaction DB (`withWriteTransaction`). libSQL local trả `SQLITE_BUSY` ngay khi hai transaction ghi chồng nhau, nên trong một tiến trình các transaction ghi được xếp hàng; giữa các tiến trình thì thử lại có giãn cách (tổng ≈ 3 giây). Hết lượt vẫn bận ⇒ `CONFLICT` "Dữ liệu đang bận, vui lòng thử lại sau giây lát" (BE-8), không phải `INTERNAL`. Không đặt `PRAGMA busy_timeout` vì libSQL local chạy đồng bộ: chờ khóa của client khác trong cùng tiến trình sẽ chặn chính client đang giữ khóa. Tính đúng đắn của idempotency vẫn dựa vào ràng buộc UNIQUE.
- Kết quả của action được dựng **trong** transaction ghi từ dữ liệu vừa ghi/đã đọc (BE-7): nếu commit thành công thì action không thể báo lỗi vì bước dựng kết quả.
- Ngân sách khi ghi (chuyển/ứng/điều chỉnh/đảo): nạp một lần ngữ cảnh các kỳ bị chạm (danh mục, hạn mức, movement, giao dịch trong khoảng của các kỳ; 4 câu song song), rồi tính "còn lại trước/sau" và cảnh báo trong bộ nhớ bằng `computeBudgetPeriod` (BE-4). Một lần chuyển ngân sách tốn 9 câu lệnh kể cả BEGIN/COMMIT.

## 8. Đọc dữ liệu theo khoảng (BE-3)

- Query đọc nạp đủ các bảng nhỏ (cài đặt, tài khoản, danh mục, kỳ, hạn mức, sổ cái ngân sách, kế hoạch, cờ, snapshot), nhưng chỉ nạp **giao dịch trong một khoảng ngày liền mạch** mà trang cần:
  - Tổng quan: kỳ lọc + kỳ trước cùng loại + kỳ ngân sách của ngày neo và kỳ kế + từ hôm nay tới hết tầm dự báo;
  - Ngân sách: kỳ đang xem + kỳ kế; Dòng tiền: phần lịch sử của bộ lọc + từ hôm nay tới hết tầm dự báo;
  - Tài khoản: không nạp giao dịch (số dư, số giao dịch, ngày gần nhất bằng SUM/COUNT/MAX ở SQL);
  - Giao dịch: lọc ngày/tài khoản/loại/danh mục (`IN (SELECT … FROM transaction_splits)`), đếm, tổng và `LIMIT/OFFSET` ở SQL; có từ khóa thì lọc chữ ở JS trên các cột nhẹ của khoảng đã lọc (so khớp không phân biệt hoa thường cho tiếng Việt).
- Số dư trước khoảng nạp tính bằng SQL theo đúng quy tắc mục 2.1 rồi cộng vào số dư đầu, nên `accountBalances` trên phần giao dịch đã nạp cho đúng số dư mọi ngày trong khoảng (`tests/integration/sql-aggregates.test.ts` đối chiếu với domain).
- Đo ở 20.000 giao dịch, DB file local (máy đang tải cao): trang đọc 2–36 ms (trước: 237–295 ms), 13–16 câu lệnh; dữ liệu giao dịch kéo về mỗi trang chỉ còn phần trong khoảng (ví dụ Tổng quan ≈ 2,5 tháng dữ liệu thay vì toàn bộ 8,6 MB).
- Ràng buộc ở DB (ngoài tầng ghi): tiền là số nguyên thật (`typeof = 'integer'`, |x| ≤ 1e12), ngày nghiệp vụ là ngày có thật (`col IS date(col)`), dòng tách chỉ thuộc thu/chi/hoàn và đúng loại danh mục, phí chỉ trỏ tới giao dịch chuyển, ngân sách chỉ cho danh mục chi, ứng chỉ từ kỳ sau, reversal chép đúng số tiền bản gốc. Riêng "Σ dòng tách = amount" kiểm ở tầng ghi trong cùng transaction (SQLite không có ràng buộc hoãn tới COMMIT).

## 9. Tư vấn phân bổ và đánh giá tháng (D25)

Mã nguồn: `src/domain/advisor/` (thuần), `src/server/repo/advisor.ts` (gom dữ liệu, lưu, áp dụng), `src/server/ai/advisor-narrative.ts` (diễn giải).

### 9.1 Dữ liệu vào

- **Kỳ neo**: đánh giá kỳ P thì kỳ neo = kỳ kế của P (kỳ đích phương án). Lập phương án theo yêu cầu thì kỳ neo = kỳ chứa hôm nay, kỳ đích mặc định là kỳ đó (có thể chọn kỳ sau). Kỳ theo D4c (đã lưu, nếu không thì theo lịch).
- **Lịch sử**: tối đa 6 kỳ liền trước kỳ neo, chỉ kỳ kết thúc sau giao dịch đầu tiên. Kỳ bắt đầu ≥ ngày giao dịch đầu tiên là *đầy đủ*, còn lại *thiếu*. Thống kê chỉ dùng kỳ đầy đủ; chưa có kỳ đầy đủ nào thì tạm dùng kỳ thiếu. Dưới 2 kỳ đầy đủ ⇒ `insufficient_data` ("Chưa đủ dữ liệu"), số vẫn được tính để tham khảo.
- **Chi theo danh mục**: như mục 3 (chi − hoàn), gom bằng `SUM … GROUP BY ngày, danh mục` ở SQL trong `[kỳ cũ nhất, kỳ neo)`; âm kẹp về 0. **Hạn mức kỳ cũ**: `adjustedLimit` của `computeBudgetPeriod` (chỉ kỳ đã lưu).
- **Thu nhập kỳ đích**: D13.2 (`loadIncomeBasis`); không có thì trung vị thu nhập (giao dịch `income`) các kỳ đầy đủ (`source = history`); vẫn không có ⇒ `none` (không áp dụng được).
- **Khoản đã biết trong kỳ đích**: khoản kế hoạch chi (khác `cancelled`) và lần định kỳ ảo có danh mục, cộng theo danh mục. Khoản không danh mục không trừ (xem D25.7).
- **Quỹ dự phòng hiện có** = Σ số dư tài khoản thanh khoản tới hết `min(hôm nay, ngày trước kỳ đích)` − tiền đang giữ cho quỹ, kẹp ≥ 0 (cố định trong kỳ nên phương án ổn định).

### 9.2 Đánh giá chi tiêu

- Trung vị (số chẵn phần tử: trung bình hai số giữa, làm tròn xuống), trung bình (làm tròn xuống), `deltaVsMedian = kỳ này − trung vị`, `deltaPct` 1 chữ số.
- **Xu hướng**: hồi quy tuyến tính trên chỉ số kỳ, độ dốc/trung bình > 5 %/kỳ ⇒ tăng, < −5 % ⇒ giảm, còn lại ổn định; < 3 kỳ ⇒ `unknown`. **Độ biến động**: độ lệch chuẩn / trung bình × 100 (số nguyên).
- **Cờ**: `over_limit_strong` chi ≥ 120 % hạn mức kỳ được đánh giá; `unusual_large` chi ≥ 150 % trung vị và chênh ≥ max(10 bước làm tròn, 3 % thu nhập) (cần ≥ 2 kỳ); `rising` xu hướng tăng và 3 kỳ cuối không giảm; `often_over_limit` vượt hạn mức ở ≥ một nửa số kỳ (≥ 3 kỳ).
- Tỷ lệ tiết kiệm = (thu nhập − tổng chi) / thu nhập × 100, 1 chữ số.

### 9.3 Phương án phân bổ

1. **Điểm khởi đầu** mỗi danh mục chi đang dùng = max(trung vị, khoản đã biết); chưa có lịch sử ⇒ hạn mức hiện tại của kỳ đích. Nhóm cố định làm tròn **lên** theo bước. `one_off`/chưa gán nhóm tính là linh hoạt.
2. **Mức sàn** (bội số bước, ≤ điểm khởi đầu, ≥ khoản đã biết): cố định = điểm khởi đầu; thiết yếu = 95 %; linh hoạt = 80 % (Cân bằng), 60 % (Tiết kiệm mạnh), 50 % (Theo mục tiêu).
2a. **Giới hạn ổn định (D25a)**, chỉ cho danh mục cố định/thiết yếu đã có hạn mức hiện tại ở kỳ đích:
   - **Dữ liệu ít** (dưới `TRUSTED_HISTORY_PERIODS` = 2 kỳ đầy đủ): điểm khởi đầu = sàn = max(hạn mức hiện tại, khoản đã biết), không làm tròn, không cắt; chỉ nhóm linh hoạt được điều chỉnh. Dòng có `reason` "Mới có N kỳ dữ liệu đầy đủ: giữ hạn mức hiện tại…". Ngoại lệ duy nhất: thu nhập không đủ cả mức sàn (cắt dưới sàn ở bước 6).
   - **Đủ dữ liệu**: sàn ≥ ⌈hạn mức hiện tại × (100 − `ESSENTIAL_MAX_DROP_PCT`) %⌉ theo bước, với `ESSENTIAL_MAX_DROP_PCT` = 15 (`src/domain/advisor/plan.ts`). Trung vị thấp hơn mức đó thì điểm khởi đầu được nâng lên mức đó, dòng có `reason` "Giới hạn ổn định: mỗi kỳ chỉ hạ tối đa 15 %…". Ví dụ: hạn mức Tàu điện ¥8.000, trung vị ¥2.500 ⇒ đề xuất ¥7.000 (không phải ¥2.500).
   - **Ngoại lệ**: người dùng tự nhập số tiết kiệm (`desiredSavings`) ở biến thể Theo mục tiêu hoặc Tiết kiệm mạnh mà cắt trong giới hạn vẫn không đạt ⇒ được hạ tiếp thiết yếu rồi cố định tới sàn gốc (95 % trung vị / trung vị), dòng và mục cắt ghi "vượt giới hạn ổn định". `maxFeasibleSavings` tính theo sàn gốc khi có ngoại lệ, theo sàn đã giới hạn khi không.
   - Phần không hạ được ở lại phần dư (Cân bằng, Theo mục tiêu) hoặc làm tiết kiệm đạt thấp hơn; tổng vẫn khớp thu nhập. Mục tiêu tiết kiệm không đạt ⇒ ghi chú nêu tên các danh mục đang được giữ và lý do (dữ liệu ít hoặc giới hạn 15 %/kỳ), mục cắt chạm giới hạn có `reason` "Đã hạ tối đa 15 %/kỳ…".
3. **Quỹ mục tiêu**: cần/kỳ = ⌈(mục tiêu − đang giữ) ÷ số kỳ còn lại tới kỳ chứa hạn (gồm kỳ đích)⌉, làm tròn lên theo bước nhưng không vượt số còn thiếu; không hạn ⇒ chia 12 kỳ; quá hạn ⇒ cả phần còn thiếu. Thứ tự: quỹ ưu tiên (biến thể Theo mục tiêu) → hạn gần → không hạn → tên.
4. **Dự phòng**: mục tiêu = 3 × Σ điểm khởi đầu (cố định + thiết yếu); thiếu thì dành ⌈thiếu ÷ 12⌉ (Cân bằng) hoặc ⌈thiếu ÷ 6⌉ (Tiết kiệm mạnh) mỗi kỳ.
5. **Tiết kiệm mong muốn**: Cân bằng/Tiết kiệm mạnh = max(Σ cần/kỳ của quỹ + dự phòng, 20 % / 30 % thu nhập); Theo mục tiêu = số người dùng nhập, hoặc Σ cần/kỳ của các quỹ được chọn (khi đó chỉ nạp các quỹ đó).
6. **Cắt** khi Σ điểm khởi đầu > thu nhập − tiết kiệm mong muốn: chia phần thiếu cho danh mục linh hoạt theo trọng số `dư địa × (100 + min(200, biến động) + min(200, % vượt trung vị kỳ gần nhất))`, mỗi dòng không quá dư địa (lặp tới khi đủ, `allocateByWeights`), rồi tới thiết yếu. Tiết kiệm mạnh luôn hạ mọi danh mục linh hoạt về sàn (kể cả khi không thiếu). Hết dư địa ⇒ **không khả thi**: tiết kiệm = phần còn lại, `maxFeasibleSavings = thu nhập − Σ mức sàn`, danh sách cắt xếp theo số tiền cắt giảm dần. Thu nhập không đủ cả mức sàn ⇒ cắt tiếp dưới sàn (linh hoạt → thiết yếu → cố định) để tổng không vượt thu nhập, kèm ghi chú.
7. **Làm tròn** hạn mức không cố định: hạ mỗi dòng xuống bội số bước (JPY ¥500, VND 50.000 ₫), rồi cộng từng bước, trước cho dòng bị hạ dưới mức sàn, sau đó cho dòng có phần lẻ lớn nhất (largest remainder, hòa theo id) tới khi phần thiếu < 1 bước; phần lẻ đó vào phần dư. Sau đó danh mục **có chi thật** trong các kỳ đã xét (trung vị > 0) mà bị làm tròn về 0 được nâng lên đúng **một bước** (¥500 / 50.000 ₫; ví dụ Phí giao dịch trung vị ¥110 ⇒ ¥500), phần thêm lấy từ phần dư/tiết kiệm ở bước 8; chỉ danh mục không có chi nào mới được đề xuất 0. Nếu thu nhập không còn đủ một bước (sau mọi hạn mức) thì giữ 0 để tổng không vượt thu nhập.
8. **Chia tiết kiệm** = min(mong muốn, thu nhập − Σ hạn mức) (Tiết kiệm mạnh: lấy hết phần còn lại): lần lượt quỹ theo thứ tự ở bước 3 (tối đa cần/kỳ), rồi dự phòng, còn lại là tiết kiệm tự do. `phần dư = thu nhập − Σ hạn mức − Σ nạp quỹ − tiết kiệm` (≥ 0).
9. **"Nếu…"**: muốn có T sau H kỳ ⇒ mỗi kỳ ⌈(T − đang giữ của quỹ chọn) ÷ H⌉, khả thi khi ≤ `maxFeasibleSavings`; gợi ý máy tính lãi D15 (`/tiet-kiem/tinh-nguoc`). Muốn tiết kiệm X/kỳ ⇒ biến thể Theo mục tiêu với `desiredSavings = X`.
10. `planHash` = sha256 của (kỳ đích, đơn vị, biến thể, thu nhập, hạn mức đề xuất từng danh mục, nạp từng quỹ).

**Ví dụ** (fixture, hạn mức mặc định Tàu điện ¥8.000, Siêu thị ¥40.000, Tiện ích ¥12.000, thu nhập kế hoạch ¥280.000). Hôm nay 13/12 (mới 1 kỳ đầy đủ): Cân bằng giữ Tàu điện ¥8.000, Siêu thị ¥40.000, Tiện ích ¥12.000 (có `reason`), chỉ chỉnh linh hoạt (Ăn ngoài ¥31.500, Mua sắm ¥11.000). Hôm nay 26/12 (2 kỳ đầy đủ, kỳ đích 25/12–24/01): Tàu điện ¥7.000 và Siêu thị ¥34.000 (hạ tối đa 15 %, trung vị ¥2.417 / ¥33.460), Tiện ích ¥10.500, Tiền nhà ¥85.000, Ăn ngoài ¥33.500, Mua sắm ¥9.000; nạp "Quỹ du lịch" ¥17.000 (⌈200.000 ÷ 12⌉ → bước ¥500), tiết kiệm tự do ¥39.000 (tổng 20 % = ¥56.000), phần dư ¥45.000. Tiết kiệm mạnh hạ Ăn ngoài về sàn 60 % = ¥20.500 (cắt ¥13.250), Mua sắm ¥5.500 (cắt ¥3.550), tổng tiết kiệm ¥117.500 ≥ mục tiêu 30 % (¥84.000).

### 9.4 D25b: 50/30/20 (phương án mặc định `rule_50_30_20`)

- Cơ sở = thu nhập kỳ đích (9.1). **Tiết kiệm mong muốn** = ⌈20 % thu nhập⌉ theo bước (không phình theo quỹ); quỹ, dự phòng, tiết kiệm tự do được chia trong phần này như 9.3 bước 8.
- **Nhu cầu** = cố định + thiết yếu theo 9.3 bước 1–2a (trung vị, giới hạn D25a, số đã chi). Không bao giờ bị cắt (trừ khi thu nhập không đủ cả nhu cầu: cắt dưới sàn như 9.3 bước 6, có ghi chú).
- **Sở thích** = linh hoạt + khoản đặc biệt. Thiếu thì chỉ cắt linh hoạt (sàn 0, sau đó tối thiểu một bước nếu có chi thật). Nhu cầu > 50 % ⇒ phần vượt lấy từ sở thích (nhu cầu + sở thích ≤ 80 %), ghi chú "Nhu cầu vượt 50 %…". Nhu cầu + sở thích < 80 % ⇒ phần dư vào tiết kiệm (không có "phần dư" riêng).
- `ratios` = nhu cầu / sở thích / tiết kiệm đạt được trên thu nhập (%, 1 chữ số), `carryoverPct` = tiền thừa kỳ trước / thu nhập.
- **Trả nợ** (D27): `debt` = Σ lần trả nợ đến hạn trong kỳ đích (gồm quá hạn chưa trả nếu kỳ đã bắt đầu). Xô 20 % = ⌈20 % thu nhập⌉; tiết kiệm mong muốn = max(0, xô 20 % − debt). Phần cắt cần = Σ điểm khởi đầu + khoản đặc biệt + debt + tiết kiệm mong muốn − thu nhập, chỉ cắt sở thích ⇒ debt > 20 % thì phần vượt lấy từ sở thích. `ratios.savingsPct` = (tiết kiệm đạt được + debt) / thu nhập, `ratios.debtPct` = debt / thu nhập. Biến thể khác: debt cộng vào khoản cam kết trước khi chia. Tổng: Σ hạn mức + khoản đặc biệt không danh mục + Σ nạp quỹ + tiết kiệm + khoản cam kết + debt = `totalAllocated` ≤ thu nhập.
- **Kỳ đích mặc định** (`defaultTargetPeriod`): kỳ chứa hôm nay, hoặc kỳ kế khi đã qua quá nửa; dùng chung cho phương án, kế hoạch tháng và thẻ gợi ý.

### 9.5 D25b: kỳ đang chạy và thay đổi vụn

- **Số đã chi** (#11): sàn của mỗi danh mục ≥ ⌈đã chi trong kỳ đích tới hôm nay⌉ theo bước (cố định: đúng số đã chi); dòng có `reason` "Kỳ này đã chi …".
- **Kỳ đích mặc định**: kỳ chứa hôm nay, trừ khi đã qua quá nửa (ngày đã qua tính cả hôm nay × 2 > số ngày kỳ) ⇒ kỳ kế. Áp dụng cho `planAllocation` không chỉ định kỳ và cho đánh giá tháng.
- **Giữ nguyên** (#27): sau làm tròn, dòng nào chênh với hạn mức hiện tại < 1 bước ⇒ dùng đúng hạn mức hiện tại (`unchanged = true`), nếu còn chỗ trong thu nhập và không thấp hơn sàn. Áp dụng trước bước "tối thiểu một bước".

### 9.6 D25b: khoản đặc biệt (kế hoạch tháng)

- Mỗi khoản là một hạn mức cố định bằng số tối đa người dùng nhập, không cắt, không làm tròn. Gắn danh mục ⇒ cộng vào hạn mức danh mục đó (`special`); không gắn ⇒ hạn mức của danh mục "Khoản đặc biệt tháng này".
- Nguồn: `fromWants` = min(khoản, max(0, thu nhập − nhu cầu − tiết kiệm mong muốn) còn lại theo thứ tự khoản); `fromSavings` = phần còn lại (ghi chú cảnh báo kèm % tiết kiệm còn lại). Thu nhập không đủ cả nhu cầu + khoản ⇒ giảm khoản từ cuối danh sách.
- Tổng: Σ hạn mức (gồm khoản gắn danh mục) + khoản không danh mục + Σ nạp quỹ + tiết kiệm + khoản cam kết khác = `totalAllocated` ≤ thu nhập.

### 9.7 D25b: áp dụng, nạp khi có tiền, tự bù

- **Chưa phân bổ hiện có** của kỳ đích = `remaining` của dòng Chưa phân bổ (`computeBudgetPeriod`), kẹp ≥ 0; kỳ chưa tạo = 0.
- **Áp dụng** (`previewApply` = lúc ghi): với mỗi quỹ, `đã nạp` = Σ goal_hold − goal_release ròng trong kỳ đích của movement khóa `advisor:…` (sau đảo). Mục tiêu < đã nạp ⇒ nhả phần chênh trước (tiền về Chưa phân bổ). Rồi theo thứ tự quỹ của phương án: nạp ngay = min(mục tiêu − đã nạp, Chưa phân bổ còn lại); phần thiếu = chờ "nạp khi có tiền". Quỹ không còn trong phương án ⇒ mục tiêu 0.
- **Nạp khi có tiền**: mỗi lần chạy tự động, với mỗi (kỳ hiện tại, quỹ) còn chờ: nạp min(chờ, Chưa phân bổ còn lại).
- **Tự bù** (`decideRebalance`): với danh mục của khoản chi vừa ghi/sửa đang vượt `over = −còn lại`:
  - không bù nếu `over < max(1 bước, ⌈5 % hạn mức điều chỉnh⌉)`, hoặc còn ≤ 2 ngày tới hết kỳ (tính cả hôm nay) và `over < 10 %` hạn mức;
  - "còn dư" của danh mục nguồn = còn lại − ⌈hạn mức × ngày còn lại ÷ số ngày kỳ⌉ (≥ 0);
  - lấy lần lượt: cùng nhóm (dư nhiều nhất trước) → linh hoạt → (chỉ khi danh mục vượt thuộc nhu cầu) nhu cầu khác; mỗi nguồn một movement `transfer` lý do "AI tự bù"; không đủ ⇒ bù phần có thể, ghi phần còn vượt. Không bao giờ dùng Chưa phân bổ hay quỹ.
- Ví dụ (test): Mua sắm vượt ¥5.000 khi Phí giao dịch có hạn mức ¥40.000 gần như chưa dùng, còn 12/30 ngày ⇒ chuyển ¥5.000 từ Phí giao dịch; vượt ¥100 ⇒ chỉ báo, không chuyển.

### 9.8 D25b: tiền thừa kỳ trước

- Chính sách hiệu lực khi chốt kỳ (tự động bật): `carry` ⇒ `return_unassigned`, trừ danh mục trong `keepCarryCategoryIds`.
- Khi chốt kỳ P: `fromLimits` = Σ max(0, còn lại) của danh mục có chính sách hiệu lực `return_unassigned` + max(0, Chưa phân bổ còn lại) — đi theo chuyển dư D6; `fromIncome` = max(0, thu nhập thực nhận của P − Σ hạn mức cơ bản của P − Σ chi vượt của P) — ghi một movement `adjustment` vào Chưa phân bổ kỳ kế (khóa `advisor:carryover:<P>`).
- `carryoverSavings` của phương án kỳ đích: kỳ trước đã chốt ⇒ Σ chuyển dư từ kỳ trước vào Chưa phân bổ kỳ đích + movement `advisor:carryover`; đã hết nhưng chưa chốt ⇒ `fromLimits + fromIncome` dự kiến (`carryoverProjected`); kỳ trước còn đang chạy ⇒ 0.
- Ví dụ (test): fixture, chốt kỳ 25/10–24/11 ⇒ Chưa phân bổ kỳ 25/11–24/12 tăng đúng Σ phần dư + (¥280.000 − Σ hạn mức cơ bản − Σ chi vượt); hạn mức điều chỉnh của mọi danh mục kỳ 25/11 không đổi.

