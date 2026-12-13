Đợt 3 (sớm): domain thuần nhập CSV — giải mã, phân tích, mapping, kiểm từng dòng, chống trùng, gợi ý danh mục

## Vai trò
Kỹ sư Claude. Viết hàm thuần cho nhập CSV của Đợt 3 trong lúc backend Đợt 1 còn đang làm. Bước sau backend sẽ nối vào DB và action.

## Đọc trước
`docs/spec/so-tien-spec.md` mục 6 (Đợt 3); `docs/decisions.md` (D3, D4, D5, D13.5); `docs/design/wave3-spec.md` (phần CSV và quy tắc gợi ý danh mục); `src/domain/money.ts` (`parseYenInput`), `src/domain/dates/`.

## Phạm vi sở hữu
Chỉ `src/domain/import/**` (mới), test của nó và fixture CSV hư cấu trong `tests/fixtures/csv/**`. Được thêm dependency CSV đã pin version nếu cần (ghi lý do). Không sửa file khác ngoài `package.json` và lockfile.

## Việc cần làm (unit test kỹ)
1. **Giải mã**: phát hiện và bỏ BOM UTF-8; UTF-8; CP932/Shift-JIS (dùng `TextDecoder('shift_jis')` nếu Node hỗ trợ đầy đủ, không thì pin `iconv-lite`). Đoán mã hóa kèm độ tin cậy, cho người dùng ép chọn. Test bằng byte thật có chữ Nhật và tiếng Việt.
2. **Phân tích CSV**: đúng RFC 4180 (ngoặc kép, xuống dòng trong ô, dấu phân cách `,` `;` hoặc tab). Phát hiện dòng tiêu đề.
3. **Mapping cột** sang trường giao dịch (ngày, số tiền hoặc cặp cột rút/nạp, mô tả/cửa hàng, mã ngoài, ghi chú, danh mục). Hỗ trợ ngày `YYYY/MM/DD`, `YYYY-MM-DD`, `YYYY年M月D日`, ngày 2 chữ số; số tiền có `¥`, `,`, `円`, dấu âm, số full-width. Hồ sơ mapping lưu và nạp được (dạng JSON có version).
4. **Kiểm từng dòng**: trả lỗi theo dòng + cột kèm thông điệp tiếng Việt (lấy từ `docs/design/copy-vi-wave3.md` nếu có), không dừng cả file. Số tiền theo D3, ngày hợp lệ.
5. **Chống trùng theo D13.5**: có mã ngoài thì là khóa chắc chắn; fingerprint (tài khoản, ngày, số tiền, mô tả chuẩn hóa NFKC + bỏ khoảng trắng thừa) chỉ để **gợi ý** trùng, có thêm trường hợp hai giao dịch hợp lệ giống hệt nhau trong cùng file. Hàm `importIdempotencyKey(fileBytes, accountId, mapping)` = sha256.
6. **Quy tắc gợi ý danh mục**: quy tắc theo tên giao dịch (chứa / bắt đầu bằng / regex an toàn có giới hạn độ dài), có thứ tự ưu tiên, trả về gợi ý + quy tắc nào khớp. Không có AI.
7. **Đối soát**: so số dư theo tài khoản và ngày giữa sao kê nhập và dữ liệu hiện có, chỉ ra chênh lệch theo ngày.
8. `src/domain/import/README.md` tóm tắt API cho backend.

## Hoàn thành khi
`pnpm lint && pnpm typecheck && pnpm test` qua. Commit trên nhánh worktree, không merge, không push. `worker_done` kèm danh sách API, số test, các giả định.
