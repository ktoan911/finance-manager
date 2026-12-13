# Kiểm định độc lập vòng 6: backend Đợt 3 (B) và D18 (đơn vị tiền)

- Người kiểm: worker kiểm định độc lập (Claude Opus 5.5), task `task_b1963ccb7111`, `develop` tại `e0e2ed9`.
- Phạm vi:
  - `src/server/{queries,actions,repo}/{reports,sharing,backup*,currency,settings}*`;
  - `src/app/api/{export,backup}/**`;
  - migration `0008`–`0010`.
- Test:
  - `tests/review/currency-review.test.ts`: 3 đạt, 2 `it.fails`. Mỗi `it.fails` đã được chạy thử ở dạng `it` để chắc nó fail đúng lý do.
  - Bộ có sẵn đã bao phủ tốt idempotency, gửi song song, dryRun, bom nén, round-trip sao lưu: `tests/integration/currency-change.test.ts`, `backup-gzip.test.ts`, `wave3-backend.test.ts`.

| Mức      | Số lỗi | Mã         |
| -------- | ------ | ---------- |
| critical | 0      |            |
| high     | 0      |            |
| medium   | 2      | R6-1, R6-2 |
| low      | 2      | R6-3, R6-4 |

## Lỗi

### R6-1 · medium · Quy đổi theo nhóm dồn phần chênh vào phần tử cuối, làm phần tử đó âm và chặn cả lần đổi đơn vị

- File:
  - `src/domain/money.ts:296-309` (`convertGroupHalfEven`: `converted[last] += diff`);
  - dùng ở `src/server/repo/currency.ts` cho dòng tách, hạn mức cơ bản theo kỳ và chia tiền.
- Quan sát:
  - `convertGroupHalfEven([2.000.000, 1.500.000, 85.000, 0], 1, 170)` cho ra `[11765, 8824, 500, −1]`. Các phần tử trước làm tròn lên (half-even), tổng mục tiêu làm tròn xuống, nên phần chênh −1 dồn vào phần tử cuối đang là 0.
  - Với hạn mức cơ bản VND có một danh mục để 0 ₫, đổi VND → JPY (÷170) bị CHECK `budget_allocations_amount` chặn. Action trả `INTERNAL` "Đã có lỗi", không đổi được đơn vị (dữ liệu được rollback nên vẫn toàn vẹn).
  - Với dòng tách, cùng hiện tượng làm dòng cuối ≤ 0. Lần đổi bị chặn bằng thông báo sai lý do ("số tiền sẽ thành 0… kiểm tra tỷ giá") dù từng số tiền đều đổi được.
- Tái hiện: `pnpm vitest run tests/review/currency-review.test.ts -t R6-1`.
- Đề xuất: phân phần chênh theo **phần dư lớn nhất** (largest remainder: cộng/trừ 1 vào các phần tử có phần lẻ gần mốc nhất). Nếu muốn giữ "dồn vào cuối" (D18), thì dồn vào phần tử **lớn nhất** hoặc phần tử cuối có giá trị > |diff|. Thêm test thuộc tính: với mọi nhóm số không âm và mọi tỷ giá, kết quả không âm và tổng đúng.

### R6-2 · medium · Sau khi quy đổi, số giữ của quỹ có thể âm (chi bằng quỹ lớn hơn số đã nạp)

- File: `src/server/repo/currency.ts:96` (`goal_spendings` quy đổi từng dòng) và `:91` (`budget_movements` gồm `goal_hold`/`goal_release`), độc lập với nhau.
- Quan sát: nạp quỹ 1.000 ₫, chi bằng quỹ 255 + 255 + 255 + 235 ₫ (số giữ 0). Đổi ÷170: nạp thành 6, các khoản chi thành 2 + 2 + 2 + 1 = 7, nên **số giữ = −1**. Bất biến "chi bằng quỹ không vượt số đang giữ" (`assertWithinHeld`) bị phá. Rút quỹ (`goal_release`) gặp lỗi tương tự.
- Tái hiện: `-t R6-2`.
- Đề xuất: quy đổi theo nhóm từng quỹ (vào = hold + rollover; ra = release + chi bằng quỹ), giữ `số giữ mới = convert(số giữ cũ)`, dồn phần chênh vào khoản ra lớn nhất. Hoặc sau khi quy đổi, kiểm mọi quỹ có `held ≥ 0` và trả `VALIDATION` rõ ràng.

### R6-3 · low · Xuất CSV không stream, nên vượt giới hạn phản hồi 4,5 MB của Vercel khi dữ liệu lớn

- File: `src/app/api/export/transactions.csv/route.ts:21` (`new Response(result.body)` với chuỗi đầy đủ). Route `backup` thì đã stream (D17).
- Quan sát: mỗi dòng CSV khoảng 100–150 byte, nên xuất "toàn bộ" khoảng 30–40 nghìn giao dịch sẽ vượt 4,5 MB. Lúc đó Vercel trả lỗi thay cho tệp.
- Đề xuất: dùng lại `streamBytes` của route backup, hoặc trả `ReadableStream` sinh từng khối dòng.

### R6-4 · low · Khi mở, `ledger_reset_guard` cho UPDATE mọi cột của sổ cái chỉ-thêm

- File: `drizzle/0010_currency.sql:47-55` (`WHEN NOT EXISTS (SELECT 1 FROM ledger_reset_guard)` áp cho mọi `UPDATE`).
- Quan sát: mọi nơi mở guard (`currency.ts`, `backup.ts`, `reset.ts`) đều làm trong một transaction ghi và đóng ngay; lỗi thì rollback cả dòng guard. Tôi không tìm thấy đường ghi ngoài luồng. Nhưng trong cửa sổ đó, trigger không giới hạn cột, nên một bug sau này có thể sửa `kind`, phía kỳ/danh mục hay `reverses_movement_id`.
- Đề xuất: chỉ cho UPDATE khi `OLD.kind = NEW.kind`, các cột phía/kỳ/danh mục không đổi và `reverses_movement_id` không đổi (trigger `BEFORE UPDATE OF …` cho các cột ngoài `amount`). Tương tự cho `period_snapshots`.

## Đã kiểm và đạt

- **Phủ cột tiền:** so `currency.ts` với mọi cột `integer` của `schema.ts`, `planning-schema.ts`, `import-schema.ts` (45 bảng). Mọi cột tiền đều được quy đổi:
  - `settings.reserve_amount`, `accounts.opening_balance`, `goals.target_amount`, `categories.default_limit`, `planned_items`, `budget_movements`, `budget_allocations`;
  - snapshot (cột thành phần, rồi tính lại `adjusted_limit`/`remaining`);
  - `transactions` + `transaction_splits` (giữ Σ = số tiền);
  - `recurring_rules`, `recurrence_exceptions.override_amount`, `card_statements.closed_obligation`, `card_payment_allocations`, `goal_spendings`;
  - mẫu áp dụng (`budget_template_*`), `period_reflections.savings_target`, `import_rows`, `alert_events`, `alert_thresholds` (chỉ loại số tiền);
  - `cost_shares` + `cost_share_participants` (giữ phần tôi + mọi người = tổng = dòng tách), `reimbursement_links`, `refund_links`, `reconciliations` (tính lại chênh);
  - JSON `budget_method_configs.params` (`envelopes[].limit`, `funds[].amount`, đúng các trường tiền của schema Zod).

  Bảng không quy đổi đều không chứa tiền: `budget_periods`, `card_schedules`, `people`, `recurring_occurrences`, `planned_match_events`, `import_batches/profiles`, `category_rules`…

- **Khứ hồi:** JPY → VND (×170) rồi VND → JPY (÷170) trả về đúng mọi số tiền giao dịch (test). Số dương bị làm tròn về 0 bị chặn bằng `VALIDATION` trước khi ghi. Vượt ±1e12 bị chặn. Phép làm tròn dùng BigInt nên không mất chính xác với tỷ giá lớn.
- **Một transaction:** idempotent theo khóa (cùng khóa khác nội dung → `CONFLICT`); dryRun không ghi; kỳ đã chốt nhận cờ xem lại; lịch sử ghi vào `currency_changes`.
- **Sổ cái chỉ-thêm:** guard chỉ được mở trong transaction ghi của đổi đơn vị, khôi phục và reset dev, rồi đóng ngay. Test có sẵn xác nhận ngoài các luồng đó vẫn chặn `UPDATE`/`DELETE`.
- **Sao lưu và khôi phục:**
  - một transaction, kiểm lại token và khóa **bên trong** transaction; gửi song song thì bên chậm nhận `replayed`;
  - bom nén bị chặn ở 50 MB sau giải nén; đường truyền tối đa khoảng 4 MB (D17);
  - hash tính trên nội dung đã giải nén;
  - phiên bản mới hơn bị từ chối, cũ hơn cần migrator;
  - lỗi ràng buộc thì rollback, dữ liệu cũ nguyên vẹn;
  - backup → restore → backup giống nhau (test có sẵn);
  - đơn vị tiền VND đi qua sao lưu và khôi phục đúng (test mới).
- **Route export/backup:**
  - `requireOwnerForRoute` trước mọi truy cập;
  - `Cache-Control: private, no-store`, `Content-Disposition: attachment` với tên tệp do server dựng từ ngày, `nosniff`;
  - lỗi trả câu tiếng Việt chung, chi tiết chỉ ghi log phía server;
  - CSV chống formula injection (`= + - @`, tab, CR/LF, cả dạng full-width) cho ô văn bản; số âm thật giữ nguyên.
- **Báo cáo:**
  - khoảng nửa mở theo bộ lọc chuẩn hóa;
  - trung bình chỉ lấy kỳ đã kết thúc, loại kỳ "không có dữ liệu" và "thiếu dữ liệu đầu kỳ" (`averageOfCompletedPeriods`), chia làm tròn số nguyên;
  - `my_cost` dùng ngày mua gốc và trừ hoàn đã liên kết (D13.4, chế độ "phần tôi thực sự chịu"); hoàn chưa liên kết ở ngày hoàn; ngân sách và báo cáo chi tiêu thường vẫn dùng ngày hoàn;
  - `wallet` gồm chi/hoàn trên tài khoản thanh khoản, khoản nhận lại và trả thẻ.
