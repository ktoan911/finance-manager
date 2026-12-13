# HANDOFF: task_06bb9a1bf315 (kiểm định vòng 4, backend Đợt 3A: import/rules/reconciliation/alerts)

Trạng thái: đã merge develop (dad79ec), đã rà code; CHƯA viết test tái hiện và CHƯA viết docs/reviews/w3-import.md.

Phát hiện đã xác nhận/đọc code (cần viết test + báo cáo, đánh số IMP-1…):
1. HIGH ReDoS: validateRegexPattern (src/domain/import/category-rules.ts:39) cho lọt `(a|a)*c`, `((a+))+c`, `(.|.)*c`, `(?:a|a)*c`; 28 ký tự "a…!" mất 3–12 s (đã đo), đầu vào tới 256 ký tự; chạy trong previewImport (bên trong withWriteTransaction) và testCategoryRules/getCategorySuggestion.
2. MEDIUM giới hạn tệp: MAX_IMPORT_FILE_BYTES 5MB nhưng next.config.ts không đặt experimental.serverActions.bodySizeLimit (mặc định 1MB, action-handler.js:513) và Vercel giới hạn body 4,5MB → tệp >~750KB bị 413.
3. MEDIUM đối soát: reconcile (src/domain/import/reconcile.ts:156-160) lấy số dư ngày = dòng CUỐI trong ngày theo thứ tự tệp → sai với sao kê sắp mới-nhất-trước (nhiều ngân hàng Nhật).
4. MEDIUM nghiệp vụ: nhập CSV chỉ tạo expense/income/refund, không có lựa chọn transfer → dòng trả thẻ/nạp PASMO trong sao kê ngân hàng bị tính là chi (trái D5).
5. LOW: CSV bom: parse toàn bộ trước khi kiểm MAX_IMPORT_ROWS (repo/import.ts ~271); raw cells lưu JSON trong import_rows, lô draft/abandoned không bao giờ dọn → phình DB.
6. LOW: ngày niên hiệu không kiểm biên (平成31年5月1日, 平成40年 chấp nhận); build() nhận 1900–2999 trái D4b (2000–2100) → cần thử commit ngày 2150.
7. LOW: getCategorySuggestion (queries/rules.ts:49) không validate `name` (không phải chuỗi → TypeError 500).
Đã đạt (đọc code): cổng auth mọi export; idempotency commit (UNIQUE batch key + import:key:line); trùng trong tệp là possible_duplicate cần quyết định; rollback (test sẵn ở tests/integration/import-backend.test.ts:544); đối soát nửa mở D14.2, khóa tự nhiên; alerts so sánh số nguyên (getAlerts ghi DB: KHÔNG báo, 3A đang sửa).

Bước tiếp theo:
- Viết tests/review/import-review.test.ts (mock giống tests/integration/import-backend.test.ts dòng 1-80; dùng tests/support/w3-backend.ts): it.fails cho 1,2(static next.config),3(domain reconcile 2 dòng cùng ngày thứ tự giảm),6; đo 5.000 dòng (thời gian + process.memoryUsage) qua previewImport+commitImport.
- Viết docs/reviews/w3-import.md (định dạng như w1-backend.md), commit, gửi worker_done.
Lệnh kiểm: pnpm vitest run tests/review/import-review.test.ts; pnpm lint; pnpm typecheck.
