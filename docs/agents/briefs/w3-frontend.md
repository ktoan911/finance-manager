Frontend Đợt 3: Báo cáo so sánh, nhập CSV, đối soát, chi hộ và chia tiền, hoàn tiền, quy tắc và cảnh báo, xuất CSV, sao lưu và khôi phục

## Vai trò
Kỹ sư Claude (frontend Đợt 3). Backend Đợt 3 sẽ được làm song song bởi worker khác ngay khi migration xong.

## Đọc trước
- `docs/design/wave3-spec.md`, `docs/design/copy-vi-wave3.md`, cùng `docs/design/*` chung (tokens, typography, charts, copy-vi).
- `docs/wave23-server-surface.md`: tên query/action và route UI đã chốt.
- `src/contracts/wave3/**`: VM và input. `docs/decisions.md` D13, D14.
- Code Đợt 1 trong `src/components/**`, `src/hooks/use-action-form.ts`, `e2e/**` (để theo đúng mẫu).

## Phạm vi sở hữu
- Route UI Đợt 3 theo server-surface (`/bao-cao`, `/giao-dich/nhap`, `/tai-khoan/[id]/doi-soat`, `/nguoi`, `/cai-dat/quy-tac`, `/cai-dat/canh-bao`, `/cai-dat/sao-luu`).
- `src/components/{reports,import,reconciliation,sharing,rules,alerts,backup}/**`. Thêm lối vào từ trang Giao dịch, Tài khoản và Cài đặt sao cho thay đổi ở file Đợt 1 là nhỏ nhất.
- `e2e/wave3-*.spec.ts`, `docs/screenshots/w3-*.png`.
- **Stub tạm**: nếu file `src/server/queries/<x>.ts` hoặc `src/server/actions/<x>.ts` của Đợt 3 chưa có trên develop, được tạo stub đúng tên trong server-surface. Stub phải `await requireOwner*()` trước tiên, query trả VM dựng từ fixture trong `src/fixtures/ui-wave3.ts`, action validate Zod rồi trả `NOT_IMPLEMENTED`. Khi tích hợp, điều phối sẽ lấy bản của backend cho các file này.
- Không sửa `src/domain/**`, `src/db/**`, `src/server/repo/**`.

## Yêu cầu
- Mọi màn hình và trạng thái trong wave3-spec, cả desktop lẫn mobile: chưa có dữ liệu, đang tải, lỗi, file hỏng, phiên bản backup không tương thích, xác nhận nhạy cảm (khôi phục ghi đè toàn bộ).
- Nhập CSV dạng wizard: chọn file và mã hóa (UTF-8, BOM, Shift-JIS), xem trước, map cột, lỗi từng dòng, gợi ý trùng, xác nhận (idempotent).
- Báo cáo so sánh tuần/kỳ/tháng/quý/năm, cùng mốc với kỳ trước, so với trung bình các kỳ đã hoàn tất; nhóm cố định/thiết yếu/linh hoạt/một lần; bảng cửa hàng/danh mục có số lần mua, chi trung bình, tổng chi, drill-down tới giao dịch gốc. Tách "biến động trong ví" với "phần tôi thực sự chịu".
- Xuất CSV theo bộ lọc hiện tại (link tới route `/api/export/transactions.csv`); tải backup JSON; khôi phục có xem trước rồi xác nhận.
- Truy cập: bàn phím, focus, vùng chạm ≥ 44px, axe không có lỗi serious/critical. Mọi page có `requireOwner` + `force-dynamic` (CSP nonce).
- E2E: dùng cổng cấu hình được (worker frontend Đợt 1 đang thêm `E2E_PORT`). Nếu chưa có thì dùng cổng 3700/3701 trong config riêng, không đụng cổng 3200/3201.

## Hoàn thành khi
`pnpm lint && pnpm typecheck && pnpm test && pnpm build` qua, e2e Đợt 3 xanh, có ảnh desktop/mobile cho từng màn hình Đợt 3. Commit trên nhánh của bạn, sau đó `worker_done` kèm danh sách route, các chỗ lệch thiết kế và file stub đã tạo.
