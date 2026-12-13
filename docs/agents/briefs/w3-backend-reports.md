Backend Đợt 3 (B): báo cáo so sánh, chi hộ/chia tiền, liên kết hoàn tiền, xuất CSV, sao lưu và khôi phục

Phạm vi sở hữu: `src/server/{queries,actions}/{reports,sharing,backup}.ts`, `src/server/repo/{reports,sharing,backup}*`, `src/app/api/export/**`, `src/app/api/backup/**`.
Việc:
1. `getComparisonReport`: tuần/kỳ/tháng/quý/năm, cùng mốc kỳ trước, trung bình các kỳ đã hoàn tất (loại kỳ thiếu dữ liệu nhờ `dataStart`), nhóm chi tiêu, cửa hàng/danh mục kèm id giao dịch gốc; chọn thước đo "biến động trong ví" hoặc "phần tôi thực sự chịu".
2. Chi hộ/chia tiền: người tham gia, phần của tôi, khoản nhận lại liên kết giao dịch gốc. Liên kết hoàn tiền với giao dịch gốc theo D13.4. Tổng các thước đo phải khớp.
3. Route `GET /api/export/transactions.csv`: `requireOwnerForRoute`, lọc theo bộ lọc, chống formula injection (`exportTransactionsCsv`), `Cache-Control: private, no-store`, `Content-Disposition: attachment`.
4. Route `GET /api/backup` trả JSON (D13.6). `previewRestore` gồm: giới hạn kích thước, `parseBackup`, kiểm phiên bản/migrator, tham chiếu chéo, tóm tắt. `confirmRestore`: ghi đè toàn bộ dữ liệu nghiệp vụ trong **một** transaction (phải xử lý trigger chỉ-thêm của `budget_movements` theo cách `seed --reset` đang làm), idempotent. Test round-trip: seed → backup → restore → backup thì hai bản giống nhau (trừ `exportedAt`). Thêm ca file hỏng và phiên bản cao hơn.
5. Bổ sung smoke: route export/backup không có cookie phải trả 401.
