# Rà soát ảnh chụp Sổ Tiền · Đợt 1

**10 phát hiện · 0 high · 5 medium · 5 low.** KPI chính, số liệu ca ứng và cấu trúc biểu đồ đạt yêu cầu. Việc cần sửa trước là hiển thị ngày nhất quán, để bộ lọc Dòng tiền chi phối đúng danh sách, và giữ các số liệu cùng vùng chạm rõ ràng trên mobile.

## Phạm vi

Đã xem đủ 14 ảnh chủ đề sáng, dữ liệu hư cấu ngày 13/12/2026, ở commit `d49a82a`. Bảy ảnh mobile đều là 390 × 844 px. Ảnh desktop được chụp ở viewport 1440 × 900 px, có bốn ảnh chụp toàn trang nên tệp cao hơn viewport. Đối chiếu với [đặc tả giao diện](design-spec.md), [bảng màu](tokens.css), [chữ và bố cục](typography-layout.md), [biểu đồ](charts.md) và [nội dung tiếng Việt](copy-vi.md).

Nhận xét dưới đây phân biệt quan sát từ ảnh với xác nhận qua mã khi cần kiểm kích thước tương tác, định dạng hoặc phạm vi dữ liệu. Ảnh mobile chỉ cho thấy phần đang cuộn tới. Tương phản được đo trên các cặp màu sáng đại diện. Chưa kiểm tra màn hình tối, đọc màn hình, bàn phím ảo, thao tác cuộn bằng phím hay trình duyệt khác.

## Phát hiện

### UI-1 · medium · Ô ngày hiển thị tháng trước ngày

- **Ảnh và vùng** — [Giao dịch desktop](../screenshots/giao-dich-desktop.png), ô **Từ ngày** và **Đến ngày**. [Thêm giao dịch desktop](../screenshots/them-giao-dich-desktop.png), [mobile](../screenshots/them-giao-dich-mobile.png), ô **Ngày giao dịch**. [Chào mừng desktop](../screenshots/chao-mung-desktop.png), [mobile](../screenshots/chao-mung-mobile.png), ô **Ngày số dư**.
- **Đang thấy** — Ô trống hiển thị `mm/dd/yyyy`, ô có giá trị hiển thị `12/13/2026`. Danh sách và bộ lọc kỳ dùng ngày trước tháng sau.
- **Cần thấy và cách sửa** — Hiển thị `dd/mm/yyyy` và **13/12/2026** theo nội dung đã duyệt. Giữ bộ chọn ngày gốc nếu điều khiển được định dạng hiển thị trên các trình duyệt hỗ trợ. Nếu trình duyệt quyết định thứ tự, dùng phần nhập/hiển thị ngày Việt có nhãn rõ và bộ chọn lịch hỗ trợ bàn phím, tiếp tục lưu giá trị ISO. Kiểm với ngôn ngữ trình duyệt `vi-VN` và `en-US`. **Kết luận về lệch đã báo** — Chấp nhận bộ chọn gốc về thao tác. Định dạng đang hiển thị chưa đạt.

### UI-2 · medium · Danh sách kế hoạch Dòng tiền vượt phạm vi bộ lọc

- **Ảnh và vùng** — [Dòng tiền desktop](../screenshots/dong-tien-desktop.png), bộ lọc đầu trang và bảng **Kế hoạch nhập tay**.
- **Đang thấy** — Bộ lọc ghi **25/11–24/12**, bảng vẫn có **Lương tháng 25/12** và **Tiền nhà 27/12** với trạng thái sắp đến hạn. Biểu đồ được phép có phạm vi dự báo dài hơn. Mã dựng danh sách kế hoạch đang dùng mốc cuối dự báo thay cho khoảng được chọn.
- **Cần thấy và cách sửa** — Danh sách mặc định dùng đúng khoảng ngày trên bộ lọc. Tách nhóm **Quá hạn** để mở các khoản quá hạn ngoài khoảng, kèm ngày gốc. Giữ hai khoản 25/12 và 27/12 trong chi tiết hoặc bảng của biểu đồ dự báo, nơi khoảng dài hơn đã được ghi rõ. Kiểm lại khi chuyển qua kỳ trước và kỳ kế tiếp.

### UI-3 · medium · Nút Thêm giao dịch che số liệu đang xem trên mobile

- **Ảnh và vùng** — [Tổng quan mobile](../screenshots/tong-quan-mobile.png), mốc ngày lương. [Giao dịch mobile](../screenshots/giao-dich-mobile.png), số tiền **Chợ sáng**. [Ngân sách mobile](../screenshots/ngan-sach-mobile.png), số còn lại của **Tàu điện**.
- **Đang thấy** — Nút nổi đúng vị trí tầm ngón cái nhưng đè lên nhãn biểu đồ hoặc số tiền khi chúng đi qua dải phía trên thanh dưới. Mã đã có khoảng đệm cuối trang. Ảnh cho thấy vấn đề nằm ở nội dung trong lúc xem/cuộn, còn thao tác tầm ngón cái đã đạt.
- **Cần thấy và cách sửa** — Giữ nút cao 48 px, cách phải 16 px và khoảng 8 px trên thanh dưới. Cho khung nội dung cuộn kết thúc phía trên vùng chứa nút, chẳng hạn dành dải riêng cao 56 px cộng vùng an toàn và vẫn giữ nút lệch phải. Đặt khoảng cuộn khi focus tương ứng với phần thanh và dải nút. Kiểm lại ở đúng vị trí hàng **Chợ sáng**, **Tàu điện** và mốc ngày lương.

### UI-4 · medium · Dòng bù kỳ sau xuất hiện quá muộn trên Tổng quan

- **Ảnh và vùng** — [Tổng quan desktop](../screenshots/tong-quan-desktop.png), khoảng dưới biểu đồ cạnh thẻ ngân sách và dòng bù ở khoảng y=1300. [Tổng quan mobile](../screenshots/tong-quan-mobile.png), phần từ KPI đến đầu biểu đồ.
- **Đang thấy** — Sau khi biểu đồ kết thúc, desktop có khoảng trống hơn 300 px trước dòng bù do thẻ ngân sách liệt kê đủ bảy danh mục. Mã đặt dòng **Bù kỳ sau** sau toàn bộ thẻ ngân sách. Trên mobile, ảnh đầu trang chỉ đến đầu biểu đồ, nên chưa thấy khoản bù.
- **Cần thấy và cách sửa** — Giữ thứ tự KPI → biểu đồ → ngân sách → khoản bù. Rút thẻ ngân sách Tổng quan về 3–4 mục ưu tiên hết/vượt hoặc gần hết, rồi thêm **Xem toàn bộ ngân sách** hoặc cho mở rộng tại chỗ. Đặt dòng bù ngay sau phần tóm tắt và giữ khe 16 px trên mobile, 24 px trên desktop. Trang Ngân sách vẫn trình bày bảng đầy đủ.

### UI-5 · medium · Liên kết từ số tiền sang giao dịch khó chạm

- **Ảnh và vùng** — [Tổng quan desktop](../screenshots/tong-quan-desktop.png), số **Đã chi** trong danh mục và số từng kỳ trong phần so sánh. [Ngân sách desktop](../screenshots/ngan-sach-desktop.png), cột **Đã chi**. Các liên kết Tổng quan dùng cùng thành phần ở mobile, nằm dưới phần đã chụp.
- **Đang thấy** — Chỉ riêng chữ số là liên kết. Hai thành phần Tổng quan dùng `min-h-6` (24 px), bảng ngân sách dùng liên kết nội dòng. Đây là tác vụ truy chi tiết, khác với nút ba chấm đã có vùng bấm riêng.
- **Cần thấy và cách sửa** — Mở rộng liên kết thành vùng tối thiểu 44 × 44 px trên vùng tương ứng của hàng, bằng `min-h-11 min-w-11` và căn phải số. Với cặp kỳ, mỗi hàng số liệu là một đích riêng, kèm tên kỳ và danh mục cho trình đọc màn hình. Giữ focus rõ bằng `--ring` và tránh vùng bấm chồng lên nút ba chấm.

### UI-6 · low · Nhãn thanh dưới nhỏ hơn thang chữ

- **Ảnh và vùng** — Mép dưới [Tổng quan](../screenshots/tong-quan-mobile.png), [Giao dịch](../screenshots/giao-dich-mobile.png), [Ngân sách](../screenshots/ngan-sach-mobile.png) và [Dòng tiền mobile](../screenshots/dong-tien-mobile.png).
- **Đang thấy** — Nhãn 11 px/16 px theo mã. Cả năm nhãn vẫn đủ dấu, vừa trên một dòng ở 390 px. Các mục giữ chiều cao của thanh 64 px và có dấu hiệu nhận biết mục hiện tại.
- **Cần thấy và cách sửa** — Dùng `text-caption` hiện có (12 px/18 px), giữ icon 20 px và chiều cao vùng chạm. Kiểm nhãn dài ở 390 px, 320 px và khi phóng chữ, cho nhãn xuống hai dòng nếu cần. **Kết luận về lệch đã báo** — Chấp nhận 11 px tạm ở kích thước ảnh, ưu tiên trở lại 12 px để đồng nhất và dễ đọc.

### UI-7 · low · Dấu tiền và số bị tách, cột Ngày và Khoản dính nhau

- **Ảnh và vùng** — [Tổng quan desktop](../screenshots/tong-quan-desktop.png), bảng **Sắp đến hạn**.
- **Đang thấy** — **20/12** gần như dính với **Tiền điện**. Dòng **Thưởng cuối năm (chưa chắc)** đưa dấu **+** lên một dòng riêng, còn **¥50.000** xuống dòng dưới.
- **Cần thấy và cách sửa** — Chừa ít nhất 8 px giữa cột ngày và tên. Dùng `whitespace-nowrap`, `tabular-nums` và cột rộng theo số cho toàn cụm **+¥50.000**, căn phải. Cho tên khoản hoặc nhãn **Thu chưa xác nhận** xuống dòng.

### UI-8 · low · Nhãn biểu đồ số dư chen vào mốc ngày lương

- **Ảnh và vùng** — [Tổng quan desktop](../screenshots/tong-quan-desktop.png) và [Dòng tiền desktop](../screenshots/dong-tien-desktop.png), biểu đồ số dư.
- **Đang thấy** — Đường dọc ngày lương cắt ngang nhãn **Thấp nhất · 22/12 · ¥654.516**. Trục ghi **¥1.000k**, trộn dấu nhóm nghìn với hậu tố tiếng Anh. Hai đường và các ký hiệu chú giải vẫn phân biệt được.
- **Cần thấy và cách sửa** — Đặt nhãn thấp nhất lệch về phía còn khoảng trống, cách mốc lân cận tối thiểu 8 px. Nếu thiếu chỗ, giữ số và ngày đầy đủ ở dòng tóm tắt trên biểu đồ. Dùng nền `--card` phía sau nhãn khi cần. Trục có thể ghi **¥1.000.000** ở desktop hoặc **¥1 triệu** ở mobile, tooltip và bảng giữ số nguyên đầy đủ.

### UI-9 · low · Vùng lưu của ngăn giao dịch cắt nhãn và viền focus

- **Ảnh và vùng** — [Thêm giao dịch mobile](../screenshots/them-giao-dich-mobile.png), cuối ngăn nhập.
- **Đang thấy** — Nhãn **Ghi chú (không bắt buộc)** lộ một phần ngay trên thanh lưu. Nút **Lưu giao dịch** nằm sát mép dưới, viền quanh nút mất một phần ở đáy ảnh. [Desktop](../screenshots/them-giao-dich-desktop.png) có đủ khoảng hở.
- **Cần thấy và cách sửa** — Tách khung cuộn của các trường khỏi thanh lưu. Thêm đệm cuối thân form và đệm 8–12 px cộng `safe-area-inset-bottom` cho thanh lưu, đủ khoảng hở cho `--ring` 2 px và offset 2 px. Kiểm bằng Tab đến Ghi chú và Lưu, ở 390 × 844 và khi bàn phím số mở.

### UI-10 · low · Khoảng kỳ sau qua năm thiếu năm ở đầu khoảng

- **Ảnh và vùng** — [Tổng quan desktop](../screenshots/tong-quan-desktop.png) và [Ngân sách desktop](../screenshots/ngan-sach-desktop.png), dòng ngày trong thẻ **Bù kỳ sau**.
- **Đang thấy** — Dòng phụ ghi **Kỳ sau 25/12–24/01/2027**. [Xác nhận ứng desktop](../screenshots/ung-ky-sau-desktop.png) và [mobile](../screenshots/ung-ky-sau-mobile.png) đã ghi cả hai năm.
- **Cần thấy và cách sửa** — Các khoảng qua năm thống nhất **25/12/2026–24/01/2027**. Dùng cùng hàm định dạng hai đầu như hộp thoại ứng, với ngày cuối bao gồm, thay cho chuỗi nhãn tóm tắt đang dùng ở thẻ.

## Đạt

| Ảnh | Phần đã xác nhận |
| --- | --- |
| [Tổng quan desktop](../screenshots/tong-quan-desktop.png) và [mobile](../screenshots/tong-quan-mobile.png) | **Còn tiêu được đến kỳ lương ¥624.516** lớn nhất, nền nhấn và đúng vị trí trước hai KPI phụ **¥661.616** và **¥154.738**. Mốc lương và đường dẫn cách tính rõ. Phần so sánh desktop ghi cả hai khoảng theo cùng mốc. |
| [Giao dịch desktop](../screenshots/giao-dich-desktop.png) và [mobile](../screenshots/giao-dich-mobile.png) | Bộ lọc thời gian nằm ngay sau tiêu đề, cùng vị trí với Tổng quan, Ngân sách và Dòng tiền. Hiện đủ **25/11–24/12** và trước/sau ở cả bốn trang. Desktop có bảng, số tiền căn phải; mobile nhóm theo ngày, vẫn thấy dấu và đường đi của chuyển nội bộ. |
| [Thêm giao dịch desktop](../screenshots/them-giao-dich-desktop.png) và [mobile](../screenshots/them-giao-dich-mobile.png) | Ngăn bên desktop và biểu mẫu hết chiều rộng mobile đúng kiểu. Loại Chi, nhãn trường có dấu và **Đã chia ¥1.000 · Còn phải chia ¥200** diễn đạt rõ bằng chữ và số. Điều hướng chính và nút nổi không chen vào form. |
| [Ngân sách desktop](../screenshots/ngan-sach-desktop.png) và [mobile](../screenshots/ngan-sach-mobile.png) | Desktop đủ các cột, số tiền căn phải. Mobile hiện **Còn lại**, **Đã chi** và nút **Xem phân bổ**. Ca Ăn ngoài đúng ¥30.000 gốc, chuyển vào ¥2.000, ứng ¥4.000, đã chi và hạn mức sau điều chỉnh cùng ¥36.000, còn ¥0. Desktop ở đây và Tổng quan đều hiện đúng **Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000**. |
| [Ứng kỳ sau desktop](../screenshots/ung-ky-sau-desktop.png) và [mobile](../screenshots/ung-ky-sau-mobile.png) | Hộp xác nhận có tên danh mục, số ứng ¥4.000, hai ngày đủ năm và số nguồn **¥26.000 → ¥22.000**. Đây là lần ứng thêm trên kỳ nguồn đã tạo, còn đủ hạn mức. |
| [Dòng tiền desktop](../screenshots/dong-tien-desktop.png) và [mobile](../screenshots/dong-tien-mobile.png) | Ba thẻ tách riêng số dư hiện tại, dự kiến cuối ngày được chọn và còn tiêu đến kỳ lương. Desktop có bảng cấu thành, trong đó dự phòng được trừ ở KPI thay vì vẽ thành khoản chi. Hai biểu đồ desktop dùng **Thực tế** nét liền, **Dự báo** nét đứt, có mốc và **Xem bảng số liệu**. |
| [Chào mừng desktop](../screenshots/chao-mung-desktop.png) và [mobile](../screenshots/chao-mung-mobile.png) | Bước Tài khoản nhóm số dư đầu, ngày số dư, loại và cờ dòng tiền theo từng tài khoản. **Lệch 880 px chấp nhận được**. Đó là chiều rộng khung desktop gồm đệm hai bên, thẻ nhìn thấy khoảng 832 px. Bốn trường của một tài khoản và nút xóa đủ chỗ trên một hàng. Mobile xếp dọc các trường. Ảnh mobile chụp lúc đang focus số dư tài khoản thứ hai, nên bắt đầu giữa bước. |

- **Kiểu số và vùng chạm chính** — Mã KPI và ô tiền trong các bảng dùng `num` với `font-variant-numeric: tabular-nums`. Nhóm nút trước/sau kỳ và các nút menu hàng dùng cỡ 44 px. Nút nổi mobile cao 48 px, đặt đúng về bên phải. Dấu tiếng Việt đọc rõ ở các nhãn nội dung đã chụp. Ngoại lệ ngắt cụm số và vùng bấm được ghi ở UI-5, UI-7.
- **Tương phản** — Tính theo độ chói sRGB của vùng màu đặc trong ảnh. Số KPI chính `#202D28` trên `#EDF3ED` đạt **12,71:1**. Chữ nút thêm `#FFFFFF` trên `#095A4E` đạt **8,13:1**. Nhãn thanh dưới không được chọn `#4E5C54` trên vùng trắng đạt **7,04:1**. Nét thực tế `#136459` và dự báo `#654397` trên nền trắng đạt **7,01:1** và **7,49:1**. Chữ tím trên thẻ bù đạt **6,37:1**, viền focus `#166C76` trên trắng đạt **6,10:1**. Các cặp chữ và nét được kiểm đều đạt ngưỡng 4,5:1 và 3:1 tương ứng đã quy định trong [bảng màu](tokens.css).
- **Vượt ngân sách và kỳ nguồn thiếu** — Ảnh hiện hành là ca đã bù về ¥0 và kỳ nguồn vẫn còn ¥22.000 sau khi xem trước ứng thêm. Mã có **Vượt {số tiền}** kèm thanh kẻ sọc. Nên chụp thêm ca trước khi bù với **Vượt ¥6.000** và một ca **Kỳ nguồn sẽ thiếu ngân sách** để xác nhận cách trình bày chữ, số và hành động trong hai kích thước. Bộ ảnh hiện tại chưa thể xác nhận hai trạng thái đó bằng mắt.

## Vòng 2

Đã xem đủ 20 ảnh giao diện sáng dùng dữ liệu hư cấu ngày 13/12/2026 ở commit ảnh `f6c3672`. Viewport desktop là 1440 × 900 px, sáu ảnh desktop chụp toàn trang nên cao hơn 900 px. Mười ảnh mobile đều là 390 × 844 px. Kết quả dựa trên ảnh, đối chiếu mã khi vùng chạm, định dạng hoặc hành vi nằm ngoài khung chụp. Vòng này chưa chạy ứng dụng để kiểm thao tác thực tế, bàn phím ảo, trình đọc màn hình, chủ đề tối hoặc trình duyệt khác.

### Kiểm lại UI-1 đến UI-10

| Mã | Kết quả | Bằng chứng và việc còn lại |
| --- | --- | --- |
| UI-1 | **Đạt** | **Từ ngày** và **Đến ngày** hiện `dd/mm/yyyy` khi trống. **Ngày giao dịch** và **Ngày số dư** hiện **13/12/2026** ở cả hai kích thước. Thành phần `DateInput` tự định dạng phần nhập hiển thị. Ảnh Giao dịch mobile đang đóng bộ lọc. [Giao dịch desktop](../screenshots/giao-dich-desktop.png), [Thêm giao dịch mobile](../screenshots/them-giao-dich-mobile.png), [Chào mừng mobile](../screenshots/chao-mung-mobile.png). |
| UI-2 | **Đạt** | Nhóm **Trong khoảng 25/11–24/12** chỉ liệt kê bốn khoản ngày 19, 20, 22 và 23/12. Hai khoản sau 24/12 được dẫn tới bảng dự báo. Fixture trong ảnh không có khoản quá hạn. Mã `CashflowView` tách nhóm **Quá hạn** khi có dữ liệu và áp dụng khoảng chọn cho danh sách còn lại. [Dòng tiền desktop](../screenshots/dong-tien-desktop.png). |
| UI-3 | **Chưa đạt** | Nút đã có dải riêng về mặt thị giác, nhưng dải vẫn `fixed` với nền bán trong suốt trên luồng cuộn của trang. Ảnh Giao dịch cho thấy hàng **Chợ sáng** ngày 09/12 bị cắt ngay sát dải, còn ảnh Tổng quan cắt mép dưới dòng tóm tắt biểu đồ tại cùng ranh giới. Khoảng đệm cuối trang và `scroll-padding-bottom` giúp chừa chỗ khi cuộn tới đích. Cần cho vùng cuộn kết thúc phía trên dải nút và kiểm lại các hàng cùng mốc ngày lương khi cuộn qua đáy. [Giao dịch mobile](../screenshots/giao-dich-mobile.png), [Tổng quan mobile](../screenshots/tong-quan-mobile.png), [Ngân sách mobile](../screenshots/ngan-sach-mobile.png). |
| UI-4 | **Đạt** | Tổng quan hiện bốn danh mục theo mức cần chú ý, với hai danh mục **Còn ¥0** ở đầu. Có **Xem toàn bộ ngân sách (7 danh mục)**. **Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000** nằm ngay sau thẻ, cách 24 px trên desktop. Mã dùng chung thứ tự và khe 16 px trên mobile, nơi ảnh dừng trước thẻ ngân sách. [Tổng quan desktop](../screenshots/tong-quan-desktop.png), [Tổng quan mobile](../screenshots/tong-quan-mobile.png). |
| UI-5 | **Chưa đạt** | Các liên kết Tổng quan đã phủ cả hàng, cao tối thiểu 44 px. **Đã chi** trong bảng Ngân sách desktop có cả chiều cao và chiều rộng tối thiểu 44 px. Trong thẻ Ngân sách mobile, liên kết vẫn chỉ ôm số và chỉ có `min-h-11`. Khoản **¥0** của **Tiện ích** và **Phí giao dịch** là ca thiếu chiều rộng 44 px. Mở rộng liên kết ra cả cụm **Đã chi {số tiền}** hoặc đặt chiều rộng tối thiểu 44 px, rồi kiểm vùng bấm với số ngắn. [Ngân sách desktop](../screenshots/ngan-sach-desktop.png), [Ngân sách mobile](../screenshots/ngan-sach-mobile.png). |
| UI-6 | **Chưa đạt** | Nhãn hiện đủ dấu ở 390 px nhưng bốn mục dài xuống hai dòng và chữ sát mép đáy. Đã tái lập bằng hàm `cn` của dự án: khi ghép với `text-primary` hoặc `text-muted-foreground`, hàm loại `text-caption`, nên nhãn kế thừa cỡ chữ thân 16 px. Áp dụng cỡ chữ trên phần tử nhãn riêng hoặc cấu hình hàm ghép nhận diện `text-caption`. Kiểm cỡ 12 px và khoảng dòng 18 px ở 390 px, 320 px và khi phóng chữ. [Tổng quan mobile](../screenshots/tong-quan-mobile.png), [Dòng tiền mobile](../screenshots/dong-tien-mobile.png). |
| UI-7 | **Đạt** | Cột **Ngày** và **Khoản** có khe rõ ở hàng **20/12 · Tiền điện**. **+¥50.000** giữ trên một dòng, còn nhãn **Thu chưa xác nhận** xuống dòng dưới tên khoản. [Tổng quan desktop](../screenshots/tong-quan-desktop.png). |
| UI-8 | **Đạt** | Trục desktop ghi **¥1.000.000**. Nhãn **Thấp nhất · 22/12 · ¥654.516** có nền riêng và cách đường dọc ngày lương. Hai ảnh mobile dừng trước phần trục. Mã `axisYen` dùng nhánh rút gọn **¥1 triệu** dưới 768 px. Đường chỉ ngày đang chọn trong Dòng tiền còn chạm nhãn ngày lương, ghi ở UI-13. [Tổng quan desktop](../screenshots/tong-quan-desktop.png), [Dòng tiền desktop](../screenshots/dong-tien-desktop.png). |
| UI-9 | **Đạt** | Ảnh mobile ở trạng thái focus **Ghi chú (không bắt buộc)** cho thấy đủ nhãn, ô nhập và vòng focus. **Lưu giao dịch** có khoảng hở dưới nút. Mã cho thân form cuộn riêng và giữ thanh lưu ở đáy với đệm vùng an toàn. Cần kiểm riêng với bàn phím số mở. [Thêm giao dịch desktop](../screenshots/them-giao-dich-desktop.png), [mobile](../screenshots/them-giao-dich-mobile.png). |
| UI-10 | **Đạt** | Dòng **Bù kỳ sau** trên Tổng quan và Ngân sách desktop ghi **25/12/2026–24/01/2027**. Hộp thoại ứng còn đủ nguồn và hộp cảnh báo thiếu nguồn đều giữ đủ hai năm trên desktop và mobile. [Tổng quan desktop](../screenshots/tong-quan-desktop.png), [Ngân sách desktop](../screenshots/ngan-sach-desktop.png), [Ứng kỳ sau mobile](../screenshots/ung-ky-sau-mobile.png), [Kỳ nguồn thiếu mobile](../screenshots/ung-ky-sau-thieu-mobile.png). |

### Ba trạng thái bổ sung

| Trạng thái | Kết quả | Quan sát |
| --- | --- | --- |
| Vượt ngân sách | **Đạt** | Dòng **Ăn ngoài** hiện đã chi **¥36.000**, hạn mức **¥30.000**, còn **−¥6.000** và nhãn **Vượt ¥6.000** trên cả hai ảnh. Phần kẻ sọc có vạch phân cách. Chữ và số đủ để đọc trạng thái khi bỏ màu. [Desktop](../screenshots/ngan-sach-vuot-desktop.png), [mobile](../screenshots/ngan-sach-vuot-mobile.png). |
| Kỳ nguồn sẽ thiếu ngân sách | **Đạt về trình bày trong ảnh** | Hộp thoại nêu tên **Ăn ngoài**, kỳ nguồn **25/12/2026–24/01/2027**, số thiếu **¥4.000** sau khi ứng **¥30.000** và số còn lại **¥26.000 → −¥4.000**. Cảnh báo nằm trước hai lựa chọn **Quay lại** và **Vẫn ứng ¥30.000**, cùng nhìn thấy ở cả hai kích thước. Luồng khi số liệu đổi sau xem trước còn vướng UI-12. [Desktop](../screenshots/ung-ky-sau-thieu-desktop.png), [mobile](../screenshots/ung-ky-sau-thieu-mobile.png). |
| Kỳ đã chốt có thay đổi | **Desktop dễ đọc trong panel, mobile chưa đạt** | Hai ảnh đều hiện **Đã chốt**, cảnh báo 1 thay đổi và nút **Xem thay đổi**, **Tạo điều chỉnh**. Panel desktop giải thích ý nghĩa hai nhóm cột và đánh dấu **Ăn ngoài · Có thay đổi**. Chi tăng từ **¥31.500** lên **¥32.000**, còn lại từ **−¥1.500** thành **−¥2.000**, chênh **−¥500**. Ảnh mobile dừng ở thẻ Ăn ngoài nên chỉ xác nhận được cảnh báo và số hiện tại. Cách tìm và đối chiếu số liệu khi chốt còn vướng UI-11. [Desktop](../screenshots/ngan-sach-da-chot-desktop.png), [mobile](../screenshots/ngan-sach-da-chot-mobile.png). |

### Phát hiện mới

#### UI-11 · medium · Số liệu khi chốt khó tìm và khó đối chiếu trên mobile

- **Bằng chứng** — Phần đầu trang ghi **Đã chốt** nhưng bảng hoặc thẻ ngay dưới đang hiện số hiện tại mà thiếu nhãn **Hiện tại**. Ví dụ **Ăn ngoài −¥2.000** chỉ nhận ra là số hiện tại khi đọc panel thấp hơn. Panel nằm sau toàn bộ danh sách và mã dùng bảng rộng tối thiểu 640 px ở mọi kích thước, phải cuộn ngang ở 390 px để tới nhóm **Hiện tại** và cột chênh lệch. Nút **Xem thay đổi** hiện mở danh sách cờ xem lại, còn panel so sánh nằm riêng bên dưới. [Kỳ đã chốt desktop](../screenshots/ngan-sach-da-chot-desktop.png), [mobile](../screenshots/ngan-sach-da-chot-mobile.png), [panel](../../src/components/budget/closed-snapshot.tsx), [cờ xem lại](../../src/components/budget/budget-panels.tsx).
- **Đề xuất** — Ghi **Số liệu hiện tại** cho bảng hoặc danh sách đang hiện. Bổ sung đường dẫn **So sánh với số liệu khi chốt** ngay cạnh cảnh báo hoặc nhãn **Đã chốt**. Dưới 1024 px chuyển panel sang thẻ theo danh mục, ưu tiên mục có thay đổi và hiện hai mốc cùng chênh lệch trên một thẻ. Cho đối chiếu cả **Hạn mức sau điều chỉnh** ở hai mốc vì ảnh mẫu chỉ đổi tiền đã chi nhưng luồng cũng cho phép điều chỉnh hạn mức. Chụp lại ở 390 px với thẻ so sánh đang hiển thị và thêm ca thay đổi hạn mức.

#### UI-12 · high · Số liệu thay đổi sau xem trước có thể làm kỳ nguồn thiếu trước khi người dùng thấy cảnh báo

- **Bằng chứng từ mã** — Lần xác nhận gửi số ứng và khóa gửi lặp mà thiếu số dư đã xem trước hoặc phiên bản tương ứng. Máy chủ tính lại và ghi khoản ứng trong cùng giao dịch. Nếu nguồn chuyển từ đủ sang thiếu, hộp thoại chỉ báo kết quả đã ứng bằng thông báo sau khi ghi. Nếu người dùng đã thấy cảnh báo thiếu, bước ghi cũng có thể dùng số thiếu mới. Hai ảnh xác nhận chỉ minh họa dữ liệu đứng yên. [Hộp thoại ứng](../../src/components/budget/budget-dialogs.tsx), [thao tác máy chủ](../../src/server/actions/budget.ts), [đặc tả ứng kỳ sau](design-spec.md#thao-tác-phân-bổ-lịch-sử-và-chốt-kỳ).
- **Đề xuất** — Gắn lần xác nhận với số liệu xem trước hoặc phiên bản tương ứng. Kiểm trong cùng giao dịch ghi và trả số trước/sau mới khi có thay đổi. Giữ hộp thoại mở, cập nhật cảnh báo và yêu cầu xác nhận lại trước khi ghi. Kiểm bằng hai tab với ca đủ thành thiếu và ca số thiếu tăng.

#### UI-13 · low · Đường chỉ ngày đang chọn đi qua chữ Ngày lương

- **Bằng chứng và đề xuất** — Trên Dòng tiền desktop, đường đứt tím chọn ngày **22/12** cắt ngang nhãn **Ngày lương · 25/12**. Giữ nhãn ngày lương ở trên vùng vẽ đường chọn hoặc đặt nền cùng màu thẻ phía sau chữ. Kiểm với ngày được chọn nằm sát ngày lương. [Dòng tiền desktop](../screenshots/dong-tien-desktop.png).

#### UI-14 · low · Nhãn vượt bị tách trên bảng kỳ đã chốt

- **Bằng chứng và đề xuất** — Trong bảng chính của kỳ đã chốt trên desktop, **Vượt** và **¥2.000** hoặc **¥2.100** nằm ở hai dòng riêng. Chừa chiều rộng tối thiểu theo cụm **Vượt {số tiền}** hoặc dành một dòng trạng thái riêng đủ rộng. Giữ cụm đó liền nhau khi có số dài và nhiều cột điều chỉnh. [Kỳ đã chốt desktop](../screenshots/ngan-sach-da-chot-desktop.png).

### Kết luận vòng 2

**Chưa đạt nghiệm thu giao diện Đợt 1.** Bảy trong mười mục vòng trước đạt. Các mục chặn nghiệm thu gồm:

- **UI-3** — Dải nút nổi vẫn phủ mép dưới nội dung cuộn trên mobile.
- **UI-5** — Liên kết **Đã chi** trên thẻ Ngân sách mobile thiếu chiều rộng vùng chạm tối thiểu với số ngắn.
- **UI-11** — Khó tìm và đối chiếu **Số liệu khi chốt** với **Hiện tại** trên mobile.
- **UI-12** — Luồng ứng có thể ghi với số liệu khác bản xem trước, kể cả khi phát sinh thiếu hụt chưa được xác nhận.

UI-6, UI-13 và UI-14 là các mục mức thấp và không chặn nghiệm thu.

## Vòng 3

Đã rà đủ **22 ảnh** chủ đề sáng trên `develop` tại `e0e2ed9`, gồm bản desktop và mobile của Tổng quan, Tổng quan thiếu dữ liệu, Giao dịch, Thêm giao dịch, Ngân sách, Vượt ngân sách, Kỳ đã chốt, Ứng kỳ sau, Ứng khi nguồn thiếu, Dòng tiền và Chào mừng. Đối chiếu với [đặc tả](design-spec.md), [bảng màu](tokens.css), [bố cục](typography-layout.md), [quy tắc biểu đồ](charts.md) và [nội dung tiếng Việt](copy-vi.md). Ảnh và mã xác nhận bố cục tĩnh và cách triển khai. Luồng thao tác, chủ đề tối, bàn phím ảo và trình đọc màn hình chưa được chạy trong vòng này.

| Mã | Kết quả | Quan sát và bằng chứng |
| --- | --- | --- |
| **UI-3** | **Đạt** | Mobile có dải riêng cho **Thêm giao dịch**. Hàng cuối có thể nằm một phần ngoài vùng nhìn khi còn nội dung để cuộn, dải nút nằm dưới ranh giới cuộn. Mã đặt nội dung trong phần tử cuộn riêng, còn dải nút và thanh điều hướng là các phần tử cùng cấp bên ngoài. [Tổng quan](../screenshots/tong-quan-mobile.png), [Giao dịch](../screenshots/giao-dich-mobile.png), [Ngân sách](../screenshots/ngan-sach-mobile.png), [Dòng tiền](../screenshots/dong-tien-mobile.png), [khung ứng dụng](../../src/components/shell/app-shell.tsx#L44-L66). |
| **UI-5** | **Đạt** | Cả cụm **Đã chi {số} / {hạn mức}** trên thẻ mobile là liên kết kiểu khối phủ vùng chi tiết, cao tối thiểu 44 px. Vùng chạm giữ nguyên chiều rộng với khoản **¥0**, kể cả hai thẻ nằm dưới phần ảnh chụp. Nút menu nằm riêng. [Ngân sách desktop](../screenshots/ngan-sach-desktop.png), [mobile](../screenshots/ngan-sach-mobile.png), [thành phần bảng](../../src/components/budget/budget-table.tsx#L312-L335). |
| **UI-11** | **Đạt** | **So sánh với số liệu khi chốt** nằm cạnh **Đã chốt**. Panel so sánh nằm trước danh sách **Số liệu sau thay đổi**. Desktop thấy hạn mức giữ **¥30.000**, đã chi **¥31.500 → ¥32.000**, còn lại **−¥1.500 → −¥2.000**, chênh **−¥500**. Mobile thấy thẻ **Ăn ngoài** và hai cột **Khi chốt / Sau thay đổi** cùng trong khung. Phần dưới nằm ngoài ảnh, mã xếp hai giá trị và chênh lệch theo từng chỉ số trong cùng thẻ. [Desktop](../screenshots/ngan-sach-da-chot-desktop.png), [mobile](../screenshots/ngan-sach-da-chot-mobile.png), [panel](../../src/components/budget/closed-snapshot.tsx). |
| **UI-12** | **Chưa đạt · high** | Luồng hiện kiểm tra lần hai khi bấm xác nhận và yêu cầu xác nhận lại nếu số đã đổi trước lần kiểm tra đó. Sau khi kiểm tra, ứng dụng gửi một yêu cầu ghi riêng. Yêu cầu ghi không mang số đã xác nhận và phía máy chủ ghi theo số mới. Nếu tab khác đổi kỳ nguồn giữa hai yêu cầu, mức thiếu mới vẫn có thể được ghi trước khi người dùng thấy. Mã còn có nhánh báo thiếu bằng thông báo sau khi ghi. [Hộp thoại](../../src/components/budget/budget-dialogs.tsx#L362-L442), [thao tác ghi](../../src/server/actions/budget.ts#L291-L326), [ca kiểm thử hiện có](../../e2e/quality.spec.ts#L64-L82). |

**Kiểm lại UI-12** — Hai bộ ảnh xác nhận hiển thị đúng **¥26.000 → ¥22.000** khi ứng ¥4.000 và **¥26.000 → −¥4.000** khi ứng ¥30.000, kèm hành động **Vẫn ứng ¥30.000** ở ca thiếu. Khi ghi, gửi cặp số trước/sau đã xác nhận hoặc mã phiên bản tương ứng. So khớp trong cùng giao dịch ghi, trước khi lưu khoản ứng. Nếu khác, trả lại số mới, giữ hộp thoại và yêu cầu xác nhận lần nữa. Ca kiểm thử hiện đổi số trước lần kiểm tra cuối. Bổ sung ca thay đổi có kiểm soát giữa lần kiểm tra cuối và lần ghi, gồm nguồn đủ thành thiếu và nguồn đã thiếu bị thiếu thêm. Cả hai ca phải giữ nguyên dữ liệu cho tới khi xác nhận số mới. [Ứng kỳ sau desktop](../screenshots/ung-ky-sau-desktop.png), [mobile](../screenshots/ung-ky-sau-mobile.png), [Kỳ nguồn thiếu desktop](../screenshots/ung-ky-sau-thieu-desktop.png), [mobile](../screenshots/ung-ky-sau-thieu-mobile.png).

### UI-13 · low · Đang sửa

Trên Dòng tiền desktop, đường chỉ ngày đang chọn **22/12** vẫn chạm nhãn **Ngày lương · 25/12**. Kiểm lại sau bản sửa với hai mốc sát nhau. Đặt nhãn trên vùng vẽ đường chọn hoặc dùng nền `--card` sau chữ, giữ khoảng hở 8 px khi đủ chỗ. Mục này không chặn nghiệm thu. [Dòng tiền desktop](../screenshots/dong-tien-desktop.png).

### UI-15 · medium · Biểu đồ vẽ số dư thực tế trong kỳ chưa có dữ liệu

- **Đang thấy** — Bộ lọc hiện **25/05/2025–24/06/2025**, thông báo **Kỳ này chưa có dữ liệu** và thẻ **Đã chi trong kỳ —**. Biểu đồ desktop vẫn ghi **Thực tế 25/05/2025–24/06/2025** và vẽ nét xanh phẳng quanh ¥400.000 trong khoảng đó. Trục sau đó nhảy từ tháng 6/2025 tới mốc dự báo tháng 12 mà hai đoạn được đặt sát nhau.
- **Cần thấy và cách sửa** — Khi khoảng đã chọn nằm ngoài phạm vi ghi sổ, hiện **Chưa có số dư thực tế cho kỳ này** trong phần biểu đồ và bảng thay thế. Bỏ điểm và nét thực tế của khoảng chưa có dữ liệu. Vẫn có thể hiện dự báo từ hôm nay trong phần riêng, ghi ngày bắt đầu đủ năm nếu khác năm với khoảng chọn. Nếu giữ chung khung, đánh dấu quãng thời gian bị lược trên trục. Trên hai kích thước, ghi đủ năm ở ngày bắt đầu ghi sổ khi khác năm với khoảng đã chọn. [Desktop](../screenshots/tong-quan-thieu-du-lieu-desktop.png), [mobile](../screenshots/tong-quan-thieu-du-lieu-mobile.png).

### Đạt trong vòng 3

- KPI **Còn tiêu được đến kỳ lương** giữ mức nhấn cao nhất và nêu mốc tính hôm nay. Trong ca thiếu dữ liệu, thẻ **Đã chi trong kỳ** dùng dấu **—**, có giải thích và có **Về kỳ hiện tại**. [Tổng quan desktop](../screenshots/tong-quan-desktop.png), [Tổng quan thiếu dữ liệu mobile](../screenshots/tong-quan-thieu-du-lieu-mobile.png).
- Ca vượt ngân sách hiện **Đã chi ¥36.000 / ¥30.000**, số còn lại **−¥6.000** và chữ **Vượt ¥6.000**. Dòng **Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000** giữ nguyên ở ca đã bù. [Vượt desktop](../screenshots/ngan-sach-vuot-desktop.png), [vượt mobile](../screenshots/ngan-sach-vuot-mobile.png), [Ngân sách desktop](../screenshots/ngan-sach-desktop.png).
- Bản mobile đã thấy nhãn thanh dưới trong một dòng ở 390 px. Bảng kỳ đã chốt desktop giữ **Vượt ¥2.000** liền cụm. Form giao dịch và thiết lập tiếp tục giữ nhãn, ngày và dấu tiếng Việt rõ trong các trạng thái đã chụp. [Giao dịch mobile](../screenshots/giao-dich-mobile.png), [Kỳ đã chốt desktop](../screenshots/ngan-sach-da-chot-desktop.png), [Thêm giao dịch desktop](../screenshots/them-giao-dich-desktop.png), [Thêm giao dịch mobile](../screenshots/them-giao-dich-mobile.png), [Chào mừng desktop](../screenshots/chao-mung-desktop.png), [Chào mừng mobile](../screenshots/chao-mung-mobile.png).

### Kết luận vòng 3

**Chưa đạt nghiệm thu giao diện Đợt 1.** UI-3, UI-5 và UI-11 đạt. UI-12 còn chặn vì số thiếu kỳ nguồn có thể thay đổi trước lúc ghi mà chưa được xác nhận. UI-15 cần sửa biểu đồ kỳ thiếu dữ liệu để tránh trình bày số dư không có căn cứ. UI-13 đang sửa riêng.

## Vòng 4

**Đạt nghiệm thu giao diện Đợt 1**.
