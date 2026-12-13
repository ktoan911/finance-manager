Sửa FIN-1 (HIGH) theo D23: phiên bản tiền chống ghi sai đơn vị

Việc:
- Thêm settings.money_epoch (migration 0013; 0012 đã có), tăng trong changeCurrency, và trả trong AppStatusVM.
- Thêm moneyWriteBase { moneyEpoch } bắt buộc, gộp vào mọi input action ghi số tiền: giao dịch, chuyển, khoản kế hoạch, ngân sách (setBase, transfer, advance, adjust), cài đặt (reserve), quỹ, định kỳ, thẻ, tiết kiệm (lưu bảng lãi, kịch bản), chia tiền, nhập CSV commit, đối soát.
- Server kiểm trong transaction ghi; lệch thì trả CONFLICT kèm details.reason currency_changed.
- Client: useActionForm tự gắn moneyEpoch lấy từ CurrencyProvider. Kiểm mọi chỗ gọi action trực tiếp không qua useActionForm.
- UI hiện thông điệp D23 và nút Tải lại.
- Test: ba kịch bản FIN-1 trong báo cáo.
Phạm vi: contracts inputs, src/server/actions/**, src/server/action-support.ts, repo settings/currency, CurrencyProvider, useActionForm, các form gọi action trực tiếp.

Quy trình D22: trong lúc làm chạy typecheck, lint và test của file sửa; cuối task chạy `flock /tmp/sotien-heavy.lock pnpm test` một lần. Đổi it.fails tương ứng trong tests/review/final-*.test.ts thành it. Chạy `git merge develop` (838a9d9) trước. Đọc docs/reviews/final-light.md và docs/decisions.md (D18, D20, D20a, D23). Commit trên nhánh, không merge, không push, rồi gửi worker_done.
