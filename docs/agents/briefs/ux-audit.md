# Brief: Kiểm định trải nghiệm toàn app từ góc nhìn người dùng (chỉ đọc, không sửa code)

Bạn là reviewer UX/QA độc lập của Sổ Tiền (Claude). Chủ dự án hỏi: "nếu là người dùng thì thấy ổn chưa, cần sửa gì, thêm gì, xóa gì". Nhiệm vụ của bạn là **dùng thử thật** toàn bộ app trên desktop 1440×900 và mobile 390×844, rồi viết báo cáo có ưu tiên. KHÔNG sửa code sản phẩm (điều phối sẽ giao sửa theo báo cáo của bạn).

## Người dùng mục tiêu
Một người Việt sống ở Nhật, lương tháng (ngày lương 25), dùng tiền mặt + ngân hàng + PASMO + thẻ tín dụng, muốn biết "còn tiêu được bao nhiêu", kiểm soát ngân sách, để dành cho quỹ mục tiêu, và giờ muốn **AI là trung tâm** (hỏi đáp, chụp hóa đơn, đánh giá tháng, đề xuất phân bổ). Dùng chủ yếu trên điện thoại.

## Cách làm
1. Đọc `README.md`, `docs/user-guide.md`, `docs/superpowers/specs/2026-12-14-ai-center-design.md`, `docs/decisions.md` (lướt D24–D26) để biết app định làm gì.
2. Chạy app trong worktree của bạn (`pnpm db:migrate`, `pnpm db:seed`, `pnpm dev` hoặc build+start trên cổng riêng không trùng 3000/3200/3201; đăng nhập dev theo README với `AUTH_DEV_LOGIN=1`). Dùng Playwright (script tạm trong scratchpad) để đi qua và chụp ảnh từng màn hình, desktop và mobile.
3. Đi qua các hành trình thật, ghi lại chỗ vướng:
   - **Lần đầu dùng với DB trống** (không seed): thiết lập ban đầu, trang chủ AI khi chưa có dữ liệu, đánh giá tháng khi chưa đủ dữ liệu, trạng thái rỗng các trang.
   - **Hằng ngày**: thêm một khoản chi nhanh trên mobile (đếm số chạm), xem còn tiêu được bao nhiêu, xem giao dịch, sửa/xóa.
   - **AI**: trang chủ, panel trợ lý (Ctrl/⌘K, mobile toàn màn hình), gợi ý câu hỏi, thẻ đề xuất + Xác nhận, đánh giá tháng + phân bổ + Áp dụng, thẻ gợi ý ở Ngân sách/Quỹ/Tiết kiệm. Được phép gọi AI thật **tối đa 6 câu** (Cloudflare Workers AI, quota miễn phí dùng chung): điều phối đã chép `.env.local` có key vào worktree của bạn; nếu chưa có thì bỏ qua phần gọi thật và đánh giá giao diện với AI tắt.
   - **Cuối kỳ / hằng tháng**: ngân sách (chuyển, ứng, chốt kỳ), dòng tiền + biểu đồ dự báo, hóa đơn định kỳ, thẻ tín dụng, quỹ mục tiêu, máy tính tiết kiệm, báo cáo, nhập CSV, đối soát, chia tiền, xuất CSV, sao lưu/khôi phục, cài đặt (đổi JPY↔VND), đăng nhập (Google + mật khẩu).
4. Đánh giá theo: hiểu ngay không (ngôn ngữ, nhãn, con số), đúng không (số liệu khớp nhau giữa các trang), nhanh không (số bước, tốc độ tải), gọn không (trùng lặp, rối, chữ quá nhiều), mobile có dùng một tay được không, accessibility cơ bản, lỗi hiển thị (tràn, chồng chữ, cắt chữ), thông báo lỗi/rỗng.

## Báo cáo
Ghi `docs/reviews/ux-audit-2026-12-14.md` (tiếng Việt), ảnh vào `docs/screenshots/audit/`. Cấu trúc:
- **Tóm tắt**: cảm nhận chung như người dùng, 5 điểm tốt nhất, 5 vấn đề lớn nhất.
- **Danh sách phát hiện** đánh số, mỗi mục: mức (P0 hỏng/sai số liệu · P1 vướng rõ · P2 trau chuốt), trang/màn hình, mô tả + ảnh, đề xuất sửa cụ thể, loại (Sửa / Thêm / Xóa-gộp).
- **Đề xuất thêm** (tính năng nhỏ đáng giá cho người dùng mục tiêu) và **đề xuất xóa/gộp** (màn hình, mục nav, chữ thừa) kèm lý do.
- Phần nào không kiểm được thì ghi rõ.

Commit báo cáo + ảnh trên nhánh của bạn và báo điều phối kèm SHA. Không gọi lệnh nặng ngoài app của bạn; nếu chạy build/e2e thì dùng `flock /tmp/sotien-heavy.lock`.
