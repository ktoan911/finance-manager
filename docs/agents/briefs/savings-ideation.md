Ý tưởng, thiết kế và nội dung: Máy tính lãi tiết kiệm (mở từng sổ hay gửi góp một sổ, gợi ý, tính ngược)

## Vai trò
Bạn là agent **thiết kế và sáng tạo** (vai ChatGPT). Chủ dự án giao riêng cho bạn phần **nghĩ thêm**. Kỹ sư Claude đang viết lõi tính toán song song theo D15; đề xuất của bạn sẽ được điều phối duyệt rồi đưa vào bước sau.

## Yêu cầu của chủ dự án (nguyên văn ý)
Nhập lãi suất ngân hàng gửi tiết kiệm theo năm, tính tổng tiền sẽ tiết kiệm được sau một khoảng thời gian tùy chọn. Có phần so sánh:
- gửi riêng (mở từng sổ tiết kiệm) thì tổng bao nhiêu;
- gửi cùng vào một sổ từng tháng thì tổng bao nhiêu.

Thêm một số so sánh và gợi ý nên gửi thế nào; muốn tiết kiệm được X thì mỗi tháng phải gửi bao nhiêu; "vân vân, tự nghĩ thêm".

## Đọc trước
`docs/decisions.md` mục **D15** (quy ước tính đã chốt), D3, D4, D13; `docs/design/*` (token, giọng văn, component); `docs/design/wave2-spec.md` phần Quỹ mục tiêu. Bối cảnh: người dùng sống ở Nhật, dùng JPY. Lãi tiền gửi chịu thuế 20,315 %. Ngân hàng Nhật có 定期預金, 積立定期預金, lãi nửa năm nhập gốc cho kỳ hạn dài, tái tục tự động.

## Phạm vi sở hữu
Chỉ được sửa `docs/design/savings-*.md` và `docs/design/assets/savings-*.svg` (nếu cần). Không viết code ứng dụng.

## Đầu ra
1. `docs/design/savings-ideas.md`: danh sách ý tưởng mở rộng, xếp hạng theo giá trị và độ khó (cao/vừa/thấp), mỗi ý có lý do. Gợi ý hướng nghĩ:
   - Bậc thang kỳ hạn (laddering).
   - So sánh với lạm phát; lãi thực.
   - Ảnh hưởng của thuế; so với NISA như một mốc tham chiếu, chỉ ở mức giải thích, không khuyên đầu tư.
   - Rủi ro rút trước hạn.
   - Lịch đáo hạn và nhắc tái tục.
   - Chia tiền theo nhu cầu thanh khoản.
   - Kịch bản lãi suất thay đổi.
   - So sánh nhiều ngân hàng hoặc sản phẩm; lưu bảng lãi suất.
   - Liên kết với Quỹ mục tiêu và với "Còn tiêu được"; khoản gửi định kỳ thành kế hoạch dòng tiền.
   - Tính thời gian cần để đạt mục tiêu.
   - Biểu đồ tăng trưởng gốc và lãi.
   - Quy tắc 72, chỉ để giải thích.
   - Bảo hiểm tiền gửi 10 triệu yên mỗi ngân hàng (預金保険), có cảnh báo khi vượt.
   Không có AI hay chatbot. Mọi gợi ý là luật minh bạch.
2. `docs/design/savings-rules.md`: bộ **luật gợi ý** cụ thể, có thể kiểm thử. Mỗi luật gồm điều kiện, ngưỡng, thông điệp tiếng Việt, mức độ (thông tin, khuyên, cảnh báo) và ví dụ số hư cấu. Đánh giá quy ước D15: chỗ nào chưa sát thực tế ngân hàng Nhật (cách làm tròn, ngày tính lãi, lãi rút trước hạn, nửa năm nhập gốc) thì nêu đề xuất sửa kèm lý do.
3. `docs/design/savings-spec.md`: vị trí trong IA (đề xuất: mục riêng "Tiết kiệm" hoặc nằm trong Quỹ mục tiêu, có giải thích), wireframe ASCII 1440 và 390 cho các màn hình sau:
   - Bảng lãi suất theo kỳ hạn.
   - Máy tính.
   - So sánh chiến lược (bảng + biểu đồ, có bảng thay thế truy cập được).
   - Tính ngược.
   - Lịch đáo hạn.
   - Lưu kịch bản.
   Ghi đủ các trạng thái: trống, nhập sai, kỳ hạn vượt tầm nhìn, lãi suất 0, số rất lớn.
4. `docs/design/copy-vi-savings.md`: toàn bộ microcopy, gồm nhãn, giải thích công thức dễ hiểu, thông điệp của luật gợi ý, lỗi nhập.

## Hoàn thành khi
Có đủ 4 file, nhất quán với token và giọng văn hiện có. Commit `docs(design): ...` rồi gửi `worker_done`, kèm 5 ý tưởng bạn khuyên làm trước và mọi đề xuất sửa D15.
