# Rà soát ảnh giao diện Đợt 3

Đã xem đủ **30 ảnh** từ bộ ảnh tại `e0e2ed9`, gồm 15 cặp desktop và mobile. Viewport desktop rộng 1440 px, một số ảnh chụp cả trang. Mobile là 390 × 844 px. Rà theo [đặc tả Đợt 3](wave3-spec.md), [nội dung tiếng Việt](copy-vi-wave3.md), [bố cục](typography-layout.md), [quy tắc biểu đồ](charts.md) và [quyết định dự án](../decisions.md). Số liệu trích từ fixture. Các trạng thái thay đổi khi thao tác, thứ tự focus, vùng chạm thực tế, trình đọc màn hình và chủ đề tối chưa được kiểm trực tiếp.

**Kết quả:** 1 high, 8 medium, 1 low. Ưu tiên UI3-1 vì nhãn **Đã đối soát** có thể khiến người dùng bỏ qua chênh lệch số dư đang cần xử lý.

## Phát hiện

### UI3-1 · high · Đối soát báo đã xong trong khi số dư cuối kỳ còn lệch

- **Ảnh và vùng** — Dòng trạng thái bên dưới bộ lọc, thẻ **Chênh lệch** và phần **Cần xem**. [Desktop](../screenshots/w3-doi-soat-desktop.png), [mobile](../screenshots/w3-doi-soat-mobile.png).
- **Đang thấy** — Khoảng **25/11–13/12** có huy hiệu xanh **Đã đối soát**, dù số dư sổ **¥651.590** so với sao kê **¥1**. Thẻ ghi **Còn chênh ¥651.589 ở 0 ngày**, bên dưới ghi **Không có dòng cần xem thêm**. Desktop cho thấy bản ghi đã đối soát thuộc **25/10–24/11**. Mã đặt trạng thái của bản ghi mới nhất cạnh khoảng đang xem. [Giao diện đối soát](../../src/components/reconciliation/reconciliation-view.tsx#L130-L137), [vị trí huy hiệu](../../src/components/reconciliation/reconciliation-view.tsx#L250-L259).
- **Cần thấy và cách sửa** — Huy hiệu cạnh khoảng đang xem phải phản ánh kết quả của chính tài khoản và khoảng đó. Khi chỉ có số cuối và số đang lệch, dùng `--warning` cho **Cần xem lại** và ghi **Số dư cuối kỳ chênh +¥651.589**. Trong **Cần xem**, ghi **Chưa có sao kê theo ngày để tìm dòng chênh**. Đặt **Đã đối soát** của khoảng trước trong lịch sử hoặc kèm đủ khoảng trước. Khi còn chênh, đổi nút thành **Lưu để xem lại** và cho xem trước ghi chú cùng lần lưu. Kiểm lại với bản ghi cũ ở khoảng khác, bản ghi cùng khoảng đã thay đổi và ca số dư cuối khớp.

### UI3-2 · medium · Ô chọn khoảng đối soát hiển thị ngày theo tháng trước

- **Ảnh và vùng** — **Từ ngày** và **Đến ngày**. [Desktop](../screenshots/w3-doi-soat-desktop.png), [mobile](../screenshots/w3-doi-soat-mobile.png).
- **Đang thấy** — Ô ngày ghi **11/25/2026** và **12/13/2026**, trong khi tóm tắt bên dưới dùng **25/11–13/12**. Ngày như **03/04** dễ bị đọc ngược. [Hai ô ngày](../../src/components/reconciliation/reconciliation-view.tsx#L197-L222).
- **Cần thấy và cách sửa** — Dùng `DateInput` như Giao dịch Đợt 1, hiển thị **25/11/2026** và **13/12/2026**, gợi ý **dd/mm/yyyy**, giữ giá trị ISO trong URL. Giữ nhãn gắn với trường và nút lịch đủ vùng chạm 44 px. Kiểm ca 03/04 khi thiết bị dùng ngôn ngữ tiếng Anh.

### UI3-3 · medium · Biểu đồ và KPI báo cáo đối chiếu hai khoảng khác nhau

- **Ảnh và vùng** — **Kỳ trước cùng mốc**, hai thẻ KPI và biểu đồ **Các kỳ gần đây**. [Desktop](../screenshots/w3-bao-cao-desktop.png), [mobile](../screenshots/w3-bao-cao-mobile.png).
- **Đang thấy** — KPI kỳ so sánh đúng theo **25/10–12/11**, **¥153.548**. Biểu đồ dùng **25/10–24/11**, **¥182.556**, và phụ đề **Trung bình ¥182.556** trong khi chế độ trung bình chưa được chọn. KPI **Kỳ này** ghi **25/11–24/12** dù dòng giải thích cho biết chỉ tính đến hết 13/12.
- **Cần thấy và cách sửa** — Trong khối cùng mốc, dùng chung hai khoảng **25/11–13/12** và **25/10–12/11** cho KPI, biểu đồ, bảng thay thế và đường dẫn giao dịch. Giữ khoảng chọn **25/11–24/12** ở bộ lọc. Nếu giữ biểu đồ lịch sử trọn kỳ riêng, ghi rõ **Xu hướng các kỳ trọn vẹn** và nêu khoảng thực tế của thanh đang dở. Chỉ ghi **Trung bình** ở khối dùng trung bình.

### UI3-4 · medium · Báo cáo thiếu dữ liệu vẫn hiển thị số ¥0

- **Ảnh và vùng** — Thẻ **Kỳ so sánh**, phần đầu biểu đồ và cột **Nhóm khoản chi**. [Desktop](../screenshots/w3-bao-cao-trong-desktop.png), [mobile](../screenshots/w3-bao-cao-trong-mobile.png).
- **Đang thấy** — Kỳ tháng 01/2025 báo chưa có dữ liệu và thẻ hiện **—**, nhưng biểu đồ và nhóm khoản hiện **¥0**. Kỳ so sánh tháng 12/2024 cũng hiện **¥0** kèm **Không có mẫu số để tính tỷ lệ**. Hai khoảng đều đứng trước ngày bắt đầu ghi sổ của fixture.
- **Cần thấy và cách sửa** — Truyền trạng thái có dữ liệu tới từng kỳ, nhóm, biểu đồ và bảng. Hiện **—** và **Chưa có dữ liệu kỳ trước cho 01/12/2024–31/12/2024**. Với khoảng thiếu dữ liệu, bỏ thanh, giá trị giả và đích chi tiết tương ứng. Chỉ dùng **¥0** và giải thích mẫu số bằng 0 khi kỳ đủ phạm vi và thực sự không phát sinh theo bộ lọc. Giữ hai mốc, **Nhập CSV** và **Về kỳ hiện tại**.

### UI3-5 · medium · Báo cáo ví thiếu tên chỉ số và tính trả thẻ vào số lần mua

- **Ảnh và vùng** — KPI đầu trang, ba dòng tiền và bảng **Theo cửa hàng**. [Desktop](../screenshots/w3-bao-cao-vi-desktop.png), [mobile](../screenshots/w3-bao-cao-vi-mobile.png).
- **Đang thấy** — **Kỳ này ¥169.098** nằm ngay trên **Tiền ra −¥171.598** và **Thay đổi ròng +¥110.902**. Tên KPI không cho biết đang so sánh đại lượng nào. Bảng gắn **2** ở cột **Số lần mua** của **Trả thẻ tín dụng**, trong khi ngay trên có hướng dẫn xem kỳ sao kê.
- **Cần thấy và cách sửa** — Gọi tên đại lượng trên KPI và biểu đồ, chẳng hạn **Chi ròng từ ví** nếu số thực sự là chi sau bù hoàn/nhận lại, kèm một dòng nêu các khoản có trong phép tính. Giữ **Tiền ra** là tổng luồng ra và **Thay đổi ròng** là tiền vào trừ tiền ra. Đưa **Trả thẻ** vào dòng nhóm riêng có **Xem kỳ sao kê**, dùng **—** cho số lần mua và chi trung bình, loại hai lần trả khỏi bộ đếm mua.

### UI3-6 · medium · Số phải trả lại bị trình bày thành số cần nhận âm

- **Ảnh và vùng** — Bảng người tham gia và tổng sau hoàn tiền. [Chi tiết desktop](../screenshots/w3-chia-tien-desktop.png), [mobile](../screenshots/w3-chia-tien-mobile.png), [Người tham gia desktop](../screenshots/w3-nguoi-desktop.png), [mobile](../screenshots/w3-nguoi-mobile.png).
- **Đang thấy** — Chi tiết ghi An **Phải trả ¥2.000**, **Đã nhận ¥2.000** và **Còn cần nhận −¥166**. Màn người tham gia dùng đúng số phải trả sau hoàn là **¥1.834**, có chữ phụ **Cần trả lại cho An ¥166** nhưng vẫn đặt **−¥166** dưới cột **Còn cần nhận**. Chi tiết ghi **Còn cần nhận tổng ¥750** trong khi màn người tham gia ghi **¥916**.
- **Cần thấy và cách sửa** — Tại chi tiết, hiện **Phải trả sau hoàn ¥1.834** và cho xem phần hoàn **¥166** từ mức gốc **¥2.000**. Trong hai màn, dùng chung **Cần trả lại cho An ¥166** và tách tổng **Còn cần nhận ¥916** với **Cần trả lại ¥166**. Nếu hiện số bù trừ **¥750**, ghi rõ **Chênh lệch thu trừ trả**, đặt sau hai nghĩa vụ riêng. Kiểm nhận đủ trước khi cửa hàng hoàn tiền và nhận một phần sau hoàn tiền.

### UI3-7 · medium · Dòng CSV vẫn mang nhãn Hợp lệ khi chưa đủ điều kiện nhập

- **Ảnh và vùng** — Bộ lọc trạng thái, Dòng 2 và 3, thanh tổng hợp ở bước **Kiểm tra**. [Desktop](../screenshots/w3-nhap-kiem-tra-desktop.png), [mobile](../screenshots/w3-nhap-kiem-tra-mobile.png).
- **Đang thấy** — Hai dòng thiếu danh mục được gắn huy hiệu **Hợp lệ**. Thanh ghi **3 dòng sẽ nhập** rồi báo **Còn 2 dòng cần chọn danh mục** và khóa **Tiếp tục**. Người dùng phải đối chiếu hai vùng để biết dòng nào chặn mình.
- **Cần thấy và cách sửa** — Dùng **Cần chọn danh mục** tại từng dòng thiếu và gần trường tương ứng, với trạng thái cùng nhóm lọc như lỗi cần xử lý. Tách **Sẵn sàng nhập** khỏi **Cần xử lý** và tính tổng từ cùng điều kiện với nút **Tiếp tục**. Sau khi chọn hợp lệ, chuyển dòng sang **Hợp lệ** và cập nhật bộ đếm ngay. Khi còn một ngày sai, giữ số dòng trong tệp và giá trị gốc như hiện tại. [Thanh tổng hợp và điều kiện tiếp tục](../../src/components/import/import-wizard.tsx#L637-L665).

### UI3-8 · medium · Thanh tổng hợp nhập CSV che dòng cần kiểm tra

- **Ảnh và vùng** — Bước **Kiểm tra** desktop, ranh giới Dòng 3 và Dòng 4. [Desktop](../screenshots/w3-nhap-kiem-tra-desktop.png), [mobile](../screenshots/w3-nhap-kiem-tra-mobile.png).
- **Đang thấy** — Trên ảnh toàn trang desktop, thanh **1 lỗi · 0 nghi trùng** nằm chồng lên đầu Dòng 4, che số dòng, trạng thái và thông tin đối chiếu ở đầu thẻ. Mã dùng thanh `sticky bottom-0` trong cùng phần danh sách.
- **Cần thấy và cách sửa** — Dành hàng riêng cho thanh thao tác bên ngoài vùng danh sách cuộn, hoặc để thanh theo luồng ở cuối danh sách, chừa ít nhất 12 px giữa thanh và thẻ. Nếu dùng vùng cuộn riêng, cần đặt đệm cuối và khoảng cuộn khi focus để nhãn, trường và vòng `--ring` luôn nhìn thấy. Kiểm ở viewport desktop 1440 × 900 và mobile 390 × 844 với lỗi tại các hàng đầu, giữa và cuối.

### UI3-9 · medium · Hai bước khôi phục dùng hai loại số đếm cho giao dịch

- **Ảnh và vùng** — Dòng **Giao dịch** của bảng xem trước và câu đầu hộp xác nhận. [Xem trước desktop](../screenshots/w3-sao-luu-desktop.png), [mobile](../screenshots/w3-sao-luu-mobile.png), [xác nhận desktop](../screenshots/w3-khoi-phuc-xac-nhan-desktop.png), [mobile](../screenshots/w3-khoi-phuc-xac-nhan-mobile.png).
- **Đang thấy** — Cùng tệp `ban-sao.json`, bảng ghi **Giao dịch 133**, hộp xác nhận ghi **69 giao dịch**. Mã bảng gộp các bản ghi nhóm `transaction*` còn hộp thoại đếm mảng giao dịch. Người dùng khó xác nhận phạm vi thay thế.
- **Cần thấy và cách sửa** — Hiện **Giao dịch · 69** ở cả bảng xem trước và hộp xác nhận. Mở chi tiết nhóm để đối chiếu số dòng tách và bản ghi liên quan, hoặc ghi rõ **133 bản ghi, gồm 69 giao dịch** nếu giữ tổng của nhóm. Dùng các tên đếm này cả ở màn kết quả. Giữ hành động **Tải bản sao hiện tại** trong cả hai bước. [Quy tắc nhóm và hộp xác nhận](../../src/components/backup/backup-view.tsx).

### UI3-10 · low · Copy cột trung bình gọi nhầm kỳ đối chiếu

- **Ảnh và vùng** — Hàng **Chủ nhà**, cột **Trung bình kỳ**. [Báo cáo ví desktop](../screenshots/w3-bao-cao-vi-desktop.png).
- **Đang thấy** — Cột trung bình ghi **¥85.000 · Bằng kỳ trước**, dù đang chọn **Trung bình các kỳ đã hoàn tất**.
- **Cần thấy và cách sửa** — Dùng **Bằng trung bình 1 kỳ** theo số kỳ thực dùng, hoặc **Bằng mức trung bình** khi số kỳ đã ghi rõ cạnh tiêu đề. Dùng **Bằng kỳ trước** ở chế độ so kỳ trước. [Hàm tạo nhãn](../../src/components/reports/report-labels.ts#L22-L32).

## Đạt

| Bộ ảnh | Phần đã xác nhận |
| --- | --- |
| [Báo cáo desktop](../screenshots/w3-bao-cao-desktop.png), [mobile](../screenshots/w3-bao-cao-mobile.png), [ví desktop](../screenshots/w3-bao-cao-vi-desktop.png), [mobile](../screenshots/w3-bao-cao-vi-mobile.png), [kỳ trống desktop](../screenshots/w3-bao-cao-trong-desktop.png), [mobile](../screenshots/w3-bao-cao-trong-mobile.png) | Bộ lọc thời gian nằm dưới tiêu đề, có mốc và trước/sau. Hai thước đo có tên rõ. Có thông tin về 19/30 ngày và một kỳ thực dùng trong chế độ trung bình. Tiền vào, ra và thay đổi ròng có chữ, dấu và số. Desktop cho thấy đủ nhóm khoản, bảng số liệu thay thế và truy chi tiết giao dịch. Ca trống giữ phép so sánh và đưa ra hai lối tiếp tục. |
| [Chọn tệp desktop](../screenshots/w3-nhap-chon-tep-desktop.png), [mobile](../screenshots/w3-nhap-chon-tep-mobile.png), [ánh xạ desktop](../screenshots/w3-nhap-anh-xa-desktop.png), [mobile](../screenshots/w3-nhap-anh-xa-mobile.png), [kiểm tra desktop](../screenshots/w3-nhap-kiem-tra-desktop.png), [mobile](../screenshots/w3-nhap-kiem-tra-mobile.png) | Bốn bước có thứ tự và dấu nhận biết bước hiện tại. Tệp mẫu Shift-JIS/CP932 có dòng tiếng Nhật đọc đúng, hiện mã hóa và dấu phân cách. Mỗi cột có mẫu và mục đích. Ngày sai **2026/12/32** được đánh dấu tại Dòng 6 kèm giá trị gốc. **Tiếp tục** bị khóa khi còn việc cần xử lý. |
| [Đối soát desktop](../screenshots/w3-doi-soat-desktop.png), [mobile](../screenshots/w3-doi-soat-mobile.png) | Ba chỉ số tách rõ, có nguồn sao kê và công thức chênh. Desktop có hàng theo ngày, để **—** và **Chưa đối chiếu** khi thiếu số nguồn. Dòng giải thích phạm vi kiểm theo ngày xuất hiện trước bảng. |
| [Người tham gia desktop](../screenshots/w3-nguoi-desktop.png), [mobile](../screenshots/w3-nguoi-mobile.png), [chi tiết desktop](../screenshots/w3-chia-tien-desktop.png), [mobile](../screenshots/w3-chia-tien-mobile.png), [form desktop](../screenshots/w3-chia-tien-form-desktop.png), [mobile](../screenshots/w3-chia-tien-form-mobile.png) | Chi tiết tách số tiền tác động tới ví và phần người dùng chịu. Form mở đúng giao dịch, có hai cách chia, hiện ba phần **¥2.000** cho tổng **¥6.000**, và có bước **Xem trước**. |
| [Quy tắc desktop](../screenshots/w3-quy-tac-desktop.png), [mobile](../screenshots/w3-quy-tac-mobile.png), [cảnh báo desktop](../screenshots/w3-canh-bao-desktop.png), [mobile](../screenshots/w3-canh-bao-mobile.png) | Thứ tự, mẫu tên, danh mục, trạng thái bật và chỗ thử quy tắc nhìn thấy rõ. Ngưỡng cảnh báo có tên, số và phạm vi bằng chữ, đọc được khi bỏ qua màu. |
| [Sao lưu desktop](../screenshots/w3-sao-luu-desktop.png), [mobile](../screenshots/w3-sao-luu-mobile.png), [xác nhận desktop](../screenshots/w3-khoi-phuc-xac-nhan-desktop.png), [mobile](../screenshots/w3-khoi-phuc-xac-nhan-mobile.png), [xuất desktop](../screenshots/w3-xuat-csv-desktop.png), [mobile](../screenshots/w3-xuat-csv-mobile.png) | Xuất CSV nêu khoảng, **31 giao dịch** và hai tùy chọn UTF-8. Sao lưu có lời nhắc về dữ liệu tài chính và bản nén. Xem trước khôi phục có tên tệp, dải phiên bản, khoảng ngày và bảng trước/sau. Hộp xác nhận nói rõ sẽ thay thế toàn bộ dữ liệu, có lựa chọn quay lại và tải bản sao hiện tại. |

Thanh điều hướng dưới trong một số ảnh Đợt 3 còn ngắt nhãn dài. Ảnh Đợt 3 chụp tại `bdea54d`, trước thay đổi thành phần chung `MobileNav` đã có trên `develop`. Ảnh Đợt 1 mới cho thấy nhãn vừa một dòng ở 390 px. Chụp lại Đợt 3 trên mã đã nhập để xác nhận phần dùng chung. [Báo cáo mobile Đợt 3](../screenshots/w3-bao-cao-mobile.png), [Tổng quan mobile Đợt 1](../screenshots/tong-quan-mobile.png), [thanh điều hướng](../../src/components/shell/mobile-nav.tsx).

Bộ ảnh chưa bao phủ xác nhận và kết quả nhập CSV, quyết định dòng nghi trùng, đối soát khớp hoặc thay đổi sau khi lưu, liên kết khoản nhận lại, tệp sao lưu lỗi hoặc ngoài dải phiên bản và kết quả khôi phục. Các ca này cần kiểm riêng theo [mục bàn giao](wave3-spec.md#kiểm-tra-bàn-giao).
