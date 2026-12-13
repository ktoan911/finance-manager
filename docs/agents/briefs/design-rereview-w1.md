Rà lại ảnh chụp Đợt 1 sau khi sửa UI-1..UI-10, và xác nhận các trạng thái vượt ngân sách, kỳ nguồn thiếu, kỳ đã chốt

## Vai trò
Agent thiết kế (vai ChatGPT): đánh giá ảnh chụp giao diện. Không viết code ứng dụng.

## Đọc trước
`docs/design/review-w1-screenshots.md` (báo cáo vòng trước, mã UI-1..UI-10), `docs/design/*` (spec, tokens, typography, charts, copy-vi).

## Ảnh (docs/screenshots/, dữ liệu hư cấu)
20 ảnh, mỗi màn hình có bản desktop 1440×900 và mobile 390×844:
- tong-quan, giao-dich, them-giao-dich, ngan-sach, ung-ky-sau, dong-tien, chao-mung;
- ảnh mới: ngan-sach-vuot (vượt hạn mức), ung-ky-sau-thieu (kỳ nguồn sẽ thiếu), ngan-sach-da-chot (Số liệu khi chốt và Hiện tại).

Frontend báo các thay đổi sau:
- UI-1: ô ngày dạng dd/mm/yyyy.
- UI-2: kế hoạch theo đúng khoảng lọc, nhóm Quá hạn riêng.
- UI-3: nút nổi nằm trong dải riêng phía trên thanh dưới.
- UI-4: Tổng quan chỉ hiện 4 mục cần chú ý, dòng Bù kỳ sau đặt ngay dưới.
- UI-5: vùng bấm ≥ 44 px.
- UI-6: nhãn 12 px.
- UI-7: khe giữa các cột.
- UI-8: trục ghi ¥1.000.000 trên desktop, "¥1 triệu" trên mobile.
- UI-9: thanh lưu cố định.
- UI-10: khoảng qua năm ghi năm ở cả hai đầu.

## Đầu ra
- Cập nhật `docs/design/review-w1-screenshots.md`, thêm mục "Vòng 2": từng UI-1..10 là Đạt hoặc Chưa đạt, kèm lý do.
- Đánh giá ba trạng thái mới: vượt ngân sách có chữ + số không chỉ dựa vào màu; cảnh báo kỳ nguồn thiếu đủ rõ trước khi xác nhận; panel kỳ đã chốt dễ hiểu.
- Phát hiện mới đánh mã UI-11…, có mức độ và đề xuất sửa cụ thể.
- Kết luận cuối: "Đạt nghiệm thu giao diện Đợt 1" hoặc "Chưa đạt" kèm danh sách chặn.
- Chỉ sửa `docs/design/**`. Commit rồi gửi `worker_done` kèm kết luận.
