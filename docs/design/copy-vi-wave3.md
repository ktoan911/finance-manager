# Nội dung tiếng Việt · Đợt 3

Dùng tiền, ngày, nhãn điều hướng và giọng văn từ [Nội dung tiếng Việt Đợt 1](copy-vi.md). Nội dung này đi cùng [đặc tả Đợt 3](wave3-spec.md). Trạng thái dùng **Đang tải…**, **Đang kiểm tra…**, **Thử lại** theo ngữ cảnh. Nhãn số âm, trống và lỗi truyền đạt bằng chữ và số.

## Báo cáo

| Vị trí | Nội dung |
| --- | --- |
| Điều hướng và thời gian | Báo cáo · Khoảng thời gian · Tuần · Kỳ lương · Tháng · Quý · Năm · Khoảng trước · Khoảng sau · Về kỳ hiện tại |
| Mốc so sánh | Kỳ trước cùng mốc · Trung bình các kỳ đã hoàn tất · Số kỳ lấy trung bình · Xem các kỳ được dùng · {số kỳ có dữ liệu} kỳ được dùng · Nhập số kỳ từ 1 đến 12. |
| Mô tả so sánh | Số liệu kỳ này đến hết {ngày}. So với {khoảng ngày}. / Đang so kỳ chưa kết thúc với trung bình trọn kỳ của {số lượng} kỳ. / Số tiền trung bình được làm tròn đến yên. |
| Thước đo ví | **Biến động trong ví** · Tiền vào và ra của các tài khoản đang xem theo ngày thực tế. · Tiền vào · Tiền ra · Thay đổi ròng · Trả thẻ · Xem kỳ sao kê |
| Thước đo chi phí | **Phần tôi thực sự chịu** · Phần chi phí của bạn, tính theo ngày mua và phần hoàn tiền liên quan. · Xem phần chi hộ và khoản đã nhận lại |
| KPI và chú giải | Kỳ này · Kỳ so sánh · Chênh lệch · Tăng {số tiền} · Giảm {số tiền} · Bằng kỳ trước · Xem bảng số liệu · Xem giao dịch gốc |
| Nhóm | Nhóm khoản chi · Cố định · Thiết yếu · Linh hoạt · Một lần · Chưa phân nhóm · Nhóm mặc định · Đổi nhóm của dòng này |
| Bảng | Theo cửa hàng · Theo danh mục · Cửa hàng · Danh mục · Số lần mua · Chi trung bình mỗi lần · Tổng chi · Chưa ghi cửa hàng · Sắp xếp theo {tên cột} |
| Đếm và trung bình | Một giao dịch mua được tính một lần trong mỗi hàng phù hợp. · Chi trung bình mỗi lần = Tổng chi chia số lần mua. |
| Thiếu dữ liệu | Chưa có dữ liệu kỳ này. · Chưa có dữ liệu kỳ trước cho {khoảng ngày}. · Chưa có kỳ hoàn tất đủ dữ liệu để tính trung bình. · {khoảng ngày} chưa đủ dữ liệu và được loại khỏi trung bình. |
| Trường hợp đặc biệt | Không có mẫu số để tính tỷ lệ. · Không có lần mua để tính trung bình. · Tổng chi ròng âm do có hoàn tiền. · Chi phí của kỳ này đã được cập nhật sau khi liên kết khoản hoàn ngày {ngày}. |
| Lọc và lỗi | Không có kết quả khớp bộ lọc. · Xóa bộ lọc · Chưa tải được báo cáo. · Chưa vẽ được biểu đồ. Xem bảng số liệu để tiếp tục. |

## Nhập CSV

| Bước | Nội dung |
| --- | --- |
| Chọn tệp | Nhập CSV · Bước {n}/4 · Chọn tệp · Kéo tệp CSV vào đây hoặc chọn tệp · Đổi tệp · Tên tệp · Dòng đầu tiên là tiêu đề · Tiếp tục |
| Đọc tệp | Mã hóa · Tự nhận dạng · UTF-8 · UTF-8 có BOM · Shift-JIS / CP932 · Dấu phân cách · Dấu phẩy · Dấu chấm phẩy · Tab · Xem dòng mẫu · Đã nhận dạng {mã hóa}. |
| Ánh xạ | Ánh xạ cột · Cột trong tệp · Cột trong Sổ Tiền · Giá trị mẫu · Bỏ qua cột · Tài khoản mặc định · Định dạng ngày · Quy ước dấu tiền |
| Trường | Ngày giao dịch · Tài khoản · Số tiền có dấu · Tiền vào · Tiền ra · Loại giao dịch · Tài khoản chuyển đến · Danh mục · Cửa hàng · Ghi chú · Mã giao dịch ngoài |
| Quy ước | Số âm là tiền ra · Số dương là tiền ra · Cột riêng cho tiền vào và tiền ra · Đọc theo ngày/tháng/năm · Đọc theo năm/tháng/ngày |
| Kiểm tra | Kiểm tra dòng · Hợp lệ · Có lỗi · Có thể trùng · Đã có · Bỏ qua · Tất cả dòng · Dòng {số dòng} · Giá trị trong tệp · Sau khi chuẩn hóa |
| Hành động từng dòng | Sửa dòng · Bỏ qua dòng · Khôi phục dòng · So sánh · Xem giao dịch đã có · Giữ cả hai · Xem cột khác · Chọn danh mục |
| Gợi ý và trùng | Có thể trùng vì cùng {các trường khớp}. Kiểm tra trước khi giữ cả hai. · Đã có giao dịch với mã ngoài {mã}. · Mã ngoài {mã} đã được dùng nhưng chi tiết hai khoản khác nhau. |
| Chuyển nội bộ | Xác nhận tài khoản nguồn và đích cho khoản chuyển này. · Hai phía sẽ được ghi thành một khoản chuyển nội bộ. |
| Đổi tệp | **Bỏ bản nhập đang sửa?** Ánh xạ và phần sửa dòng của tệp hiện tại sẽ bị bỏ. · Quay lại / Đổi tệp |
| Xác nhận | **Nhập {số lượng} dòng đã kiểm tra?** Ghi vào {số tài khoản} tài khoản từ {ngày đầu} đến {ngày cuối}. · {số lượng} dòng đã bỏ qua. · Kiểm tra lại / Xác nhận nhập |
| Chờ | Đang đọc tệp… · Đang kiểm tra từng dòng… · Đang nhập giao dịch… |
| Kết quả | Đã nhập {số lượng} giao dịch. · Đã bỏ qua {số lượng} dòng. · Lần nhập {mã} · Xem giao dịch đã nhập · Đối soát tài khoản |

| Lỗi | Nội dung |
| --- | --- |
| Tệp | Tệp không có dòng dữ liệu. · Không đọc được tệp CSV. Chọn tệp khác hoặc kiểm tra mã hóa. · Tệp vượt giới hạn {giới hạn}. · Chữ hiển thị bị lỗi? Thử chọn mã hóa khác. |
| Cột | Chọn cột ngày, tài khoản và số tiền. · Một trường đang được gán từ nhiều cột. Kiểm tra ánh xạ. · Chọn quy ước dấu trước khi tiếp tục. |
| Dòng | Dòng {số dòng}: ngày {giá trị} chưa hợp lệ. · Dòng {số dòng}: nhập số nguyên yên. · Dòng {số dòng}: chọn tài khoản đang dùng. · Dòng {số dòng}: chọn danh mục đang dùng. · Dòng {số dòng}: số cột không khớp tiêu đề. |
| Với giao dịch chuyển | Dòng {số dòng}: cần hai tài khoản khác nhau. · Dòng {số dòng}: chưa rõ giao dịch đối ứng. Chọn khoản đối ứng hoặc sửa loại giao dịch. |
| Trước xác nhận | Còn {số lượng} dòng cần sửa hoặc quyết định. · Không còn dòng để nhập. · Dữ liệu đã đổi từ lúc xem trước. Kiểm tra các dòng được đánh dấu. |
| Sau gửi | Chưa nhập được các dòng đã chọn. Bản nhập nháp vẫn còn. · Chưa xác nhận được kết quả. Thử lại để kiểm tra lần nhập hiện tại. |

## Đối soát

| Vị trí | Nội dung |
| --- | --- |
| Điểm vào | Đối soát tài khoản · Mở lần nhập · Xem giao dịch trong ngày |
| Trường | Tài khoản · Từ ngày · Đến ngày · Số dư đầu sao kê · Số dư cuối sao kê · Dư nợ theo sao kê · Nguồn số dư · So sánh |
| Bảng | Ngày · Số dư đầu ngày · Tiền vào · Tiền ra · Số dư cuối ngày · Số dư sao kê · Chênh lệch · Xem dòng |
| Chú thích | Chênh lệch = Số dư trong Sổ Tiền trừ số dư theo sao kê. · Dư nợ thẻ được đổi sang số dư âm khi đối soát. |
| Chênh lệch | Thiếu trong sổ · Chỉ có trong sổ · Số tiền khác · Ngày khác · Chưa đối chiếu · Chênh số dư đầu {số tiền} · Chưa có số dư sao kê theo ngày |
| Hành động | Thêm giao dịch · Điều chỉnh số dư · Ghi nhận đã đối soát · Lưu cần xem lại · Ghi chú đối soát |
| Kiểm tra / trống | Chọn một tài khoản và khoảng ngày. · Ngày kết thúc phải từ ngày bắt đầu trở đi. · Nhập số dư sao kê để so sánh. · Không có dòng cần xem thêm. |
| Xác nhận | **Ghi nhận đối soát {tên tài khoản}?** Khoảng {khoảng ngày}, số dư cuối {số tiền}, chênh {chênh lệch}. · **Lưu trạng thái cần xem lại?** Khoản chênh {số tiền} vẫn còn. |
| Trạng thái | Đã đối soát · Cần xem lại · Đã đổi sau đối soát · Xem số liệu mới · Chưa đủ dữ liệu để đối soát |
| Lỗi và kết quả | Chưa lưu được đối soát. · Đã ghi nhận đối soát đến {ngày}. · Đã lưu ghi chú cần xem lại. |

## Hoàn tiền, chi hộ, chia tiền và khoản nhận lại

| Vị trí | Nội dung |
| --- | --- |
| Điểm vào | Ghi hoàn tiền · Chi hộ · Chia tiền · Liên kết khoản nhận lại · Hủy liên kết · Xem giao dịch gốc |
| Hoàn tiền | Ngày nhận · Tài khoản nhận · Số tiền hoàn (JPY) · Dòng chi được hoàn · Đã hoàn · Còn có thể hoàn · Chưa liên kết giao dịch gốc |
| Chi hộ / chia | Người · Ví dụ: Bạn A · Thêm người · Phần tôi · Phần chi hộ · Tổng tiền được chia · Đã chia · Còn phải chia · Bằng nhau · Theo số tiền |
| Nhận lại | Ghi khoản nhận lại · Chọn giao dịch có sẵn · Số cần phân liên kết · Còn cần nhận · Đã nhận · Đã nhận một phần · Đã nhận đủ · Cần trả lại cho {tên} |
| Giải thích | Khoản nhận lại làm giảm số đang chờ nhận của người đó. · Tiền hoàn được quy về phần của người mua tương ứng. · Phần lẻ {số tiền} được cộng vào phần của {tên}. |
| Kiểm tra | Tổng các phần phải bằng {số tiền gốc}. · Dòng này còn có thể hoàn {số tiền}. · Số liên kết vượt số tiền nhận được. · {tên} còn cần hoàn lại tối đa {số tiền}. · Chọn giao dịch gốc hoặc lưu khoản hoàn chưa liên kết. |
| Xác nhận | **Ghi hoàn {số tiền} cho {giao dịch}?** · **Lưu cách chia {số tiền}?** Phần bạn chịu là {số tiền}, còn chờ nhận {số tiền}. · **Liên kết khoản nhận lại {số tiền}?** {tên} sẽ còn cần trả {số tiền}. · **Hủy liên kết khoản nhận lại?** Giao dịch vẫn ở trong ví, số còn cần nhận sẽ tính lại. |
| Thay đổi | Khoản gốc vừa thay đổi. Xem phần còn có thể hoàn hoặc liên kết. · Kỳ {khoảng ngày} đã chốt và sẽ cần xem lại. |
| Kết quả | Đã ghi khoản hoàn. · Đã lưu khoản chi hộ. · Đã lưu cách chia. · Đã liên kết khoản nhận lại. · Đã hủy liên kết. · Chưa lưu được thay đổi. |

## Gợi ý danh mục và cảnh báo

| Vị trí | Nội dung |
| --- | --- |
| Danh sách | Quy tắc gợi ý · Thêm quy tắc · Cảnh báo theo ngưỡng · Thêm cảnh báo · Đang bật · Đã tắt · Lên · Xuống |
| Form quy tắc | Tên quy tắc · Tên giao dịch · Tên chứa · Tên khớp chính xác · Cụm chữ · Danh mục gợi ý · Thử với tên giao dịch · Lưu quy tắc |
| Áp dụng | Gợi ý theo quy tắc {tên}. · Dùng danh mục này · Chọn danh mục khác |
| Thử | Không có quy tắc khớp với tên này. · {số lượng} quy tắc cùng khớp. Quy tắc {tên} được ưu tiên. |
| Form cảnh báo | Phạm vi · Toàn bộ ngân sách · Danh mục · Kỳ ngân sách · Loại ngưỡng · Tỷ lệ đã chi · Số tiền đã chi · Ngưỡng (%) · Ngưỡng (JPY) · Lưu cảnh báo |
| Cảnh báo | {danh mục} đã chi {số tiền} / {hạn mức}, đạt ngưỡng {tỷ lệ}. · {danh mục} đã chi {số tiền}, vượt ngưỡng {số tiền ngưỡng}. · Chưa đạt ngưỡng · Đã đạt ngưỡng · Đã vượt ngưỡng · Xem ngân sách |
| Kiểm tra | Nhập tên và cụm chữ cho quy tắc. · Chọn danh mục đang dùng. · Danh mục của quy tắc đã lưu trữ. · Nhập ngưỡng lớn hơn 0. · Hạn mức hiện tại chưa dương. Chọn ngưỡng theo số tiền để nhận cảnh báo. |
| Trống | Chưa có quy tắc gợi ý. · Chưa có cảnh báo theo ngưỡng. |
| Xóa | **Xóa quy tắc {tên}?** Quy tắc sẽ thôi gợi ý cho các giao dịch tiếp theo. · **Xóa cảnh báo này?** Cảnh báo ngưỡng {giá trị} sẽ thôi hiển thị cho {phạm vi}. · Hủy / Xóa |
| Kết quả | Đã lưu quy tắc. · Đã lưu cảnh báo. · Đã xóa quy tắc. · Đã xóa cảnh báo. · Chưa lưu được thay đổi. |

## Xuất CSV, sao lưu và khôi phục

| Vị trí | Nội dung |
| --- | --- |
| Xuất | Xuất CSV theo bộ lọc · Khoảng {khoảng ngày} · {số lượng} giao dịch · Xem cột xuất · Mã hóa UTF-8 · UTF-8 có BOM · Tải CSV |
| Dòng tách | Các dòng tách dùng cùng mã giao dịch. Một giao dịch có thể xuất hiện trên nhiều dòng. |
| Trạng thái xuất | Không có giao dịch khớp bộ lọc để xuất. · Chỉnh bộ lọc · Đang tạo CSV… · Tệp CSV đã sẵn sàng. · Chưa tạo được CSV. |
| Sao lưu | Dữ liệu · Sao lưu JSON · Tải bản sao lưu · Tệp này chứa dữ liệu tài chính. Lưu ở nơi bạn kiểm soát quyền truy cập. · Phiên bản dữ liệu · Thời điểm tạo · Xem dữ liệu có trong bản sao |
| Khôi phục | Khôi phục từ tệp · Chọn tệp JSON · Đổi tệp · Kiểm tra tệp · Xem trước khôi phục · Phiên bản tệp · Dải phiên bản hỗ trợ |
| Xem trước | Tài khoản · Giao dịch · Kỳ và phân bổ · Quỹ · Kế hoạch · Cài đặt · Hiện tại · Sau khôi phục · Sẽ thêm · Sẽ thay thế · Không còn sau khôi phục · Xem vấn đề |
| Tệp lỗi | Không đọc được tệp JSON. · Tệp thiếu {trường} trong {nhóm dữ liệu}. · Bản ghi {mã} tham chiếu tới {mục} không tồn tại. · Chọn tệp khác |
| Phiên bản | Phiên bản tệp {phiên bản} chưa được hỗ trợ. Có thể khôi phục các phiên bản {dải hỗ trợ}. · Dữ liệu sẽ được chuyển từ phiên bản {cũ} sang {mới} trước khi khôi phục. |
| Quyền và dữ liệu mới | Phiên đăng nhập đã hết. Đăng nhập lại để khôi phục. · Dữ liệu hiện tại vừa thay đổi. Xem trước lại để xác nhận đúng phiên bản. |
| Xác nhận thay thế | **Thay thế dữ liệu tài chính hiện tại?** Bản sao {tên tệp} chứa {số lượng} giao dịch, tạo ngày {ngày}. Xem danh sách thay đổi trước khi tiếp tục. · Tải bản sao hiện tại · Quay lại / Xác nhận khôi phục |
| Đang xử lý | Đang tạo bản sao… · Đang kiểm tra dữ liệu… · Đang khôi phục… |
| Lỗi và kết quả | Chưa tạo được bản sao lưu. · Khôi phục chưa hoàn tất. Dữ liệu hiện tại vẫn được giữ. · Chưa xác nhận được kết quả khôi phục. Thử lại để kiểm tra thao tác. · Đã khôi phục {số lượng} giao dịch và dữ liệu liên quan. · Đối soát tài khoản · Về Tổng quan |
