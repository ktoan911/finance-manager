# Mục lục tài liệu Sổ Tiền

## Bắt đầu và bàn giao

- [README dự án](../README.md) — Cài đặt local, đăng nhập và các lệnh kiểm tra.
- [Mục lục](README.md) — Danh sách tài liệu, báo cáo, brief và ảnh trong thư mục này.
- [Bàn giao](HANDOFF.md) — Tính năng, kết quả kiểm định, giới hạn theo đợt và cổng kiểm tra cuối.
- [Hướng dẫn sử dụng](user-guide.md) — Các luồng ghi sổ, lập kế hoạch, nhập và khôi phục dữ liệu.
- [Đặc tả gốc](spec/so-tien-spec.md) — Yêu cầu sản phẩm, phạm vi từng đợt và tiêu chí nghiệm thu.
- [Quyết định](decisions.md) — Vai trò và các quyết định kiến trúc, nghiệp vụ, tích hợp D0–D22.
- [Quy tắc tính toán](calculation-rules.md) — Tiền, ngày, số dư, sổ cái ngân sách, dòng tiền và ghi đồng thời.
- [Hợp đồng dữ liệu](contracts.md) — Kiểu chung, input, view-model, URL và lỗi giữa frontend với server.
- [Triển khai](deploy.md) — Turso, Vercel, Google OAuth, env, migration, backup, smoke và rollback.
- [Mô hình dữ liệu Đợt 2/3](wave23-data-model.md) — Bảng, quan hệ và hợp đồng cho lập kế hoạch, nhập liệu và phân tích.
- [Thay đổi schema Đợt 2/3](wave23-schema-changes.md) — Thay đổi bổ sung vào bảng nền để tích hợp hai đợt.
- [Bề mặt server Đợt 2/3](wave23-server-surface.md) — Query, action và route đã chốt cho frontend gọi.
- [Backend Đợt 3B](wave3-backend-b.md) — Phạm vi báo cáo, chia tiền, hoàn tiền, xuất và sao lưu.

## Thiết kế và nội dung

- [Thiết kế Đợt 1](design/design-spec.md) — Luồng, trang và trạng thái của sổ hằng ngày.
- [Thiết kế Đợt 2](design/wave2-spec.md) — Kế hoạch, định kỳ, thẻ, quỹ, mẫu và mô phỏng.
- [Thiết kế Đợt 3](design/wave3-spec.md) — Nhập CSV, đối soát, báo cáo, chia tiền và sao lưu.
- [Thiết kế JPY/VND](design/currency-spec.md) — Chọn đơn vị, xem trước, xác nhận và hiển thị sau đổi.
- [Ý tưởng tiết kiệm](design/savings-ideas.md) — So sánh sản phẩm và các phương án thiết kế ban đầu.
- [Thiết kế tiết kiệm](design/savings-spec.md) — Sáu màn, luồng so sánh, tính ngược, lưu và đáo hạn.
- [Luật tiết kiệm](design/savings-rules.md) — Luật gợi ý G01–G14, ví dụ và các đề xuất đã dẫn đến D15a.
- [Chữ, lưới và điều hướng](design/typography-layout.md) — Thang chữ, bố cục responsive và thao tác bàn phím.
- [Biểu đồ và bảng](design/charts.md) — Cách hiển thị dự báo, nhãn, màu và bảng số liệu thay thế.
- [Icon và hình ảnh](design/assets.md) — Cách dùng icon và tài nguyên hình ảnh trong giao diện.
- [Biến thiết kế CSS](design/tokens.css) — Tham chiếu màu, kích thước và theme.
- [Nội dung Đợt 1](design/copy-vi.md) — Thuật ngữ, nút, thông báo và trạng thái rỗng.
- [Nội dung Đợt 2](design/copy-vi-wave2.md) — Cách gọi kế hoạch, thẻ, quỹ và phương pháp ngân sách.
- [Nội dung Đợt 3](design/copy-vi-wave3.md) — Nội dung nhập liệu, đối soát, phân tích và khôi phục.
- [Nội dung JPY/VND](design/copy-vi-currency.md) — Nhãn, ví dụ, cảnh báo và thông báo khi đổi đơn vị.
- [Nội dung tiết kiệm](design/copy-vi-savings.md) — Thuật ngữ lãi, thuế, thanh khoản và đáo hạn.

## Kiểm định và nghiệm thu

- [Kế hoạch nghiệm thu Đợt 1](reviews/w1-acceptance-plan.md) — Kịch bản, fixture, cách chạy và kỳ vọng của bộ độc lập.
- [Vòng 1 · Bảo mật](reviews/w1-security.md) — SEC-1–13 về xác thực, schema, env, CSP và triển khai.
- [Vòng 1b · Nền móng](reviews/w1-foundation.md) — FND-1–9 về tiền, ngày, hợp đồng, fixture, seed và CI.
- [Vòng 2 · Backend Đợt 1](reviews/w1-backend.md) — BE-1–9 về kỳ, sổ cái, idempotency và hiệu năng.
- [Vòng 3 · Frontend Đợt 1](reviews/w1-frontend.md) — FE-1–9 về điều hướng, dữ liệu, accessibility và e2e.
- [Vòng 4 · Backend Đợt 3A](reviews/w3-import.md) — IMP-1–7 về nhập CSV, quy tắc, đối soát và cảnh báo.
- [Vòng 5 · Backend Đợt 2](reviews/w2-backend.md) — W2-1–5 về định kỳ, thẻ, quỹ và mẫu ngân sách.
- [Vòng 6 · Backend Đợt 3B và D18](reviews/w3-backend-d18.md) — R6-1–4 về quy đổi, sổ cái và xuất CSV.
- [Rà nội dung](design/review-copy.md) — CP-1–20 và bảng thuật ngữ chuẩn.
- [Rà ảnh Đợt 1](design/review-w1-screenshots.md) — Bốn vòng UI-1–15 và kết luận nghiệm thu giao diện.
- [Rà ảnh Đợt 2](design/review-w2-screenshots.md) — UI2-1–11 và fixture trả thẻ.
- [Rà ảnh Đợt 3](design/review-w3-screenshots.md) — UI3-1–10 ở các luồng nhập, báo cáo và khôi phục.
- [Rà ảnh JPY/VND](design/review-currency-screenshots.md) — CUR-1–6 và các trạng thái chưa có ảnh.
- [Rà ảnh tiết kiệm](design/review-savings-screenshots.md) — SAV-1–5 và các trạng thái chưa có ảnh.

## Điều phối và brief

- [Nhật ký điều phối](agents/COORDINATOR-STATE.md) — Các lần tích hợp, lần tạm dừng, handoff và việc đang theo dõi.
- [auth](agents/briefs/auth.md) — Xác thực chủ sở hữu bằng Google và cổng quyền trên server.
- [backend](agents/briefs/backend.md) — Repository, giao dịch, ngân sách, dòng tiền và seed Đợt 1.
- [codex-cur-sav](agents/briefs/codex-cur-sav.md) — Sửa CUR-1–6 và SAV-1–5, nối lịch sử và ví dụ đổi đơn vị.
- [codex-d18-leftovers](agents/briefs/codex-d18-leftovers.md) — Hoàn thiện backend D18 và dùng ô tiền chung trong tiết kiệm.
- [codex-handoff-docs](agents/briefs/codex-handoff-docs.md) — Phạm vi README, bàn giao theo đợt và mục lục.
- [codex-review-w1r4](agents/briefs/codex-review-w1r4.md) — Rà ảnh Đợt 1 vòng 4, JPY/VND và tiết kiệm.
- [d18-wave2-sweep](agents/briefs/d18-wave2-sweep.md) — Áp dụng đơn vị tiền chung cho giao diện Đợt 2 và thêm lối tính tiết kiệm theo quỹ.
- [design-rereview-w1](agents/briefs/design-rereview-w1.md) — Rà lại UI-1–10 cùng các ca vượt, chốt kỳ và ứng khi thiếu.
- [design](agents/briefs/design.md) — Thiết kế giao diện và nội dung tiếng Việt Đợt 1–3.
- [foundation](agents/briefs/foundation.md) — Khung ứng dụng, schema, hợp đồng, tiện ích tiền/ngày và fixture.
- [frontend](agents/briefs/frontend.md) — Giao diện và kiểm thử trình duyệt Đợt 1.
- [light-review-final](agents/briefs/light-review-final.md) — Phạm vi kiểm định cuối theo D22.
- [review-foundation](agents/briefs/review-foundation.md) — Phạm vi kiểm định tiền, ngày/kỳ, fixture, seed và CI.
- [review-security](agents/briefs/review-security.md) — Phạm vi kiểm định bảo mật, xác thực, env, deploy và DB.
- [savings-domain](agents/briefs/savings-domain.md) — Domain tính lãi, thuế, chiến lược gửi và tính ngược.
- [savings-ideation](agents/briefs/savings-ideation.md) — Ý tưởng, luồng và nội dung máy tính tiết kiệm.
- [w2-backend-budget](agents/briefs/w2-backend-budget.md) — Backend quỹ mục tiêu, mẫu ngân sách và Kakeibo.
- [w2-backend-planning](agents/briefs/w2-backend-planning.md) — Backend định kỳ, thẻ, dự báo, khớp và mô phỏng.
- [w2-frontend](agents/briefs/w2-frontend.md) — Tích hợp giao diện Đợt 2 trên backend thật.
- [w2-planning-domain](agents/briefs/w2-planning-domain.md) — Domain lịch lặp, thẻ, mẫu ngân sách và mô phỏng.
- [w23-backend-common](agents/briefs/w23-backend-common.md) — Quy ước chung khi tích hợp backend Đợt 2/3.
- [w23-data-model](agents/briefs/w23-data-model.md) — Thiết kế schema và hợp đồng Đợt 2/3.
- [w3-analytics-domain](agents/briefs/w3-analytics-domain.md) — Domain báo cáo, chia tiền, xuất CSV và backup.
- [w3-backend-import](agents/briefs/w3-backend-import.md) — Backend nhập CSV, gợi ý danh mục, cảnh báo và đối soát.
- [w3-backend-reports](agents/briefs/w3-backend-reports.md) — Backend báo cáo, hoàn tiền, chia tiền, xuất và khôi phục.
- [w3-frontend](agents/briefs/w3-frontend.md) — Tích hợp giao diện các luồng Đợt 3.
- [w3-import-domain](agents/briefs/w3-import-domain.md) — Domain giải mã, ánh xạ cột, xác thực dòng và chống trùng CSV.

## Ảnh chụp giao diện

Ảnh từ dữ liệu mẫu, ghi theo kích thước desktop và mobile của bộ Playwright.

<details>
<summary>Đợt 1</summary>

- [chao-mung-desktop.png](screenshots/chao-mung-desktop.png) — Chào mừng trên desktop.
- [chao-mung-mobile.png](screenshots/chao-mung-mobile.png) — Chào mừng trên mobile.
- [dong-tien-desktop.png](screenshots/dong-tien-desktop.png) — Dòng tiền trên desktop.
- [dong-tien-mobile.png](screenshots/dong-tien-mobile.png) — Dòng tiền trên mobile.
- [giao-dich-desktop.png](screenshots/giao-dich-desktop.png) — Giao dịch trên desktop.
- [giao-dich-mobile.png](screenshots/giao-dich-mobile.png) — Giao dịch trên mobile.
- [ngan-sach-da-chot-desktop.png](screenshots/ngan-sach-da-chot-desktop.png) — Ngân sách đã chốt trên desktop.
- [ngan-sach-da-chot-mobile.png](screenshots/ngan-sach-da-chot-mobile.png) — Ngân sách đã chốt trên mobile.
- [ngan-sach-desktop.png](screenshots/ngan-sach-desktop.png) — Ngân sách trên desktop.
- [ngan-sach-mobile.png](screenshots/ngan-sach-mobile.png) — Ngân sách trên mobile.
- [ngan-sach-vuot-desktop.png](screenshots/ngan-sach-vuot-desktop.png) — Vượt ngân sách trên desktop.
- [ngan-sach-vuot-mobile.png](screenshots/ngan-sach-vuot-mobile.png) — Vượt ngân sách trên mobile.
- [them-giao-dich-desktop.png](screenshots/them-giao-dich-desktop.png) — Thêm giao dịch trên desktop.
- [them-giao-dich-mobile.png](screenshots/them-giao-dich-mobile.png) — Thêm giao dịch trên mobile.
- [tong-quan-desktop.png](screenshots/tong-quan-desktop.png) — Tổng quan trên desktop.
- [tong-quan-mobile.png](screenshots/tong-quan-mobile.png) — Tổng quan trên mobile.
- [tong-quan-thieu-du-lieu-desktop.png](screenshots/tong-quan-thieu-du-lieu-desktop.png) — Tổng quan thiếu dữ liệu trên desktop.
- [tong-quan-thieu-du-lieu-mobile.png](screenshots/tong-quan-thieu-du-lieu-mobile.png) — Tổng quan thiếu dữ liệu trên mobile.
- [ung-ky-sau-desktop.png](screenshots/ung-ky-sau-desktop.png) — Ứng kỳ sau trên desktop.
- [ung-ky-sau-mobile.png](screenshots/ung-ky-sau-mobile.png) — Ứng kỳ sau trên mobile.
- [ung-ky-sau-thieu-desktop.png](screenshots/ung-ky-sau-thieu-desktop.png) — Ứng khi nguồn thiếu trên desktop.
- [ung-ky-sau-thieu-mobile.png](screenshots/ung-ky-sau-thieu-mobile.png) — Ứng khi nguồn thiếu trên mobile.

</details>

<details>
<summary>Đợt 2</summary>

- [w2-dinh-ky-desktop.png](screenshots/w2-dinh-ky-desktop.png) — Lịch định kỳ trên desktop.
- [w2-dinh-ky-mobile.png](screenshots/w2-dinh-ky-mobile.png) — Lịch định kỳ trên mobile.
- [w2-du-bao-desktop.png](screenshots/w2-du-bao-desktop.png) — Dự báo trên desktop.
- [w2-du-bao-mobile.png](screenshots/w2-du-bao-mobile.png) — Dự báo trên mobile.
- [w2-kakeibo-desktop.png](screenshots/w2-kakeibo-desktop.png) — Kakeibo trên desktop.
- [w2-kakeibo-mobile.png](screenshots/w2-kakeibo-mobile.png) — Kakeibo trên mobile.
- [w2-ke-hoach-desktop.png](screenshots/w2-ke-hoach-desktop.png) — Kế hoạch trên desktop.
- [w2-ke-hoach-mobile.png](screenshots/w2-ke-hoach-mobile.png) — Kế hoạch trên mobile.
- [w2-khop-desktop.png](screenshots/w2-khop-desktop.png) — Khớp kế hoạch trên desktop.
- [w2-khop-mobile.png](screenshots/w2-khop-mobile.png) — Khớp kế hoạch trên mobile.
- [w2-khop-tu-giao-dich-desktop.png](screenshots/w2-khop-tu-giao-dich-desktop.png) — Khớp từ giao dịch trên desktop.
- [w2-khop-tu-giao-dich-mobile.png](screenshots/w2-khop-tu-giao-dich-mobile.png) — Khớp từ giao dịch trên mobile.
- [w2-mau-ngan-sach-desktop.png](screenshots/w2-mau-ngan-sach-desktop.png) — Mẫu ngân sách trên desktop.
- [w2-mau-ngan-sach-mobile.png](screenshots/w2-mau-ngan-sach-mobile.png) — Mẫu ngân sách trên mobile.
- [w2-mau-ngan-sach-xem-truoc-desktop.png](screenshots/w2-mau-ngan-sach-xem-truoc-desktop.png) — Xem trước mẫu ngân sách trên desktop.
- [w2-mau-ngan-sach-xem-truoc-mobile.png](screenshots/w2-mau-ngan-sach-xem-truoc-mobile.png) — Xem trước mẫu ngân sách trên mobile.
- [w2-mo-phong-desktop.png](screenshots/w2-mo-phong-desktop.png) — Mô phỏng khoản mua trên desktop.
- [w2-mo-phong-mobile.png](screenshots/w2-mo-phong-mobile.png) — Mô phỏng khoản mua trên mobile.
- [w2-quy-chi-tiet-desktop.png](screenshots/w2-quy-chi-tiet-desktop.png) — Chi tiết quỹ trên desktop.
- [w2-quy-chi-tiet-mobile.png](screenshots/w2-quy-chi-tiet-mobile.png) — Chi tiết quỹ trên mobile.
- [w2-quy-muc-tieu-desktop.png](screenshots/w2-quy-muc-tieu-desktop.png) — Quỹ mục tiêu trên desktop.
- [w2-quy-muc-tieu-mobile.png](screenshots/w2-quy-muc-tieu-mobile.png) — Quỹ mục tiêu trên mobile.
- [w2-the-desktop.png](screenshots/w2-the-desktop.png) — Sao kê thẻ trên desktop.
- [w2-the-mobile.png](screenshots/w2-the-mobile.png) — Sao kê thẻ trên mobile.
- [w2-them-lich-desktop.png](screenshots/w2-them-lich-desktop.png) — Thêm lịch định kỳ trên desktop.
- [w2-them-lich-mobile.png](screenshots/w2-them-lich-mobile.png) — Thêm lịch định kỳ trên mobile.

</details>

<details>
<summary>Đợt 3</summary>

- [w3-bao-cao-desktop.png](screenshots/w3-bao-cao-desktop.png) — Báo cáo phần thực sự chịu trên desktop.
- [w3-bao-cao-mobile.png](screenshots/w3-bao-cao-mobile.png) — Báo cáo phần thực sự chịu trên mobile.
- [w3-bao-cao-trong-desktop.png](screenshots/w3-bao-cao-trong-desktop.png) — Báo cáo thiếu dữ liệu trên desktop.
- [w3-bao-cao-trong-mobile.png](screenshots/w3-bao-cao-trong-mobile.png) — Báo cáo thiếu dữ liệu trên mobile.
- [w3-bao-cao-vi-desktop.png](screenshots/w3-bao-cao-vi-desktop.png) — Báo cáo biến động trong ví trên desktop.
- [w3-bao-cao-vi-mobile.png](screenshots/w3-bao-cao-vi-mobile.png) — Báo cáo biến động trong ví trên mobile.
- [w3-canh-bao-desktop.png](screenshots/w3-canh-bao-desktop.png) — Cảnh báo trên desktop.
- [w3-canh-bao-mobile.png](screenshots/w3-canh-bao-mobile.png) — Cảnh báo trên mobile.
- [w3-chia-tien-desktop.png](screenshots/w3-chia-tien-desktop.png) — Chi tiết chia tiền trên desktop.
- [w3-chia-tien-form-desktop.png](screenshots/w3-chia-tien-form-desktop.png) — Form chia tiền trên desktop.
- [w3-chia-tien-form-mobile.png](screenshots/w3-chia-tien-form-mobile.png) — Form chia tiền trên mobile.
- [w3-chia-tien-mobile.png](screenshots/w3-chia-tien-mobile.png) — Chi tiết chia tiền trên mobile.
- [w3-doi-soat-desktop.png](screenshots/w3-doi-soat-desktop.png) — Đối soát còn chênh trên desktop.
- [w3-doi-soat-khop-desktop.png](screenshots/w3-doi-soat-khop-desktop.png) — Đối soát khớp trên desktop.
- [w3-doi-soat-khop-mobile.png](screenshots/w3-doi-soat-khop-mobile.png) — Đối soát khớp trên mobile.
- [w3-doi-soat-mobile.png](screenshots/w3-doi-soat-mobile.png) — Đối soát còn chênh trên mobile.
- [w3-khoi-phuc-ket-qua-desktop.png](screenshots/w3-khoi-phuc-ket-qua-desktop.png) — Kết quả khôi phục trên desktop.
- [w3-khoi-phuc-ket-qua-mobile.png](screenshots/w3-khoi-phuc-ket-qua-mobile.png) — Kết quả khôi phục trên mobile.
- [w3-khoi-phuc-xac-nhan-desktop.png](screenshots/w3-khoi-phuc-xac-nhan-desktop.png) — Xác nhận khôi phục trên desktop.
- [w3-khoi-phuc-xac-nhan-mobile.png](screenshots/w3-khoi-phuc-xac-nhan-mobile.png) — Xác nhận khôi phục trên mobile.
- [w3-nguoi-desktop.png](screenshots/w3-nguoi-desktop.png) — Danh sách người trên desktop.
- [w3-nguoi-mobile.png](screenshots/w3-nguoi-mobile.png) — Danh sách người trên mobile.
- [w3-nhan-lai-desktop.png](screenshots/w3-nhan-lai-desktop.png) — Liên kết khoản nhận lại trên desktop.
- [w3-nhan-lai-mobile.png](screenshots/w3-nhan-lai-mobile.png) — Liên kết khoản nhận lại trên mobile.
- [w3-nhap-anh-xa-desktop.png](screenshots/w3-nhap-anh-xa-desktop.png) — Ánh xạ cột CSV trên desktop.
- [w3-nhap-anh-xa-mobile.png](screenshots/w3-nhap-anh-xa-mobile.png) — Ánh xạ cột CSV trên mobile.
- [w3-nhap-chon-tep-desktop.png](screenshots/w3-nhap-chon-tep-desktop.png) — Chọn tệp CSV trên desktop.
- [w3-nhap-chon-tep-mobile.png](screenshots/w3-nhap-chon-tep-mobile.png) — Chọn tệp CSV trên mobile.
- [w3-nhap-ket-qua-desktop.png](screenshots/w3-nhap-ket-qua-desktop.png) — Kết quả nhập CSV trên desktop.
- [w3-nhap-ket-qua-mobile.png](screenshots/w3-nhap-ket-qua-mobile.png) — Kết quả nhập CSV trên mobile.
- [w3-nhap-kiem-tra-desktop.png](screenshots/w3-nhap-kiem-tra-desktop.png) — Kiểm tra dòng CSV trên desktop.
- [w3-nhap-kiem-tra-mobile.png](screenshots/w3-nhap-kiem-tra-mobile.png) — Kiểm tra dòng CSV trên mobile.
- [w3-nhap-nghi-trung-desktop.png](screenshots/w3-nhap-nghi-trung-desktop.png) — Dòng CSV nghi trùng trên desktop.
- [w3-nhap-nghi-trung-mobile.png](screenshots/w3-nhap-nghi-trung-mobile.png) — Dòng CSV nghi trùng trên mobile.
- [w3-nhap-xac-nhan-desktop.png](screenshots/w3-nhap-xac-nhan-desktop.png) — Xác nhận nhập CSV trên desktop.
- [w3-nhap-xac-nhan-mobile.png](screenshots/w3-nhap-xac-nhan-mobile.png) — Xác nhận nhập CSV trên mobile.
- [w3-quy-tac-desktop.png](screenshots/w3-quy-tac-desktop.png) — Quy tắc danh mục trên desktop.
- [w3-quy-tac-mobile.png](screenshots/w3-quy-tac-mobile.png) — Quy tắc danh mục trên mobile.
- [w3-sao-luu-desktop.png](screenshots/w3-sao-luu-desktop.png) — Sao lưu và khôi phục trên desktop.
- [w3-sao-luu-mobile.png](screenshots/w3-sao-luu-mobile.png) — Sao lưu và khôi phục trên mobile.
- [w3-sao-luu-phien-ban-desktop.png](screenshots/w3-sao-luu-phien-ban-desktop.png) — Cảnh báo phiên bản backup trên desktop.
- [w3-sao-luu-phien-ban-mobile.png](screenshots/w3-sao-luu-phien-ban-mobile.png) — Cảnh báo phiên bản backup trên mobile.
- [w3-sao-luu-tep-loi-desktop.png](screenshots/w3-sao-luu-tep-loi-desktop.png) — Lỗi tệp sao lưu trên desktop.
- [w3-sao-luu-tep-loi-mobile.png](screenshots/w3-sao-luu-tep-loi-mobile.png) — Lỗi tệp sao lưu trên mobile.
- [w3-xuat-csv-desktop.png](screenshots/w3-xuat-csv-desktop.png) — Xuất CSV trên desktop.
- [w3-xuat-csv-mobile.png](screenshots/w3-xuat-csv-mobile.png) — Xuất CSV trên mobile.

</details>

<details>
<summary>Tiết kiệm</summary>

- [savings-da-luu-desktop.png](screenshots/savings-da-luu-desktop.png) — Kịch bản đã lưu trên desktop.
- [savings-da-luu-mobile.png](screenshots/savings-da-luu-mobile.png) — Kịch bản đã lưu trên mobile.
- [savings-dao-han-desktop.png](screenshots/savings-dao-han-desktop.png) — Đáo hạn trên desktop.
- [savings-dao-han-mobile.png](screenshots/savings-dao-han-mobile.png) — Đáo hạn trên mobile.
- [savings-lai-suat-desktop.png](screenshots/savings-lai-suat-desktop.png) — Bảng lãi suất trên desktop.
- [savings-lai-suat-mobile.png](screenshots/savings-lai-suat-mobile.png) — Bảng lãi suất trên mobile.
- [savings-may-tinh-desktop.png](screenshots/savings-may-tinh-desktop.png) — Máy tính trên desktop.
- [savings-may-tinh-mobile.png](screenshots/savings-may-tinh-mobile.png) — Máy tính trên mobile.
- [savings-so-sanh-desktop.png](screenshots/savings-so-sanh-desktop.png) — So sánh cách gửi trên desktop.
- [savings-so-sanh-mobile.png](screenshots/savings-so-sanh-mobile.png) — So sánh cách gửi trên mobile.
- [savings-tinh-nguoc-desktop.png](screenshots/savings-tinh-nguoc-desktop.png) — Tính ngược trên desktop.
- [savings-tinh-nguoc-mobile.png](screenshots/savings-tinh-nguoc-mobile.png) — Tính ngược trên mobile.

</details>

<details>
<summary>Đơn vị tiền</summary>

- [currency-chao-mung-desktop.png](screenshots/currency-chao-mung-desktop.png) — Chào mừng trên desktop.
- [currency-chao-mung-mobile.png](screenshots/currency-chao-mung-mobile.png) — Chào mừng trên mobile.
- [currency-doi-don-vi-desktop.png](screenshots/currency-doi-don-vi-desktop.png) — Đổi đơn vị trên desktop.
- [currency-doi-don-vi-mobile.png](screenshots/currency-doi-don-vi-mobile.png) — Đổi đơn vị trên mobile.
- [currency-ngan-sach-desktop.png](screenshots/currency-ngan-sach-desktop.png) — Ngân sách trên desktop.
- [currency-ngan-sach-mobile.png](screenshots/currency-ngan-sach-mobile.png) — Ngân sách trên mobile.
- [currency-tong-quan-desktop.png](screenshots/currency-tong-quan-desktop.png) — Tổng quan trên desktop.
- [currency-tong-quan-mobile.png](screenshots/currency-tong-quan-mobile.png) — Tổng quan trên mobile.
- [currency-xac-nhan-desktop.png](screenshots/currency-xac-nhan-desktop.png) — Xác nhận quy đổi trên desktop.
- [currency-xac-nhan-mobile.png](screenshots/currency-xac-nhan-mobile.png) — Xác nhận quy đổi trên mobile.
- [currency-xem-truoc-desktop.png](screenshots/currency-xem-truoc-desktop.png) — Xem trước quy đổi trên desktop.
- [currency-xem-truoc-mobile.png](screenshots/currency-xem-truoc-mobile.png) — Xem trước quy đổi trên mobile.

</details>
