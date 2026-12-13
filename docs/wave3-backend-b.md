# Backend Đợt 3 (B): báo cáo, chia tiền, CSV, sao lưu

Phần này ghi các quyết định thực hiện không có sẵn trong hợp đồng. Tên hàm theo `docs/wave23-server-surface.md`.

## Báo cáo so sánh (`getComparisonReport`)

- `my_cost` ("Phần tôi thực sự chịu"): chi theo **ngày mua gốc**. Hoàn tiền đã liên kết (`refund_links`) trừ vào dòng gốc (liên kết cả giao dịch chia theo tỷ lệ các dòng); dòng được chia tiền thay bằng `myShareNet` của `computeSharedExpense`. Phần hoàn chưa liên kết giữ ở ngày hoàn (D13.4).
- `wallet` ("Biến động trong ví"): chi/hoàn trên tài khoản thanh khoản (`include_in_cashflow`, chưa lưu trữ), khoản nhận lại (`reimbursement_links`) trừ ở ngày nhận, và trả thẻ (chuyển từ ví sang thẻ) là nhóm `card_payment` kèm một hàng "Trả thẻ tín dụng". Chi bằng thẻ chỉ hiện khi trả thẻ.
- Bất biến kiểm trong test: với một bộ chia nằm trọn trong khoảng, `wallet − my_cost = Σ còn chờ nhận` (= `walletMovement + myShareNet + Σ outstanding = 0`).
- Kỳ lương dùng mốc đã lưu (D4c) qua `resolvePeriod`/`resolvePreviousPeriod`. `dataStart` = ngày giao dịch đầu tiên trong phạm vi tài khoản đang xem.
- `ReportRowVM` có thêm `transactionIds`, `refundTransactionIds`, `linkedOriginalIds`, `idsTruncated` (tối đa 200 id mỗi danh sách).

## Chia tiền / chi hộ (`sharing`)

- Chia theo **dòng tách** (UNIQUE `split_id`). Mọi thao tác ghi tính lại bằng `computeSharedExpense` ngay trong transaction; vi phạm bất biến thì ném `VALIDATION` và rollback.
- Gửi lại cùng nội dung cho cùng kết quả (`replayed: true`): `upsertCostShare` so sánh nội dung, liên kết dùng `on conflict do nothing` rồi cập nhật số tiền. `createPerson` trả người đã có khi trùng tên (không phân biệt hoa thường).
- `getCostShare({ transactionId, splitId? })`: giao dịch nhiều dòng được chia thì truyền `splitId`; chưa chia → `NOT_FOUND`.
- Kết quả action: `linkReimbursement`/`unlinkReimbursement` → `PeopleBalancesVM`; `linkRefund`/`unlinkRefund` → `RefundStatusVM`; `deleteCostShare` → `{ splitId }`.

## Xuất CSV và sao lưu

- `GET /api/export/transactions.csv?range&anchor|from&to&account&category&type&q&enc` (cùng tham số với trang Giao dịch, `enc=utf-8|utf-8-bom`, mặc định có BOM). Toàn bộ kết quả, không phân trang.
- `GET /api/backup`: JSON `so-tien-backup` v1, đọc trong một transaction. Hàng được xuất bằng SQL thô theo khóa chính, nên hai lần xuất cho cùng nội dung (trừ `exportedAt`). `settings.id` (số) xuất dạng chuỗi để mọi bản ghi có `id` chuỗi (yêu cầu của `parseBackup`).
- Khôi phục: `previewRestore` → `confirmRestore` (hai bước). **Server không lưu tệp giữa hai bước** (serverless), nên `confirmRestoreInputSchema` có thêm `content?` (client gửi lại tệp; server băm lại và đối chiếu `fileSha256`). Không gửi thì dùng bản đệm 15 phút của bước xem trước, hết hạn → `CONFLICT`.
- `previewToken` = băm(`fileSha256` + trạng thái hiện tại): dữ liệu đổi sau xem trước → `CONFLICT`.
- Ghi đè trong **một** `withWriteTransaction`: mở `ledger_reset_guard`, xóa theo thứ tự con → cha (bóc lá của khóa ngoại tự tham chiếu: phí chuyển, reversal, chuỗi luật định kỳ), chèn cha → con, đóng guard, ghi `restore_runs`. Lỗi bất kỳ ⇒ rollback toàn bộ.
- Bảng, cột và tham chiếu chéo lấy từ schema Drizzle (hằng) nên không có SQL do người dùng điều khiển; giá trị luôn là tham số.
- `next.config.ts`: `experimental.serverActions.bodySizeLimit = "12mb"` (mặc định 1 MB không đủ cho tệp sao lưu). Giới hạn thật là 10 MB (`MAX_RESTORE_BYTES`).

## Chưa làm / lưu ý

- `src/server/repo/reset.ts` (`deleteBusinessData`, dùng bởi `seed --reset`) chưa biết các bảng Đợt 2/3. `wipeBusinessData` trong `repo/backup.ts` xóa đủ mọi bảng nghiệp vụ và có thể thay thế khi cần.
- `updateTransaction` (Đợt 1) xóa rồi tạo lại dòng tách, nên cascade làm mất `cost_shares` của giao dịch đó và đặt `refund_links.original_split_id = NULL`. Cần chặn hoặc giữ id dòng tách khi sửa giao dịch đã chia tiền.
- Chưa có dữ liệu mẫu chia tiền trong `seed` (tránh va chạm với `reset.ts` ở trên).
