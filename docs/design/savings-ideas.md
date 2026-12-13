# Sổ Tiền · Ý tưởng cho Máy tính lãi tiết kiệm

Người dùng cần biết mình sẽ có bao nhiêu tiền vào ngày cần dùng, mỗi tháng cần góp bao nhiêu và đổi lại họ phải chờ tiền đến khi nào. Tách **tổng cuối sau thuế** và **rút được không mất lãi** ngay từ kết quả đầu tiên. Mọi gợi ý đọc được từ [luật có ngưỡng và ví dụ](savings-rules.md). Xem [giao diện](savings-spec.md) và [nội dung tiếng Việt](copy-vi-savings.md).

## Năm việc nên làm trước

| Ưu tiên | Ý tưởng | Giá trị | Độ khó | Lý do và đầu ra tối thiểu |
| --- | --- | --- | --- | --- |
| 1 | So mở từng sổ với góp một sổ | Cao | Vừa | Trả lời câu hỏi chính bằng cùng ngày và cùng số tiền góp. Hiện gốc, lãi ròng, tổng cuối, chênh lệch và tiền rút được. Có đường cơ sở không kỳ hạn. |
| 2 | Tính ngược theo số tiền và thời gian | Cao | Vừa | Đổi mục tiêu thành mức góp nhỏ nhất theo từng chiến lược, hoặc tìm tháng đầu tiên đạt mục tiêu với mức góp hiện tại. Cho chuyển kết quả sang máy tính để kiểm lại. |
| 3 | So khả năng rút và tác động rút sớm | Cao | Vừa | Khi người dùng có ngày cần tiền, cho thấy thiếu bao nhiêu và phần chênh lãi nếu rút sớm. Nếu chưa biết chính sách ngân hàng, ghi đang dùng giả định thay vì đưa ra số chắc chắn. |
| 4 | Lịch đáo hạn và nhắc tái tục | Cao | Vừa | Giúp đối chiếu ngày, số tiền ra và cách tái tục cho từng khoản. Ban đầu lưu lịch mô phỏng và nhắc trong ứng dụng theo ngày đã chọn. |
| 5 | Bảng lãi suất nhiều sản phẩm và lưu kịch bản | Cao | Vừa | Nhập bảng lãi một lần, dùng lại khi so sánh, lưu mốc nguồn và bản lãi đã dùng. Khi lãi thay đổi có thể tạo bản mô phỏng mới và mở lại kết quả cũ đúng giả định lúc lưu. |

## Mở rộng theo giá trị và độ khó

| Hạng | Ý tưởng | Giá trị | Độ khó | Hành vi và lý do |
| --- | --- | --- | --- | --- |
| 6 | Liên kết Quỹ mục tiêu | Cao | Thấp | Lấy mục tiêu, hạn và phần đã dành vào phép tính sau khi người dùng chọn. Cho chọn dùng số tiền hiện có làm khoản ban đầu hoặc tính riêng phần còn thiếu. Mỗi cách đều hiện phép tính để tránh trừ vốn hai lần. |
| 7 | Dành tiền theo ngày cần dùng | Cao | Vừa | Nhập số cần rút và ngày cần. So tiền rút được với nhu cầu, rồi thử giữ bớt ở không kỳ hạn hoặc đổi kỳ hạn của phần còn lại. |
| 8 | Bậc thang kỳ hạn | Cao | Cao | Chia cùng một tổng tiền qua các kỳ hạn rồi xem lịch đáo hạn và khoản rút được theo tháng. Đáng làm khi nhiều tài khoản có ngày cần tiền khác nhau hoặc một lần đáo hạn tạo khoảng trống dài. |
| 9 | Ba kịch bản lãi suất | Cao | Vừa | Giữ đúng lãi đã nhập cho kỳ cố định đang chạy. Kịch bản thấp, gốc và cao do người dùng nhập cho khoản mới, kỳ tái tục hoặc tiền chờ có lãi biến đổi. So độ nhạy theo yên, không gán xác suất. |
| 10 | Biểu đồ tăng trưởng gốc và lãi | Vừa | Thấp | Vẽ gốc lũy kế và phần lãi ròng, có lựa chọn hiển thị **Lãi ròng** riêng khi lãi quá nhỏ so với gốc. Dùng bảng cùng dữ liệu để đọc từng tháng. |
| 11 | Gửi định kỳ thành kế hoạch Dòng tiền | Cao | Cao | Từ kịch bản đã lưu mở bản xem trước kế hoạch, chọn tài khoản và phạm vi thanh khoản. Chỉ tạo kế hoạch sau xác nhận riêng. Chuyển giữa hai tài khoản thanh khoản không giảm tổng thanh khoản. Phần gửi ra ngoài phạm vi thanh khoản xuất hiện một lần dưới dạng dòng ra, phần đã giữ cho quỹ được đối trừ tương ứng. [Quỹ mục tiêu và dòng tiền](wave2-spec.md#2-quỹ-mục-tiêu). |
| 12 | Nhắc giới hạn bảo hiểm tiền gửi | Cao | Vừa | Nhập tổng gốc đủ điều kiện cùng tên người gửi và cùng pháp nhân ngân hàng, kể cả tài khoản khác và khoản dự kiến. Tại Nhật, mức chung cho tiền gửi thông thường đủ điều kiện là gốc ¥10.000.000 mỗi người ở mỗi tổ chức cùng lãi được bảo vệ theo quy định. Tiền gửi thanh toán đủ điều kiện có cơ chế bảo vệ toàn bộ. Dữ liệu thiếu chỉ cho thấy phần đã khai, tránh kết luận an toàn. [Cơ quan Dịch vụ Tài chính Nhật Bản](https://www.fsa.go.jp/policy/payoff/index.html). |
| 13 | Lạm phát và sức mua | Vừa | Vừa | Nhập giả định lạm phát. Hiện sức mua ở cuối kỳ quy về ngày bắt đầu, song song với số yên danh nghĩa. Với mục tiêu theo giá hôm nay, có thể trượt ngày mục tiêu hoặc tăng mức cần có theo cùng giả định. |
| 14 | So thuế và giải thích NISA | Vừa | Thấp | Biểu diễn lãi trước thuế, thuế quốc gia/địa phương và lãi ròng. Cho đổi hồ sơ thuế để thấy tác động. NISA chỉ xuất hiện trong mục giải thích là khuôn khổ miễn thuế cho đầu tư đủ điều kiện, còn tiền gửi dùng hồ sơ thuế tiền gửi. Giá trị đầu tư có thể giảm. Không dùng NISA làm hàng so sánh lợi suất hoặc tự chọn miễn thuế tiền gửi. [Thuế lãi tiền gửi](https://www.nta.go.jp/publication/pamph/koho/kurashi/html/04_5.htm) · [NISA và rủi ro đầu tư](https://www.fsa.go.jp/policy/nisa2/invest/index.html). |
| 15 | Quy tắc 72 | Thấp | Thấp | Thẻ giải thích tùy chọn khi người dùng muốn hiểu lãi kép. Lấy 72 chia cho lãi suất phần trăm một năm để ước lượng số năm nhân đôi của một khoản cố định, lãi dương và nhập gốc. Không dùng để tính ngày mục tiêu, nhất là lãi thấp, có góp thêm hoặc chịu thuế. |

Các đề xuất mở rộng dùng dữ liệu người dùng nhập và ví dụ hư cấu. Khi một tính năng cần mô hình ngoài D15, chỉ hiển thị kết quả sau khi mô hình đó được hỗ trợ và nguồn giả định đã được ghi trên giao diện.
