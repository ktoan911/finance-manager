# Brief: Giao diện AI làm trung tâm + sửa biểu đồ dự báo (D26, phía client)

Bạn là kỹ sư frontend Claude dự án Sổ Tiền, làm trong worktree riêng từ `develop`. **Chất lượng là ưu tiên số một.** Đọc kỹ **`docs/superpowers/specs/2026-12-14-ai-center-design.md`** (§6 là phạm vi của bạn), `AGENTS.md` (Next.js 16: đọc `node_modules/next/dist/docs/` trước khi đụng routing/layout), `docs/design/*` (design token, quy ước UI), `src/app/(app)/layout.tsx`, `src/components/**` (AppShell, nav, overview, assistant), `src/lib/ui/*`, các e2e trong `tests/e2e` hoặc `e2e/`.

## Việc (theo thứ tự)

1. **Sửa biểu đồ "Dự báo số dư theo ngày"** (`src/components/cashflow/forecast-chart.tsx`): nhãn trục/chú thích/nhãn mốc đang chồng chữ. Tái hiện bằng ảnh chụp Playwright desktop 1440×900 và mobile 390×844 (dữ liệu seed), sửa tận gốc (khoảng cách, số tick, định dạng gọn, xoay/ẩn nhãn theo bề rộng, vị trí chú thích…), chụp lại sau sửa. **Commit riêng và báo điều phối kèm SHA ngay** để merge sớm.
2. **Bố cục mới** đúng §6: sidebar desktop với "Trợ lý" lên đầu; thanh dưới mobile 5 ô có nút AI ở giữa nổi bật; panel trợ lý mở từ mọi trang (nút + Ctrl/Cmd+K, focus trap, Esc đóng, aria đầy đủ; mobile là toàn màn hình) có gợi ý theo trang đang xem; lối tắt chụp/tải hóa đơn.
3. **Trang chủ `/` thành trung tâm AI**: ô hỏi lớn + gợi ý nhanh, khu đánh giá tháng + phân bổ đề xuất, cột số chính (còn tiêu được đến kỳ lương, ngân sách còn, sắp tới, cảnh báo). Nội dung Tổng quan cũ không mất: phần chi tiết chuyển sang trang riêng, URL cũ vẫn hoạt động hoặc chuyển hướng; cập nhật nav/link.
4. **Thẻ đánh giá tháng & phân bổ** theo contract `src/contracts/advisor.ts` (worker `advisor` commit; điều phối merge vào `develop` và báo bạn — khi đó `git merge develop` vào nhánh của bạn). Trước khi có contract: dựng bố cục, skeleton, trạng thái rỗng/lỗi với dữ liệu mẫu cục bộ, không bịa API server. Gồm: chọn biến thể (Cân bằng / Tiết kiệm mạnh / Theo mục tiêu + ô nhập số tiết kiệm/kỳ), bảng xô + hạn mức từng danh mục, số nạp từng quỹ, nút "Áp dụng" mở hộp xác nhận liệt kê thay đổi, "Đánh giá lại", trạng thái Groq lỗi (vẫn hiện số theo luật).
5. **Thẻ gợi ý AI theo trang**: Ngân sách (hạn mức đề xuất kỳ tới), Quỹ mục tiêu (cần nạp/kỳ để kịp hạn), Tiết kiệm (liên kết phương án).

## Ràng buộc

- Worker `ai-lean` đang sửa nội bộ `src/components/assistant/assistant-chat.tsx` (trạng thái chờ) và toàn bộ `src/server/ai/*`: KHÔNG sửa server AI; với `assistant-chat.tsx` chỉ bọc/đặt vị trí, nếu bắt buộc sửa bên trong thì giữ tối thiểu và ghi rõ trong báo cáo.
- Dùng design token và component sẵn có (shadcn/ui), `useMoney()` cho JPY/VND, tiếng Việt, CSP nonce (không inline script), mọi trang dynamic như hiện nay, không layout shift lớn, tôn trọng `prefers-reduced-motion`, dark mode nếu dự án đang hỗ trợ.
- Kiểm thử nhẹ D22: typecheck + lint + test đụng tới; cập nhật e2e bị ảnh hưởng bởi nav/trang chủ (cổng E2E theo worktree, `flock /tmp/sotien-heavy.lock` cho e2e/build); axe không lỗi mới. Chụp ảnh `docs/screenshots/ai-center-*-{desktop,mobile}.png` cho trang chủ, panel trợ lý, ngân sách, biểu đồ đã sửa.
- Commit trên nhánh của bạn, không merge vào `develop`. Ghi **D26** (quyết định giao diện) vào `docs/decisions.md`. Báo cáo cuối: ảnh chụp, danh sách thay đổi, URL mới/chuyển hướng, kết quả kiểm thử, việc còn chờ contract.
