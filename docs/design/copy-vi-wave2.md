# Nội dung tiếng Việt · Đợt 2

Dùng cùng giọng văn, cách thế biến, tiền và ngày trong [Nội dung tiếng Việt Đợt 1](copy-vi.md). Nhãn dưới đây đi cùng [đặc tả Đợt 2](wave2-spec.md). Hành động đang gửi dùng **Đang lưu…**, **Đang tính dự báo…**, **Đang áp dụng…** hoặc **Đang xác nhận…**. Khi mạng mất sau khi gửi, dùng **Chưa xác nhận được kết quả. Thử lại để kiểm tra trạng thái thao tác.**

## Dòng tiền và lịch định kỳ

| Vị trí | Nội dung |
| --- | --- |
| Điều hướng | Dự báo · Kế hoạch · Định kỳ · Thêm lịch định kỳ · Các lần trong khoảng · Chi tiết lịch |
| Bộ lọc | Tất cả loại · Hóa đơn · Lương thực nhận · Tất cả tài khoản · Đang chạy · Đã tạm dừng · Đã kết thúc · Nhập tay · Từ lịch định kỳ · Từ lịch thẻ |
| Bảng lịch | Tên lịch · Loại · Lặp lại · Lần kế tiếp · Số tiền · Trạng thái · Xem các lần đến hạn |
| Form | Thêm lịch định kỳ · Sửa lịch định kỳ · Tên lịch · Ví dụ: Tiền nhà · Tài khoản · Danh mục (không bắt buộc) · Số tiền (JPY) |
| Lương | Lương thực nhận (JPY) · Nhập số tiền về tài khoản sau các khoản khấu trừ. · Xác nhận lương theo từng lần · Tự xác nhận số tiền theo lịch |
| Tần suất | Lặp lại · Hằng tuần · Hằng tháng · Theo ngày nhận lương · Hằng năm · Thứ trong tuần · Ngày trong tháng · Ngày và tháng |
| Mốc | Bắt đầu · Kết thúc · Không có ngày kết thúc · Ngày kết thúc · Ngày hiệu lực |
| Xem trước | Ba lần đầu · Các ngày đến hạn: {danh sách ngày}. · Tháng này kết thúc ngày {ngày}, khoản được đặt vào ngày đó. · {số lượng} lần trong phạm vi dự báo. |
| Trạng thái lần | Từ lịch {tên} · Đã chỉnh riêng · Đã bỏ qua · Đã khớp · Quá hạn từ {ngày} · Thu chưa xác nhận · Xem trước, chưa tạo kế hoạch |
| Hành động | Lưu lịch · Sửa lần này · Sửa cả chuỗi · Bỏ qua lần này · Dùng lại lịch gốc · Tạm dừng lịch · Tiếp tục lịch · Kết thúc lịch · Quay lại |
| Phạm vi sửa | Từ lần đang xem · Từ lần tiếp theo · Thay đổi áp dụng cho {số lượng} lần từ {ngày}. Các lần đã khớp và các lần đã qua vẫn giữ trong lịch sử. · {số lượng} lần đã chỉnh riêng được giữ. |
| Trống và lỗi | Chưa có lịch định kỳ. Thêm hóa đơn hoặc lương để đưa vào kế hoạch. · Không có lịch khớp bộ lọc. · Không có lần đến hạn trong khoảng này. · Chưa tải được các lần đến hạn. · Tài khoản {tên} đã lưu trữ. Chọn tài khoản đang dùng để tiếp tục. |

| Kiểm tra khi lưu | Nội dung |
| --- | --- |
| Thiếu hoặc sai đầu vào | Nhập tên lịch. · Nhập số tiền nguyên yên lớn hơn 0. · Chọn tài khoản đang dùng. · Chọn tần suất và ngày đến hạn. · Chọn một ngày từ 1 đến 31. |
| Khoảng ngày | Ngày kết thúc phải từ ngày bắt đầu trở đi. · Không có lần đến hạn nào theo các mốc đã chọn. Kiểm tra ngày bắt đầu và kết thúc. |
| Gợi ý thu | Khoản thu chưa xác nhận sẽ xuất hiện trong Kế hoạch. Sau khi xác nhận, khoản này được cộng vào dự báo. |
| Bỏ qua lần | **Bỏ qua khoản {tên} ngày {ngày}?** Khoản này sẽ rời dự báo. · Quay lại / Bỏ qua lần này |
| Trở về lịch gốc | **Dùng lại lịch gốc cho ngày {ngày}?** Xem ngày và số tiền sau khi áp dụng. · Hủy / Dùng lại lịch gốc |
| Tạm dừng / tiếp tục | **Tạm dừng lịch {tên} từ {ngày}?** {số lượng} khoản tương lai sẽ rời dự báo. · **Tiếp tục lịch {tên} từ {ngày}?** Xem {số lượng} lần sẽ xuất hiện lại. · Hủy / Xác nhận |
| Kết thúc | **Kết thúc lịch {tên} vào {ngày}?** Các lần sau ngày này sẽ rời dự báo. · Hủy / Kết thúc lịch |
| Xung đột và lỗi | Lịch vừa thay đổi. Xem lại danh sách các lần bị ảnh hưởng. · Chưa lưu được lịch. Dữ liệu đang nhập vẫn còn. |
| Thành công | Đã lưu lịch. · Đã lưu lần ngày {ngày}. · Đã cập nhật chuỗi từ {ngày}. · Đã bỏ qua lần ngày {ngày}. · Đã dùng lại lịch gốc. · Đã tạm dừng lịch. · Đã tiếp tục lịch. · Đã kết thúc lịch. |

## Quỹ mục tiêu

| Vị trí | Nội dung |
| --- | --- |
| Danh sách | Quỹ mục tiêu · Tạo quỹ · Đang dùng · Đã lưu trữ · Tổng đang giữ · Đã đạt mục tiêu |
| Thẻ/chi tiết | Đang giữ · Số tiền mục tiêu · Còn cần · Hạn mục tiêu · {số lượng} kỳ còn lại · Gợi ý góp mỗi kỳ · Xem lịch góp · Lịch sử · Xem phân bổ liên quan |
| Form | Tạo quỹ · Sửa quỹ · Tên quỹ · Ví dụ: Du lịch · Số tiền mục tiêu (JPY) · Hạn mục tiêu (không bắt buộc) · Ghi chú (không bắt buộc) · Lưu quỹ |
| Nạp/rút | Nạp quỹ · Rút quỹ · Kỳ ngân sách · Nguồn tiền · Đích đến · Chưa phân bổ · Số tiền (JPY) · Lý do · Quỹ trước / sau · Còn tiêu được trước / sau |
| Hướng dẫn | Tiền nạp được giữ cho mục tiêu. Chuyển giữa hai tài khoản là thao tác riêng trong Giao dịch. · Khoản này đã được tính vào dòng tiền ra. Phép tính còn tiêu được chỉ trừ phần quỹ còn giữ. |
| Chưa có dữ liệu | Chưa có quỹ. Tạo quỹ để dành tiền cho một mục tiêu. · Quỹ này chưa có hoạt động. · Chưa đặt hạn. Thêm hạn để xem lịch góp. |
| Còn thiếu / hết hạn | Hết hạn ngày {ngày}. Còn cần {số tiền}. · Đổi hạn mục tiêu |
| Lỗi form | Nhập tên quỹ. · Nhập số tiền mục tiêu là số nguyên yên lớn hơn 0. · Hạn mục tiêu phải từ hôm nay trở đi. · Chọn kỳ ngân sách và nhập lý do. |
| Không đủ nguồn | Nguồn này còn {số tiền}. Giảm số tiền nạp hoặc đổi nguồn. · Quỹ đang giữ {số tiền}. Nhập số rút tối đa bằng số này. |
| Cảnh báo âm | Sau khi nạp, số còn tiêu được đến {ngày} là {số tiền âm}. · Xem cách tính · Quay lại / Vẫn nạp {số tiền} |
| Xác nhận nạp/rút | **Nạp {số tiền} vào {tên quỹ}?** · Nguồn: {tên nguồn}. Quỹ sẽ giữ {số tiền sau}. / **Rút {số tiền} khỏi {tên quỹ}?** · Khoản này sẽ về Chưa phân bổ của kỳ {khoảng ngày}. |
| Lưu trữ | **Lưu trữ {tên quỹ}?** · Lịch sử quỹ vẫn xem được. / Quỹ còn giữ {số tiền}. Rút hoặc xử lý số tiền đó trước. / {số lượng} danh mục còn chuyển dư vào quỹ này. Chọn đích mới trước khi lưu trữ. |
| Lỗi / kết quả | Số dư quỹ vừa đổi. Xem lại nguồn và số tiền. · Chưa lưu được quỹ. · Đã tạo quỹ. · Đã cập nhật quỹ. · Đã nạp {số tiền}. · Đã rút {số tiền}. · Đã lưu trữ quỹ. |

## Thẻ tín dụng

| Vị trí | Nội dung |
| --- | --- |
| Tab và hành động | Kỳ sao kê · Cài lịch thẻ · Kỳ sao kê trước · Kỳ sao kê sau · Xem kế hoạch · Ghi trả thẻ · Khớp giao dịch trả thẻ |
| KPI và dòng | Dư nợ hiện tại · Số dư có · Số phải trả kỳ sao kê · Còn phải trả · Đã trả · Chốt {ngày} · Trích {ngày} · Tài khoản trả · Giao dịch mua và hoàn · Lịch sử thanh toán |
| Form | Ngày chốt sao kê · Ngày trích nợ · Tháng trích · Cùng tháng chốt · Tháng sau · Tài khoản trả thẻ · Hiệu lực từ kỳ · Xem trước hai kỳ · Lưu lịch thẻ |
| Giải thích | Giao dịch mua tính vào ngày mua. Tiền rời tài khoản trả thẻ vào ngày thanh toán. · Kỳ sao kê tính đến hết ngày chốt. |
| Kế hoạch sẵn có | Đã có khoản kế hoạch {tên} ngày {ngày}. Dùng khoản này cho kỳ sao kê? · Xem khoản · Dùng kế hoạch hiện có |
| Chưa có dữ liệu | Chưa cài lịch thẻ. Đặt ngày chốt và ngày trích để xem kỳ sao kê và khoản trả dự kiến. · Chưa có giao dịch mua hoặc hoàn trong kỳ này. · Chưa có số dư đầu, kiểm tra số dư tài khoản. |
| Trạng thái | Dự kiến · Đã chốt · Đã trả một phần · Đã trả đủ · Quá hạn từ {ngày} · Chưa phân kỳ |
| Thiếu tiền | {tài khoản} dự kiến thiếu {số tiền} vào ngày trích {ngày}. · Xem dòng tiền ngày này |
| Kiểm tra | Chọn ngày từ 1 đến 31. · Ngày trích phải sau ngày chốt thực tế của kỳ. · Chọn tài khoản thanh toán đang dùng. |
| Lỗi và thành công | Chưa lưu được lịch thẻ. · Các khoản phải trả vừa đổi. Xem lại ngày trích và số còn lại. · Đã lưu lịch thẻ. · Đã ghi trả thẻ {số tiền}. · Còn phải trả {số tiền} vào {ngày}. |

## Khớp kế hoạch

| Vị trí | Nội dung |
| --- | --- |
| Mở thao tác | Khớp với giao dịch · Khớp với kế hoạch · Gợi ý · Tìm giao dịch · Xem hai khoản · Xác nhận khớp |
| Lý do gợi ý | Trùng tài khoản, số tiền và ngày. · Cùng tài khoản và số tiền, lệch {số ngày} ngày. · Giao dịch trả đúng thẻ và tài khoản thanh toán. |
| Kiểm tra | Hai khoản khác số tiền. Kiểm tra hoặc sửa khoản cần khớp. · Giao dịch này đã được khớp ở nơi khác. · Khoản kế hoạch đã hủy. · Chọn một giao dịch để tiếp tục. |
| Xem trước | Khoản kế hoạch {số tiền} ngày {ngày} sẽ rời dự báo. · Xem dự báo trước và sau |
| Trống / lỗi | Chưa có gợi ý. Mở bộ lọc để tìm giao dịch. · Không có giao dịch khớp bộ lọc. · Chưa tải được gợi ý. · Chưa xác nhận được liên kết. |
| Đã khớp | Đã khớp với {tên giao dịch}. · Xem giao dịch đã khớp · Xem kế hoạch đã khớp · Bỏ khớp |
| Xác nhận bỏ khớp | **Bỏ khớp hai khoản này?** Khoản dự kiến {số tiền} ngày {ngày} sẽ trở lại dự báo nếu còn hiệu lực. · Khoản này đã quá hạn từ {ngày}. · Hủy / Bỏ khớp |
| Liên kết mất hiệu lực | Thay đổi này làm hai khoản không còn khớp. Khoản {tên} sẽ cần đối chiếu lại. · Quay lại / Lưu và bỏ khớp |
| Thành công | Đã khớp kế hoạch với giao dịch. · Đã bỏ khớp. · Xem dự báo đã cập nhật |

## Dự báo và mô phỏng

| Vị trí | Nội dung |
| --- | --- |
| Phạm vi | Dự báo {khoảng ngày} · Lịch sử {khoảng ngày} · Đổi số ngày dự báo · Tất cả tài khoản thanh khoản · Tài khoản đang xem |
| Bảng ngày | Ngày · Đầu ngày · Tiền vào · Tiền ra · Cuối ngày · Mốc · Xem khoản trong ngày · Ngày trước · Ngày sau |
| Chú giải | Số dư hiện tại · Dự kiến cuối ngày · Thấp nhất {số tiền} vào {ngày} · Thiếu lần đầu ngày {ngày} · Khoản đến hạn · Ngày lương · Xem bảng số liệu |
| Ngoài phép tính | Khoản đã khớp · Khoản đã hủy · Xem khoản thu chưa xác nhận · Tiền giữ cho quỹ · Đã tính vào dòng tiền ra |
| Trống / thiếu | Chưa có khoản đã xác nhận trong phạm vi này. · Chưa có số dư đầu của {tên tài khoản}. · Chưa đủ dữ liệu cho {khoảng ngày}. · Chưa tải được dự báo. |
| Mô phỏng | Nếu mua món này? · Tên món · Số tiền (JPY) · Ngày mua · Danh mục · Tiền mặt · Thẻ · Tài khoản thanh toán · Thẻ tín dụng · Ngày trích dự kiến |
| Xem trước | Dự báo gốc · Sau khi mua · Còn lại trước / sau khi mua · Ngày và số dư thấp nhất trước / sau · Đã chi trong kỳ · Dự kiến theo hạn mức mặc định · Xem cách tính |
| Tác động thẻ | Hạn mức tính theo ngày mua {ngày}. Dòng tiền trả thẻ tính theo ngày trích {ngày}. |
| Kiểm tra | Chọn ngày mua từ hôm nay trở đi. · Nhập số tiền nguyên yên lớn hơn 0. · Chọn tài khoản hoặc thẻ đang dùng. · Chọn ngày trích dự kiến để xem dòng tiền. |
| Ngoài tầm nhìn | Khoản này tác động vào {ngày}, ngoài khoảng dự báo đang xem. · Đổi số ngày dự báo |
| Thiếu hoặc vượt | Sau khi mua, {danh mục} vượt {số tiền}. · Dự kiến thiếu {số tiền} vào {ngày}. · Chưa đủ dữ liệu để tính số dư thấp nhất. |
| Xung đột | Số liệu vừa đổi. Xem lại kết quả trước khi tiếp tục. |
| Xác nhận | Tiếp tục · **Đã mua món này?** Ghi giao dịch chi vào ngày mua. · Ghi giao dịch chi · **Chưa mua?** Lưu khoản mua dự kiến và xem trong Kế hoạch. · Lưu khoản mua dự kiến |
| Hủy và kết quả | Bỏ mô phỏng này? · Quay lại / Bỏ mô phỏng · Đã lưu khoản mua dự kiến. · Xem kế hoạch · Đã ghi giao dịch. · Xem giao dịch |

## Mẫu ngân sách

| Vị trí | Nội dung |
| --- | --- |
| Nhãn | Mẫu ngân sách · Chọn phương pháp · Cấu hình · Xem trước thay đổi · Áp dụng · Phương pháp đang dùng · Thêm phương pháp |
| Phong bì | Chọn danh mục · Hạn mức cơ bản · Còn lại · Cách xử lý phần dư |
| Phân bổ về 0 | Tiền chưa phân bổ · Nguồn thu thực nhận · Tiền đã phân bổ · Chuyển dư vào · Thiếu nguồn {số tiền} |
| Trích quỹ trước | Chọn quỹ · Số trích · Thứ tự ưu tiên · Lên · Xuống · Đã giữ · Có thể trích · Còn thiếu {số tiền} |
| Quỹ theo kỳ | Số tiền còn cần · Kỳ còn lại · Góp mỗi kỳ · Kỳ cuối · Phần lẻ do làm tròn được góp vào kỳ cuối. |
| 50/30/20 | Thiết yếu · Linh hoạt · Tiết kiệm và trả nợ · Tỷ lệ (%) · Tổng tỷ lệ · Lương thực nhận đã ghi · Dự kiến từ lương chưa nhận |
| Kakeibo | Tôi có bao nhiêu tiền trong kỳ? · Tôi muốn để dành bao nhiêu? · Tôi đã dùng tiền vào đâu? · Tôi muốn thay đổi điều gì ở kỳ sau? · Ghi chú cuối kỳ · Lưu nháp · Lưu ghi chú |
| Bảng xem trước | Danh mục hoặc quỹ · Phương pháp đề xuất · Nguồn · Trước · Sau · Tiền chưa phân bổ trước / sau · Chọn giá trị áp dụng |
| Trống / thiếu | Chưa chọn phương pháp. · Chưa có lương thực nhận trong kỳ này. · Chưa có quỹ phù hợp. · Thêm hạn mục tiêu để chia tiền theo kỳ. |
| Kiểm tra | Tổng tỷ lệ phải bằng 100%. Hiện là {tỷ lệ}. · Chọn giá trị cho {tên}. Hai phương pháp đang đề xuất các mức khác nhau. · Nguồn thiếu {số tiền}. Giảm số phân bổ hoặc xem lại nguồn thu. |
| Kỳ đã chốt | Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh có lý do. · Về ngân sách kỳ này |
| Xác nhận | **Áp dụng thay đổi cho kỳ {khoảng ngày}?** Sẽ cập nhật {số lượng} danh mục hoặc quỹ. Tiền chưa phân bổ còn {số tiền}. · Quay lại / Áp dụng |
| Kết quả / lỗi | Đã áp dụng mẫu. · Đã lưu ghi chú cuối kỳ. · Không có thay đổi để áp dụng. · Chưa lưu được thay đổi. · Nguồn tiền vừa đổi. Xem trước lại trước khi áp dụng. |
