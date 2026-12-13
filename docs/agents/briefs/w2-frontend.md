Frontend Đợt 2: Dòng tiền mở rộng, định kỳ, thẻ, khớp kế hoạch, mô phỏng mua, Quỹ mục tiêu, phương pháp ngân sách, Kakeibo

## Vai trò
Kỹ sư Claude (frontend Đợt 2). Backend Đợt 2 sẽ được làm song song bởi worker khác ngay khi migration xong.

## Đọc trước
- `docs/design/wave2-spec.md`, `docs/design/copy-vi-wave2.md`, cùng `docs/design/*` chung (tokens, typography, charts, copy-vi).
- `docs/wave23-server-surface.md`: tên query/action và route UI đã chốt.
- `src/contracts/wave2/**`: VM và input. `docs/decisions.md` D13, D14.
- Code Đợt 1 trong `src/components/**`, `src/hooks/use-action-form.ts`, `e2e/**` (để theo đúng mẫu).

## Phạm vi sở hữu
- Route UI Đợt 2 theo server-surface. Tab của `/dong-tien` được sửa `src/app/(app)/dong-tien/**` hoặc nơi tương ứng.
- `src/components/{recurring,cards,matching,simulation,goals,budget-methods,kakeibo}/**`, cùng phần mở rộng trong `src/components/cashflow/**`.
- `e2e/wave2-*.spec.ts`, `docs/screenshots/w2-*.png`.
- **Stub tạm**: nếu file `src/server/queries/<x>.ts` hoặc `src/server/actions/<x>.ts` của Đợt 2 chưa có trên develop, được tạo stub đúng tên trong server-surface. Stub phải `await requireOwner*()` trước tiên, query trả VM dựng từ fixture trong `src/fixtures/ui-wave2.ts`, action validate Zod rồi trả `NOT_IMPLEMENTED`. Khi tích hợp, điều phối sẽ lấy bản của backend cho các file này.
- Không sửa `src/domain/**`, `src/db/**`, `src/server/repo/**`.

## Yêu cầu
- Mọi màn hình và trạng thái trong wave2-spec, cả desktop lẫn mobile: chưa có dữ liệu, đang tải, lỗi, xung đột, xác nhận nhạy cảm.
- Biểu đồ dự báo thể hiện thực tế bằng nét liền, dự báo bằng nét đứt, có mốc trả thẻ, ngày thấp nhất, ngày lương, kèm bảng thay thế truy cập được.
- "Nếu mua món này?" chạy trên bản kế hoạch tạm (`simulatePurchase`), chỉ ghi khi người dùng xác nhận (`savePlannedPurchase`).
- Áp dụng mẫu phương pháp ngân sách: xem trước rồi mới xác nhận, có idempotencyKey. Kết hợp nhiều phương pháp như wave2-spec mô tả.
- Truy cập: bàn phím, focus, vùng chạm ≥ 44px, axe không có lỗi serious/critical. Mọi page có `requireOwner` + `force-dynamic` (CSP nonce).
- E2E: dùng cổng cấu hình được (worker frontend Đợt 1 đang thêm `E2E_PORT`). Nếu chưa có thì dùng cổng 3600/3601 trong config riêng, không đụng cổng 3200/3201.

## Hoàn thành khi
`pnpm lint && pnpm typecheck && pnpm test && pnpm build` qua, e2e Đợt 2 xanh, có ảnh desktop/mobile cho từng màn hình Đợt 2. Commit trên nhánh của bạn, sau đó `worker_done` kèm danh sách route, các chỗ lệch thiết kế và file stub đã tạo.
