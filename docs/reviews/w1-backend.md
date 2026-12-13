# Kiểm định độc lập vòng 2: backend Đợt 1

- Người kiểm: worker kiểm định độc lập (Claude Opus 5.5), task `task_bd4a447890f1`.
- Ngày: 2026-12-13. Mã nguồn: `develop` tại `a7659ab` (backend thật `0a966bc`).
- Phạm vi: đọc code (không chỉ chạy test) trong:
  - `src/domain/{transactions,budget,cashflow,spending}`;
  - `src/server/repo/**` (gồm `views/*`), `src/server/queries/**`, `src/server/actions/**`, `src/server/action-support.ts`, `src/server/action-utils.ts`;
  - `scripts/seed.ts`, `scripts/lib/seed-guard.ts`;
  - migration `0003`–`0005`.
- Đối chiếu: spec mục 4 và 7; D4–D7, D6a, D13; `docs/contracts.md`, `docs/calculation-rules.md`.

## Tóm tắt

Phần lõi nghiệp vụ đúng: sổ cái ngân sách, chốt kỳ, đảo, cờ xem lại, thẻ/PASMO, "Còn tiêu được", dự báo cuối ngày. Ghi nguyên tử. Idempotency dựa trên ràng buộc DB và chịu được gửi song song, kể cả từ nhiều client trên cùng một file DB. Bộ nghiệm thu: 55/56 (test còn đỏ là mã `ARCHIVED`, đã được phân xử).

Các vấn đề đáng kể nhất:

- Bộ lọc "Kỳ lương" lệch khỏi kỳ đã lưu ngay sau khi đổi ngày lương (BE-1).
- Kỳ chuyển tiếp ngắn vẫn nhận nguyên hạn mức của cả kỳ, cần một quyết định (BE-2).
- Mỗi request nạp **toàn bộ** DB (BE-3).
- Giao dịch ghi có rất nhiều round-trip trong khi Vercel chưa đặt region gần Turso (BE-4).

| Mức      | Số lỗi | Mã                     |
| -------- | ------ | ---------------------- |
| critical | 0      |                        |
| high     | 0      |                        |
| medium   | 4      | BE-1, BE-2, BE-3, BE-4 |
| low      | 5      | BE-5 … BE-9            |

## Lệnh đã chạy

| Lệnh                                                              | Kết quả                                                                                                        |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`, `pnpm typecheck`                                     | đạt                                                                                                            |
| `pnpm test`                                                       | 34 file: 550 đạt, 5 "expected fail" (test tái hiện của vòng này), 1 bỏ qua (đo hiệu năng, cần `REVIEW_PERF=1`) |
| `pnpm test:acceptance`                                            | 55/56. Kịch bản 9 đã sửa kỳ vọng theo phân xử; kịch bản 12 (`ARCHIVED`) chờ backend sửa                        |
| `REVIEW_PERF=1 pnpm vitest run tests/review/backend-perf.test.ts` | bảng ở BE-3                                                                                                    |
| Test căng tạm thời: 5 client, 200 lần ghi song song + đọc xen kẽ  | đạt, không lỗi, không trùng, có reconnect sau `SQLITE_BUSY`                                                    |

### Test trong `tests/review/**` (vòng này)

- `backend-business.test.ts`: BE-1, BE-5, BE-6 (`it.fails`); BE-2 (ghi lại hành vi hiện tại); các ca đạt: dryRun rollback thật (advance vào kỳ chưa tạo, chốt kỳ), đảo advance rồi đảo lần hai/đảo reversal → `CONFLICT`, chuyển giữa hai tài khoản thanh khoản trong tương lai không đổi "Còn tiêu được", trả thẻ thì có giảm.
- `backend-concurrency.test.ts` (đạt):
  - nguyên tử khi lỗi xảy ra **sau** khi đã chèn giao dịch;
  - 30 ghi khác khóa và 10 ghi cùng khóa song song;
  - 3 client trên cùng một file DB (mô phỏng 3 instance) ghi xen kẽ: 24 chi, 6 advance cùng khóa, 6 chuyển có phí, kèm 12 lần đọc. Test kiểm có reconnect thật;
  - migration `0003`–`0005` chạy trên DB đã có dữ liệu.
- `backend-perf.test.ts`: script đo, bỏ qua trong `pnpm test`.
- `tests/review/support/backend-mocks.ts`: mock cổng chủ sở hữu, `getDb` (round-robin nhiều client) và `next/cache`.

---

## Lỗi

### BE-1 · medium · Sau khi đổi ngày lương, bộ lọc "Kỳ lương" (Tổng quan, Giao dịch, Dòng tiền) tính theo lịch mới thay vì kỳ đã lưu

- File: `src/server/repo/views/overview.ts:20`, `src/server/repo/views/cashflow.ts:44`, `src/server/repo/views/entities.ts:110` (`{ payDay: ds.settings.payDay }`); `src/server/repo/settings.ts:153` (`changePaySchedule` ghi ngay `settings.payDay`/`budgetMode` mới).
- Hành vi quan sát được: hôm nay 13/12, kỳ đã lưu `[25/11, 25/12)`. Đổi ngày lương 25 → 10 (lịch mới chỉ áp dụng từ 25/12, D4), rồi:
  - `getOverview().budget.period` = `[25/11, 25/12)` (đúng), nhưng `filter.range` = **`[10/12, 10/01)`**. Khối "Chi tiêu kỳ này", so sánh kỳ trước, chuỗi thực tế và thu trong kỳ đều tính trên một khoảng không phải kỳ nào cả.
  - `listTransactions({})` và `getCashflow().historyRange` cũng lệch theo cách đó.
  - Đổi `budgetMode` cũng vậy: `defaultTimeFilter` chuyển ngay sang "Tháng".

  Spec mục 4 và D4 yêu cầu "giữ mốc của kỳ đã tạo… Mở lại kỳ cũ thì kỳ đó hiển thị đúng mốc đã lưu"; D4a yêu cầu đơn vị mặc định theo chế độ của kỳ.

- Kết quả mong đợi: bộ lọc `payPeriod` với neo D dùng kỳ đã lưu chứa D, hoặc kỳ dự kiến theo `scheduleFor(schedules, D)` nếu chưa lưu, giống `resolvePeriod` mà khối ngân sách đang dùng.
- Tái hiện: `pnpm vitest run tests/review/backend-business.test.ts -t BE-1`.
- Đề xuất sửa: trong views, thay `resolveTimeFilter(…, { payDay: settings.payDay })` cho `kind: "payPeriod"` bằng `resolvePeriod(ds, anchor).shape`, kể cả khi dịch kỳ trước/sau (`shiftTimeFilter` → `resolvePreviousPeriod`/`resolveNextPeriod`). Mặc định đơn vị lấy theo `mode` của kỳ chứa hôm nay, không theo `settings.budgetMode`.

### BE-2 · medium (cần quyết định) · Kỳ chuyển tiếp rất ngắn vẫn nhận nguyên hạn mức mặc định của cả kỳ

- File: `src/domain/budget/periods.ts:61` (`nextPeriodAfter`), `src/server/repo/periods.ts:145` (`seedDefaultAllocations` cho mọi kỳ mới).
- Hành vi quan sát được: đổi ngày lương 25 → 26 sinh kỳ chuyển tiếp **1 ngày** `[25/12, 26/12)` (D4: "từ hết kỳ cũ đến mốc đầu tiên của lịch mới"). Theo D6a, kỳ này được sinh `base` Ăn ngoài 30.000 như một kỳ đủ tháng. Tổng ngân sách trong khoảng thời gian đó vì vậy bị cộng thêm gần một kỳ. Ngược lại, đổi 25 → 24 cho kỳ chuyển tiếp dài 30 ngày cộng thêm. Từng quyết định riêng lẻ đều làm đúng, nhưng gộp lại thì ra số tiền ngân sách sai.
- Kết quả mong đợi: chưa có quyết định. Ba phương án:
  - (a) tỷ lệ theo số ngày (chia nguyên, phần dư vào danh mục cuối, D3);
  - (b) kỳ chuyển tiếp ngắn hơn N ngày được gộp vào kỳ kế, tức kỳ đầu theo lịch mới bắt đầu luôn ở hết kỳ cũ;
  - (c) không tự sinh hạn mức cho kỳ chuyển tiếp mà hiện "Thiết lập ngân sách" để người dùng nhập.
- Tái hiện: `pnpm vitest run tests/review/backend-business.test.ts -t BE-2` (test ghi lại hành vi hiện tại).
- Đề xuất: điều phối chọn phương án và ghi vào `docs/decisions.md` (bổ sung D4/D6a). Phương án (b) đơn giản và ít bất ngờ nhất cho người dùng.

### BE-3 · medium · Mỗi query và mỗi action nạp toàn bộ dữ liệu; thời gian tăng tuyến tính theo số giao dịch

- File: `src/server/repo/views/dataset.ts:73-105` (`loadDataSet`: 13 câu `SELECT` không có `WHERE`, gồm mọi `transactions` và `transaction_splits`); mọi query trong `src/server/queries/*`; kết quả action dựng lại bằng `loadDataSet` sau khi ghi (`src/server/actions/transactions.ts:34`, `budget.ts` `movementResult`, `planned.ts`, `accounts.ts`, `categories.ts`, `settings.ts`). `getTransaction(id)` cũng nạp toàn bộ để lấy một dòng.
- Hành vi quan sát được (đo bằng `tests/review/backend-perf.test.ts`, DB file local, trung vị 5 lần):

  | Thao tác                                                 | 2.000 giao dịch | 20.000 giao dịch | Câu lệnh SQL |
  | -------------------------------------------------------- | --------------- | ---------------- | ------------ |
  | `getOverview()`                                          | 36 ms           | 256 ms           | 13           |
  | `getBudgetPeriod()`                                      | 27 ms           | 258 ms           | 13           |
  | `getCashflow()`                                          | 27 ms           | 253 ms           | 13           |
  | `getAccounts()`                                          | 27 ms           | 256 ms           | 13           |
  | `listTransactions({})`                                   | 27 ms           | 249 ms           | 13           |
  | `getTransaction(id)`                                     | 26 ms           | 237 ms           | 13           |
  | `createTransaction`                                      | 28 ms           | 250 ms           | 23           |
  | `transferBudget`                                         | 34 ms           | 289 ms           | 55           |
  | `advanceBudget`                                          | 34 ms           | 269 ms           | 54           |
  | Dữ liệu kéo về mỗi request (giao dịch + dòng tách, JSON) | 0,9 MB          | **8,6 MB**       |              |

  20.000 giao dịch là khoảng 5–10 năm dùng thật. Ở local mỗi trang mất khoảng 250 ms CPU. Trên Vercel + Turso, mỗi lần mở trang kéo khoảng 8–9 MB qua mạng rồi dựng lại bằng JS, và các trang dùng nhiều query (layout + page) nhân con số này lên.

- Kết quả mong đợi: chi phí một request không tăng theo toàn bộ lịch sử. Spec mục 7 yêu cầu luồng chính chạy được trên mobile.
- Đề xuất sửa (theo thứ tự lợi ích/công sức):
  1. Số dư tài khoản: `SUM` theo tài khoản bằng SQL thay vì nạp mọi giao dịch.
  2. `listTransactions`: lọc ngày/tài khoản/loại và `LIMIT/OFFSET` trong SQL; lọc danh mục bằng `EXISTS` trên `transaction_splits`. `getTransaction`: truy vấn theo id (`transactionsRepo.getTransaction` đã có).
  3. Ngân sách/chi tiêu: chỉ nạp giao dịch trong các khoảng cần (kỳ đang xem, kỳ trước, kỳ kế), có sẵn `loadLedger({ range })`.
  4. Dòng tiền: chỉ giao dịch ≥ đầu khoảng lịch sử, cộng số dư đầu kỳ tính bằng SQL.
  5. Kết quả action: dựng từ dữ liệu đã có trong transaction thay vì `loadDataSet` lần nữa.

### BE-4 · medium · Giao dịch ghi có nhiều round-trip, Vercel chưa đặt region gần Turso: rủi ro chậm và giữ khóa ghi lâu

- File:
  - `src/server/actions/budget.ts` (`snapshotSides`/`effects` gọi `computePeriodBudget` nhiều lần **bên trong** transaction ghi);
  - `src/server/repo/budget.ts` (`createBudgetTransfer`/`createAdvance` tính lại kỳ sau khi ghi);
  - `src/server/repo/transactions.ts:49-69` (`draftContext` đọc mọi tài khoản/danh mục trong transaction);
  - không có `vercel.json` hay `preferredRegion`; `docs/deploy.md` không nhắc region.
- Hành vi quan sát được: số câu lệnh mỗi thao tác ghi (BE-3) là `transferBudget` 55, `advanceBudget` 54, `createTransaction` khoảng 10 trong transaction cộng 13 sau đó. Với Turso remote, giao dịch tương tác (`client.transaction()` qua HTTP/ws) đi một round-trip cho mỗi câu lệnh, và khóa ghi của DB bị giữ suốt thời gian đó.
  - Vercel mặc định chạy function ở `iad1` (Washington), còn `docs/deploy.md` tạo Turso ở `nrt` (Tokyo). Mỗi round-trip vì vậy cỡ 150 ms, tức **55 × 150 ms ≈ 8 giây** giữ khóa cho một lần chuyển ngân sách.
  - Turso giới hạn thời lượng giao dịch tương tác (cần kiểm con số hiện hành). Mọi thao tác ghi khác bị xếp hàng sau.
  - Hàng đợi trong `withWriteTransaction` chỉ có tác dụng trong một instance; giữa các instance chỉ còn cơ chế thử lại (BE-8).
  - Cùng region (`hnd1` ↔ `nrt`, vài ms) thì không đáng kể.
- Kết quả mong đợi: thao tác ghi xong trong khoảng 1 giây trên Turso, và transaction không bị server hủy giữa chừng.
- Tái hiện: chạy `backend-perf.test.ts` để lấy số câu lệnh. Muốn đo thật thì deploy preview trỏ `so-tien-dev` rồi gọi `transferBudget`.
- Đề xuất sửa:
  1. Đặt region function gần Turso: `vercel.json` `{ "regions": ["hnd1"] }`, hoặc `export const preferredRegion = "hnd1"`. Ghi bước này vào `docs/deploy.md`.
  2. Giảm câu lệnh trong transaction: nạp một lần dữ liệu của các kỳ bị chạm (allocations, movements, ledger theo khoảng), rồi tính `before`/`after` bằng `computeBudgetPeriod` trong bộ nhớ (cộng movement mới vào danh sách) thay vì đọc lại DB.
  3. Khi có Turso dev, đo thật và ghi vào `docs/deploy.md`.

### BE-5 · low · Dùng lại `idempotencyKey` cho một thao tác KHÁC thì nhận kết quả "replayed" của thao tác cũ

- File: `src/server/repo/budget.ts:198` (`insertMovement` tra theo khóa mà không so `kind`/các phía; `reverseMovement` thì có so), `src/server/repo/transactions.ts:185-199`.
- Hành vi quan sát được: `transferBudget` với khóa K, sau đó `advanceBudget` với cùng K, trả `ok, replayed: true` kèm `movement.kind = "transfer"`. UI sẽ tưởng đã ứng 4.000. Tương tự `createTransaction(K)` rồi `createTransfer(K)` trả giao dịch chi cũ. Chỉ xảy ra khi client dùng lại khóa (lỗi client), nhưng server nên chặn thay vì báo thành công.
- Kết quả mong đợi: `CONFLICT` "Khóa gửi lại đã được dùng cho thao tác khác" khi loại hoặc nội dung chính (`kind`, kỳ, danh mục, số tiền; với giao dịch là `type`, `amount`, tài khoản) khác bản gốc.
- Tái hiện: `pnpm vitest run tests/review/backend-business.test.ts -t BE-5`.
- Đề xuất sửa: khi tìm được bản ghi theo khóa, so các trường chính; khác thì ném `CONFLICT` (giống nhánh `reverseMovement`).

### BE-6 · low · Gửi lại sau khi trạng thái đã đổi thì báo lỗi thay vì trả kết quả gốc

- File: `src/server/repo/transactions.ts:171` (`assertValidTransactionDraft` chạy **trước** khi tra khóa), `src/server/repo/budget.ts:269` (`assertOpen` chạy trước `insertMovement`).
- Hành vi quan sát được: tạo chi bằng khóa K, lưu trữ tài khoản, gửi lại K → `VALIDATION` "Tài khoản đã lưu trữ". Chuyển ngân sách bằng K, chốt kỳ, gửi lại K → `PERIOD_CLOSED`. Contracts §3 nói "gửi lại cùng `idempotencyKey` → trả kết quả gốc". Retry tự động sau một lần timeout mạng sẽ hiện lỗi khó hiểu dù thao tác đã thành công.
- Kết quả mong đợi: `ok, replayed: true` với bản gốc.
- Tái hiện: `pnpm vitest run tests/review/backend-business.test.ts -t BE-6`.
- Đề xuất sửa: tra khóa trước (`SELECT … WHERE idempotency_key = ?` trong cùng transaction), có rồi thì trả luôn bản gốc; chưa có mới kiểm hợp lệ và chèn. UNIQUE vẫn là chốt chặn cho ca song song.

### BE-7 · low · Kết quả action được dựng sau khi commit, ngoài transaction

- File: `src/server/actions/transactions.ts:34-39`, `:98`; `src/server/actions/budget.ts` (`movementResult`); `planned.ts`, `accounts.ts`, `categories.ts`, `settings.ts` (`currentSettings`).
- Hành vi quan sát được: sau khi `withWriteTransaction` commit, action gọi `loadDataSet` lần nữa để dựng VM.
  - Nếu bước này lỗi (mạng tới Turso, timeout), action trả `INTERNAL` "Đã có lỗi" dù dữ liệu **đã ghi**. Người dùng dễ nhập lại bằng một form mới, tức khóa mới, nên bị trùng.
  - VM trả về có thể chứa thay đổi của request khác xen giữa.
  - Đây cũng là một nửa chi phí ở BE-3.
- Kết quả mong đợi: lỗi sau commit không bị báo là thất bại.
- Đề xuất sửa: dựng kết quả từ dữ liệu đọc trong transaction. Hoặc bọc bước dựng VM: nếu lỗi thì vẫn trả `ok` với dữ liệu tối thiểu (id), kèm cảnh báo để UI tải lại.

### BE-8 · low · Hết lượt thử lại khi DB bận (khoảng 1,1 giây) thì trả `INTERNAL` chung chung

- File: `src/server/repo/executor.ts:84` (`retries ?? 8`), `:106` (backoff 10 → 250 ms).
- Hành vi quan sát được: tổng thời gian chờ của 8 lần thử là khoảng 1,1 giây. Nếu một tiến trình khác giữ khóa ghi lâu hơn (migration, `db:seed --reset`, hoặc transaction remote chậm ở BE-4), action trả `INTERNAL` "Đã có lỗi, vui lòng thử lại." và log lỗi đầy đủ. Trong các thử nghiệm (3 và 5 client, 200 lần ghi) chưa gặp ca hết lượt.
- Đề xuất sửa: với file local, đặt `PRAGMA busy_timeout` (ví dụ 5000) ở `createDb` để SQLite tự chờ. Khi hết lượt, trả mã có nghĩa (`CONFLICT`, "Dữ liệu đang bận, thử lại sau giây lát") thay vì `INTERNAL`.

### BE-9 · low · Snapshot lúc chốt không hiện ở VM nào; `diffSnapshot` không được dùng

- File: `src/domain/budget/close.ts:157` (`diffSnapshot` không có nơi gọi), `src/server/repo/views/budget.ts` (kỳ đã chốt hiển thị số liệu sống, đúng `docs/calculation-rules.md`).
- Hành vi quan sát được: sau khi sửa giao dịch trong kỳ đã chốt, trang Ngân sách của kỳ đó hiện số liệu sống (ví dụ đã chi 27.000) cùng cờ xem lại. Nhưng `BudgetPeriodVM` không có số liệu lúc chốt (25.000) hay danh sách chênh lệch, nên UI không cho người dùng thấy "lúc chốt X, hiện tại Y" để bù bằng điều chỉnh (D6). Snapshot chỉ đọc được qua `closePeriod` gọi lại.
- Đề xuất sửa: thêm `closing.snapshotDiff` (từ `diffSnapshot`) vào `BudgetPeriodVM` cho kỳ đã chốt, cập nhật contracts.

---

## Đã kiểm và đạt

Nghiệp vụ (spec mục 4; D4–D7, D6a):

- `computeBudgetPeriod` là nguồn tính duy nhất (dashboard, trang ngân sách, cảnh báo, chốt kỳ, snapshot). Công thức đúng D6. Reversal trừ đúng cột của bản gốc. Adjustment phía nguồn là điều chỉnh âm.
- Chốt kỳ:
  - chỉ chuyển `remaining > 0` theo `carry` / `return_unassigned` / `to_goal`; quỹ Chưa phân bổ dư thì sang Chưa phân bổ kỳ kế;
  - `remaining < 0` được liệt kê, không tự chuyển;
  - snapshot là trạng thái sau khi chuyển dư;
  - chốt lại chỉ chạy lại chuyển dư từ snapshot, và khóa `rollover:<kỳ>:<danh mục>` cùng UNIQUE chặn bản trùng;
  - kỳ kế được tạo kèm hạn mức mặc định;
  - chuyển dư vào kỳ kế đã chốt thì sinh cờ.
- Đảo: chép nguyên các phía và số tiền (có trigger kiểm). Đảo lần hai → `CONFLICT`. Đảo một reversal → `CONFLICT`. Chạm kỳ đã chốt → cờ xem lại.
- Cờ xem lại sinh cho mọi kỳ đã chốt chứa ngày cũ hoặc ngày mới khi tạo/sửa/xóa giao dịch, và khi điều chỉnh/đảo movement. Snapshot và rollover không đổi (trigger chỉ thêm).
- Kỳ: query không tạo kỳ (D6a). Đổi lịch ghi `effective_from` = hết kỳ cuối đã tạo, có kỳ chuyển tiếp. Kỳ đã tạo giữ mốc. Ứng vào kỳ tương lai tạo kỳ (và các kỳ trung gian) kèm hạn mức mặc định.
- Giao dịch:
  - kiểm D5 đầy đủ ở tầng ghi: tổng dòng tách, loại danh mục, tài khoản nguồn ≠ đích, phí chỉ cho transfer, ngày ≥ ngày số dư đầu, mục đã lưu trữ;
  - phí là expense riêng, tạo và xóa mềm cùng transaction;
  - sửa transfer thì thay phí;
  - xóa mềm thì bỏ khớp kế hoạch.
- Thẻ/PASMO: quẹt thẻ là chi trên thẻ (không thanh khoản), trả thẻ là transfer làm giảm thanh khoản đúng ngày; chuyển tương lai giữa hai tài khoản thanh khoản không đổi "Còn tiêu được".
- "Còn tiêu được":
  - thanh khoản + thu `confirmed` − chi `planned` trong `[hôm nay, ngày lương kế)` − dự phòng;
  - khoản quá hạn tính vào hôm nay và gắn cờ;
  - matched/cancelled bị loại;
  - giao dịch thật ghi trước cho ngày tương lai được tính;
  - các dòng cấu thành cộng đúng;
  - thiếu hụt có ngày đầu tiên âm và các khoản gây ra.
- Dự báo: số dư cuối ngày, mỗi ngày một điểm, có điểm thấp nhất, các mốc đến hạn và mốc ngày lương.

Nguyên tử và đồng thời:

- Mọi thao tác ghi đi qua `withWriteTransaction` (đã grep: không có `insert`/`update`/`delete` ngoài transaction trong actions, queries, views). Lỗi ở bất kỳ bước nào thì rollback toàn bộ: đã thử lỗi xảy ra **sau** khi chèn giao dịch và dòng tách.
- Idempotency dựa trên UNIQUE + `ON CONFLICT DO NOTHING` rồi đọc lại bản gốc trong cùng transaction, không kiểu "kiểm rồi mới chèn". `completeOnboarding` giành quyền nguyên tử bằng `UPDATE … WHERE onboarding_completed = 0`.
- Gửi song song cùng khóa:
  - một client: 10 lần → 1 bản ghi;
  - 3 client trên cùng file DB: 6 lần advance → 1 movement, B còn 26.000;
  - 36 lần ghi xen kẽ với 12 lần đọc: không lỗi;
  - test căng 5 client với 200 lần ghi cũng đạt;
  - đã xác nhận có `SQLITE_BUSY` thật được xử lý bằng reconnect + thử lại;
  - `reconnect()` chỉ chạy với `protocol === "file"`, và các thao tác libsql local là đồng bộ nên không cắt ngang câu đọc đang chạy.
- dryRun (`transferBudget`, `advanceBudget`, `closePeriod`) chạy trong transaction thật rồi ném `DryRunRollback`: không tạo kỳ, không ghi movement, không chốt kỳ (đã kiểm).
- Migration `0003` (dựng lại bảng) chạy trên DB đã có dữ liệu: số bản ghi mọi bảng giữ nguyên, `PRAGMA foreign_key_check` sạch. Migrator của libsql tắt FK trước `BEGIN`, cả local lẫn remote (`executeHranaBatch(…, disableForeignKeys=true)`).
- Trigger `0004`: sổ cái/snapshot chỉ thêm, dòng tách chỉ cho thu/chi/hoàn và đúng loại danh mục, phí chỉ trỏ transfer, ngân sách chỉ cho danh mục chi, advance từ kỳ sau, reversal đúng số tiền. Reset dev mở khóa bằng `ledger_reset_guard` trong cùng transaction.

Bảo mật:

- Mọi export trong `actions/*` gọi `requireOwnerForAction()` trước `parseInput` và trước mọi `getDb()`; mọi query gọi `requireOwner()` trước. Kịch bản nghiệm thu 13 (36 test) và `tests/auth/static-guards.test.ts` đều đạt.
- Truy vấn chỉ qua Drizzle (tham số hóa). Không có `sql.raw` hay template `sql\`` trong `src/server`và`src/domain`. Tìm kiếm `q` lọc trong JS.
- Lỗi: `AppError`/`DomainError` giữ mã và câu tiếng Việt; lỗi lạ → `INTERNAL` "Đã có lỗi, vui lòng thử lại." (không lộ SQL hay stack ra client; chỉ ghi `console.error` phía server).
- `revalidatePath("/", "layout")` sau mọi thao tác ghi (dryRun thì không; thiết lập kỳ chỉ khi có tạo mới).
- Seed: từ chối production và URL chứa `prod`; DB remote cần cả `--allow-remote-dev` lẫn `SEED_CONFIRM=dev`; URL được che token khi in log; reset chạy trong một transaction.
