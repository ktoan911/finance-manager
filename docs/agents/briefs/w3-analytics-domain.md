Đợt 3 (sớm): domain thuần báo cáo, chi hộ/chia tiền, xuất CSV, backup envelope

## Vai trò
Kỹ sư Claude. Bạn viết hàm thuần cho phần còn lại của Đợt 3, chạy song song khi backend Đợt 1 còn đang làm.

## Đọc trước
`docs/spec/so-tien-spec.md` mục 6 (Đợt 3) và 7; `docs/decisions.md` (D3, D4, D5, D13.4, D13.6); `docs/design/wave3-spec.md`, `docs/design/copy-vi-wave3.md`; `src/domain/money.ts`, `src/domain/dates/`, `src/domain/import/README.md` (để thống nhất phong cách).

## Phạm vi sở hữu
Chỉ được sửa `src/domain/reports/**`, `src/domain/sharing/**`, `src/domain/export/**`, `src/domain/backup/**` (mới) và test cạnh chúng. Không sửa file khác.

## Việc cần làm (có unit test kỹ)
1. **reports**: tổng hợp chi tiêu theo khoảng (tuần, kỳ, tháng, quý, năm).
   - So "cùng mốc" với kỳ trước: cùng số ngày đã trôi qua, nửa mở.
   - So với trung bình các kỳ **đã hoàn tất** (không tính kỳ đang chạy).
   - Nhóm cố định / thiết yếu / linh hoạt / một lần theo `categories.group`.
   - Phân tích theo cửa hàng và danh mục: số lần mua (đếm giao dịch khác nhau theo quy tắc trong wave3-spec), chi trung bình, tổng chi, danh sách id giao dịch gốc.
   - Transfer không bao giờ được tính; hoàn tiền giảm chi theo ngày hoàn (D13.4).
2. **sharing** (chi hộ, chia tiền):
   - Phân "phần tôi thực sự chịu" với "biến động tiền trong ví" cho giao dịch có người tham gia.
   - Khoản nhận lại liên kết giao dịch gốc; hoàn từng phần.
   - Tổng hai thước đo phải khớp, kiểm bằng test bất biến.
3. **export**: CSV theo bộ lọc.
   - Escape đúng RFC 4180.
   - **Chống CSV/formula injection**: ô bắt đầu bằng `=`, `+`, `-`, `@`, tab, CR phải được vô hiệu theo cách an toàn; ghi rõ cách xử lý với số âm.
   - Tùy chọn BOM UTF-8 để Excel đọc đúng tiếng Việt.
   - Tiêu đề cột tiếng Việt; tiền xuất dạng số nguyên (không có ¥).
4. **backup** (không phụ thuộc schema cụ thể):
   - Zod cho envelope D13.6 `{ format, schemaVersion, exportedAt, appVersion, data }`.
   - Kiểm phiên bản: bằng thì nhận; thấp hơn và có migrator thì chạy chuỗi migrator; cao hơn thì từ chối kèm thông báo tiếng Việt.
   - Khung đăng ký migrator.
   - Tóm tắt xem trước (số bản ghi theo bảng).
   - Kiểm tham chiếu chéo cơ bản (id trỏ tới bản ghi có trong file).
   - Phát hiện file hỏng: JSON lỗi, sai format, thiếu bảng.
   - Test round-trip trên dữ liệu kiểu fixture.
5. Mỗi thư mục có `README.md` mô tả API cho backend.

## Hoàn thành khi
`pnpm lint && pnpm typecheck && pnpm test` qua. Commit trên nhánh worktree; không merge, không push. Gửi `worker_done` kèm danh sách API, số test và các giả định.
