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
