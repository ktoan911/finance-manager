# Chữ, lưới và điều hướng bàn phím

## Chữ và số

Dùng **Inter** cho nội dung và số liệu. Font có đủ ký tự tiếng Việt, dấu rõ ở cỡ nhỏ và bộ chữ số cùng độ rộng ở mọi độ đậm. Tải font biến thiên qua `Inter` từ `next/font/google`, dùng `subsets: ["latin", "vietnamese"]`, `display: "swap"` và CSS variable `--font-sans`. Dùng `lang="vi"` ở phần tử gốc, fallback `system-ui, sans-serif`. Kiểm trực quan với “Quỹ mục tiêu · Số dư dự kiến · Kỳ đã chốt” và ký hiệu “¥ −”. [Inter và chữ số tabular](https://rsms.me/inter/), [Google Fonts](https://fonts.google.com/specimen/Inter), [tích hợp next/font](https://nextjs.org/docs/app/api-reference/components/font).

| Vai trò | Desktop cỡ / dòng | Mobile cỡ / dòng | Độ đậm |
| --- | --- | --- | --- |
| KPI chính | 48/56 px | 36/44 px | 700 |
| KPI phụ | 28/36 px | 24/32 px | 650 |
| Tên trang | 32/40 px | 26/34 px | 700 |
| Tiêu đề khối | 20/28 px | 18/26 px | 650 |
| Thân, ô nhập | 16/24 px | 16/24 px | 400 |
| Bảng, nhãn, nút | 14/20 px | 14/20 px | 400–600 |
| Chú thích ngày, trục, nhãn thanh dưới | 12/18 px | 12/18 px | 500 |

Dùng `rem` cho cỡ chữ và khoảng dòng tương ứng để hỗ trợ phóng to. Mọi tiền, ngày, phần trăm và điểm biểu đồ dùng `font-variant-numeric: tabular-nums`. Căn phải tiêu đề và ô số của cùng một cột, căn trái văn bản. Nút số vẫn giữ dáng liên kết và có gạch chân khi focus/hover. Hiện nguyên số yên như **¥36.000** hoặc **−¥4.000** theo D3, giữ dấu và đơn vị cùng dòng. Thẻ KPI với số dài dùng cỡ 28/36 px hoặc chiếm nguyên hàng. Tách nhãn trạng thái xuống dòng để số vẫn đọc đủ khi phóng to. Ngày hiển thị `dd/MM`, thêm năm theo D12 và ghi năm ở cả hai đầu nếu khoảng qua năm.

## Lưới và vùng chạm

| Chiều rộng | Vỏ giao diện | Lưới nội dung |
| --- | --- | --- |
| Từ 1200 px | Sidebar 224 px. Nội dung có lề 32 px, rộng tối đa 1280 px. Tại 1440 px còn 1152 px cho lưới. | 12 cột, khe 24 px. Biểu đồ chính 8 cột, danh mục 4 cột. |
| 1024–1199 px | Sidebar 200 px, lề 24 px. | 8 cột, khe 20 px. KPI chính 4 cột, KPI phụ mỗi thẻ 2 cột. Ngân sách chuyển sang bảng rút gọn có mở chi tiết khi thiếu chỗ. |
| 768–1023 px | Điều hướng dưới, lề 24 px. | 8 cột, khe 16 px. Biểu đồ và bảng có thể trải nguyên hàng. |
| Dưới 768 px | Điều hướng dưới, lề 16 px. Tại 390 px nội dung rộng 358 px. | 4 cột, khe 12 px. Khối chính 4 cột, KPI phụ 2 cột nếu đủ chỗ. |

Khoảng cách dùng bội số 4, ưu tiên 4/8/12/16/24/32/48 px. Padding thẻ phổ biến 20–24 px ở desktop và 16 px ở mobile. Ngăn biểu mẫu desktop rộng 480–560 px, form thiết lập tối đa 680 px. Menu nhanh và bộ lọc mobile mở từ dưới, form nhập dài dùng toàn màn hình. Dưới 1024 px dùng danh sách mở rộng thay bảng ngân sách rộng. Các bảng dữ liệu dài có vùng cuộn riêng, tiêu đề rõ, bảng và danh sách mobile cùng thứ tự dữ liệu. Khi phóng to, giữ nội dung có thể cuộn dọc và tự sắp cột.

Mọi nút, liên kết độc lập, ô chọn, phân trang và nút icon có vùng chạm tối thiểu 44 × 44 px. Hàng dữ liệu tương tác cao tối thiểu 44 px. Thanh dưới cao khoảng 64 px cộng `safe-area-inset-bottom`. Nút **Thêm giao dịch** cao ít nhất 44 px, cách cạnh phải 16 px và đáy thanh 8 px về phía trên. Chừa khoảng cuộn cuối màn đủ cho cả nút, thanh dưới và vùng an toàn. Form cuộn riêng và dịch nút lưu lên trên bàn phím khi hệ điều hành thu nhỏ vùng nhìn.

## Bàn phím và focus

- Có liên kết **Bỏ qua điều hướng** tới nội dung chính. Thứ tự Tab theo thứ tự đọc. Enter kích hoạt link/nút, Space kích hoạt nút. Dùng phím mũi tên cho thành phần chọn có hành vi bàn phím chuẩn, Tab để ra khỏi nhóm.
- Dùng `:focus-visible` với đường viền 2 px từ `--ring` hoặc `--sidebar-ring`, cách phần tử 2 px. Để khoảng hở cùng màu bề mặt giúp thấy vòng focus ở nút chính và nút phá hủy. Cho phép màu hệ điều hành ở chế độ tương phản cao. Thiết lập khoảng cuộn tránh header, thanh dưới và nút nổi che focus. [WCAG 2.2 · Focus không bị che](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum).
- Hộp thoại giữ focus bên trong, Escape đóng hoặc mở xác nhận bỏ thay đổi nếu form bẩn. Form thông thường đưa focus tới tiêu đề hoặc trường đầu tiên. Hộp thoại có hành động nhạy cảm đưa focus vào **Hủy** hoặc **Quay lại**. Đóng lớp nổi trả focus về nút mở, hoặc mục gần nhất nếu hàng vừa biến mất. [Mẫu hộp thoại WAI-ARIA](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).
- Label luôn nhìn thấy và liên kết với trường. Mô tả/lỗi gắn bằng `aria-describedby`, lỗi nhập có `aria-invalid`. Khi gửi sai, focus trường lỗi đầu tiên. Phản hồi thành công dùng vùng thông báo lịch sự và lỗi chặn dùng thông báo ưu tiên. Lập danh sách thao tác lỗi ngay trong hộp thoại.
- Dùng `--input` cho viền trường, `--border` cho đường phân cách, cặp token bề mặt và chữ theo [bảng màu](tokens.css). Chữ placeholder dùng `--muted-foreground` đầy đủ độ đục. Áp dụng ngưỡng 4,5:1 cho chữ và 3:1 cho dấu hiệu điều khiển cần thấy. Các tỉ lệ đã đo theo từng cặp token. [Tương phản chữ](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [tương phản thành phần](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html), [token shadcn/ui](https://ui.shadcn.com/docs/theming).
