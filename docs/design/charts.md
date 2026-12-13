# Biểu đồ và bảng số liệu

Hiện số đã định dạng theo JPY và ngày nghiệp vụ Tokyo. Trục tiền có thể giảm số nhãn để vừa màn hình. Tooltip, bảng, nhãn vượt và các KPI đều ghi đầy đủ số tiền.

| Khối | Dạng và màu | Chú giải và bảng tương đương |
| --- | --- | --- |
| Số dư hiện tại, Còn tiêu được đến kỳ lương | Thẻ số. Nút mở giá trị cấu thành, dùng `--negative` kèm mô tả khi thiếu hụt. | Số dư theo tài khoản hoặc dòng cấu thành, có tên, ngày, dấu, số tiền và liên kết tới bản ghi. |
| Dòng tiền · Tổng quan và Dòng tiền | Đường số dư cuối ngày. **Thực tế** nét liền `--chart-1`, **Dự báo** nét đứt `--forecast`. Cùng trục ngày và số tiền. | Chú giải chứa mẫu nét, bảng có Ngày, Thực tế, Dự báo, Mốc và nút xem các khoản ngày đó. |
| Ngân sách theo danh mục | Thanh ngang tỷ lệ đã chi/hạn mức sau điều chỉnh, màu `--chart-1`; phần vượt có vạch phân cách, kẻ sọc và `--over-budget`. | Bảng/thẻ có Danh mục, Đã chi, Hạn mức sau điều chỉnh, Còn lại và trạng thái. Ví dụ **Vượt ¥6.000**. |
| Chi theo danh mục so với kỳ trước | Cặp thanh ngang, **Kỳ này** màu `--chart-1`, **Kỳ trước** màu `--chart-2` có đường viền hoặc hoa văn. Cùng thang đo và đường 0 để hỗ trợ hoàn tiền ròng. | Ghi rõ phạm vi từng kỳ, bảng có Danh mục, Chi kỳ này, Chi kỳ trước, Chênh lệch. Có link riêng từng kỳ tới các giao dịch tạo số. |
| Tiến độ quỹ · Đợt 2 | Thanh từ 0 đến mục tiêu, `--chart-1`, ghi số và tỉ lệ. | Danh sách mục tiêu, đã giữ, còn cần, hạn, số góp mỗi kỳ. |
| Báo cáo so sánh · Đợt 3 | Thanh nhóm cho các kỳ, `--chart-1` và `--chart-2`. `--chart-3`, `--chart-4`, `--chart-5` lần lượt bổ sung cho chuỗi so sánh, có nhãn và họa tiết riêng. | Danh sách hoặc bảng cùng khoảng dữ liệu, các cột loại khoản/cửa hàng và liên kết giao dịch gốc. |

## Số dư theo ngày

- Dữ liệu thực tế và dự báo nối ở số dư hiện tại. Nếu hôm nay đã có giao dịch, điểm neo của thực tế là **Số dư hiện tại** đến lúc xem. Điểm dự báo hôm nay là **Dự kiến cuối ngày**, sau khi cộng/trừ các khoản còn hiệu lực hôm nay và phản ánh các khoản quá hạn theo mô hình D7. Dùng hai điểm riêng nếu giá trị khác nhau. Dữ liệu lịch sử dùng cuối ngày của mỗi ngày nghiệp vụ. Dùng đường gấp khúc, giữ khoảng trống khi thiếu điểm. Đường 0 và nhãn ngày rõ, trục cho phép số âm.
- Ngày có khoản đến hạn dùng hình thoi rỗng. Ngày thấp nhất dùng vòng tròn và nhãn **Thấp nhất · {ngày} · {số dư}**. Nếu nhiều ngày cùng thấp thì chọn ngày sớm nhất để gắn nhãn, bảng vẫn hiện mọi ngày. Ngày lương kế có đường dọc và nhãn **Ngày lương · {ngày}**. Khi nhiều mốc trùng ngày, gộp nhãn trên biểu đồ và liệt kê đầy đủ trong tooltip/bảng. Ngày thấp nhất âm kèm dòng **Thiếu {số tiền} ngày {ngày}** ở ngoài biểu đồ và link tới khoản liên quan.
- Trên mobile ưu tiên mốc thấp nhất và ngày lương, gom nhãn đến hạn lại khi chật. Vẽ biểu đồ khoảng 240 px cao ở 390 px, thưa nhãn trục để tránh đè. Desktop khoảng 320 px cao. Ở Tổng quan luôn ghi rõ đoạn dự báo theo mốc riêng nếu kỳ được chọn khác kỳ hiện tại. Khi hai khoảng rời nhau, hiển thị lịch sử được chọn và một phần dự báo hiện tại có ngày riêng để tránh nối qua khoảng trống.
- Trong tooltip, tiêu đề là ngày. Liệt kê **Thực tế {số dư}**, **Dự kiến cuối ngày {số dư}**, các khoản đến hạn kèm dấu và số tiền, trạng thái **Quá hạn** nếu có và nhãn **Ngày lương** vào đúng ngày. Chỉ hiện mục có dữ liệu. Số dự kiến theo ngày dựa trên dòng tiền, còn khoản dự phòng nằm trong bảng tính còn tiêu được.

## Ngân sách và so sánh

- Mẫu **Đã chi ¥36.000 / Hạn mức sau điều chỉnh ¥30.000 · Vượt ¥6.000** áp dụng trước khi bù. Sau khi chuyển ¥2.000 và ứng ¥4.000, hiện **Đã chi ¥36.000 / Hạn mức sau điều chỉnh ¥36.000 · Còn ¥0**. Mọi giá trị dùng từ cùng phép tính ngân sách D6.
- Khi hạn mức ≤ ¥0 hoặc chi ròng âm do hoàn tiền, thay tỷ lệ phần trăm bằng số thực và giải thích như **Chưa có hạn mức**, **Hạn mức sau điều chỉnh âm** hoặc **Hoàn tiền ròng** theo ngữ cảnh. Luôn cho xem số chi, hạn mức, số còn lại và chênh vượt nếu có. Nếu quá thang, ghi phần vượt đầy đủ bằng chữ và số.
- Trước khi có đủ kỳ so sánh, ghi **Chưa có dữ liệu kỳ trước**. Khi đã có cả hai, tooltip cho biết hai mốc, hai số và chênh lệch. Nếu kỳ trước có chi bằng ¥0, ghi mức thay đổi bằng tiền, để phần trăm là **—** kèm chú thích **Không có mẫu số để tính tỷ lệ**.

## Tương tác và khả năng tiếp cận

- Mỗi biểu đồ có tiêu đề, dòng tóm tắt mốc chính và nút **Xem bảng số liệu** ngay sau chú giải. Bảng dùng tiêu đề cột, phần số căn phải, ngày và tên danh mục có liên kết. Với mobile, bảng dài có thể thành danh sách có tên trường. Dữ liệu, bộ lọc và trạng thái chọn đồng bộ giữa biểu đồ và bảng.
- Tooltip hiện khi rê chuột, focus điểm hoặc chạm. Chạm lần nữa ngoài vùng hay nhấn Escape để đóng. Dùng phím trái/phải hoặc nút **Ngày trước** / **Ngày sau** để duyệt điểm theo thứ tự, Home/End để tới đầu/cuối nếu dùng vùng điều hướng biểu đồ. Enter mở chi tiết khi điểm tương ứng có hành động. Thông báo ngày và giá trị đang chọn bằng vùng thông báo lịch sự.
- Khi bảng là cách tương tác chính cho công nghệ hỗ trợ, ẩn phần hình trang trí để tránh đọc trùng. Dùng mẫu nét, hình dạng, nhãn và số ngay trên giao diện cho các trạng thái cần hiểu. Màu nét đã kiểm trên nền `--card` theo [bảng màu](tokens.css). Đường lưới dùng `--border`, đường 0 dùng màu đủ tương phản như `--input`.
- Ưu tiên tắt chuyển động với `prefers-reduced-motion`. Trạng thái chưa tải xong giữ cùng chiều cao vùng biểu đồ. Thiếu dữ liệu dùng thông báo và bảng với giá trị thiếu được ghi rõ.
