# Rà soát ảnh giao diện Đợt 2

Đã xem đủ **26 ảnh** ở `846d7a5`, gồm 13 cặp desktop và mobile trên fixture ngày **13/12/2026**. Desktop rộng 1440 px, một số ảnh chụp toàn trang. Mobile là 390 × 844 px. Đối chiếu [đặc tả Đợt 2](wave2-spec.md), [nội dung tiếng Việt](copy-vi-wave2.md), [bảng thuật ngữ](review-copy.md#bảng-thuật-ngữ-chuẩn) và [quy tắc biểu đồ](charts.md). Kiểm mã ở các chỗ ảnh chỉ cho thấy trạng thái trước thao tác. Chưa chạy luồng tương tác, cuộn với bàn phím ảo, chủ đề tối hoặc trình đọc màn hình trong vòng này.

**Kết quả** — 1 high, 7 medium, 3 low. UI2-1 chặn nghiệm thu luồng khớp vì một khoản thu khác số tiền có thể làm khoản dự kiến biến mất khỏi dự báo. Mốc trả thẻ đang sửa fixture và được ghi riêng.

## Phát hiện

### UI2-1 · high · Giao dịch sai số tiền vẫn có thể khớp toàn bộ kế hoạch

- **Ảnh và vùng** — Danh sách ứng viên và nút **Xác nhận khớp** trong ngăn **Khớp với kế hoạch**. [Desktop](../screenshots/w2-khop-tu-giao-dich-desktop.png), [mobile](../screenshots/w2-khop-tu-giao-dich-mobile.png).
- **Đang thấy** — Khoản thu **¥2.000** của An có thể chọn để khớp với **Thưởng cuối năm ¥50.000** hoặc **Lương tháng ¥280.000**. Từng dòng báo chênh nhưng vẫn có nút chọn. Từ mã, sau khi chọn, giao diện gửi liên kết và máy chủ có thể đánh dấu đã khớp mà không kiểm số tiền, tài khoản hay hướng thực tế. Khoản lương có thể rời dự báo toàn bộ. [Ngăn từ giao dịch](../../src/components/matching/transaction-match-panel.tsx), [thao tác máy chủ](../../src/server/actions/planned.ts#L156-L177), [ghi liên kết](../../src/server/repo/planned.ts#L150-L174).
- **Cần thấy và cách sửa** — Hiện ứng viên lệch như dòng cần đối chiếu, khóa chọn và ghi **Hai khoản khác số tiền. Kiểm tra hoặc sửa khoản cần khớp.** Kèm **Sửa kế hoạch** và **Xem giao dịch**. Khóa **Xác nhận khớp** cho tới khi có lựa chọn hợp lệ ở cả hai chiều. Kiểm lại số tiền, hướng, tài khoản và trạng thái liên kết trong giao dịch ghi, dùng luồng kỳ sao kê cho thanh toán thẻ một phần. Kiểm ca ¥2.000 với ¥280.000, ứng viên đổi tiền sau khi mở ngăn và ca cùng số tiền nhưng lệch vài ngày.

### UI2-2 · medium · Màn chưa có ứng viên vẫn hứa khoản sẽ rời dự báo

- **Ảnh và vùng** — Trạng thái **Chưa có gợi ý**, khung **Tác động lên dự báo** và thanh cuối. [Desktop](../screenshots/w2-khop-desktop.png), [mobile](../screenshots/w2-khop-mobile.png).
- **Đang thấy** — Ngăn chưa có ứng viên nhưng ghi **Khoản kế hoạch ¥3.000 ngày 19/12 sẽ rời dự báo** và hiện **Xác nhận khớp** đang bật. Liên kết **Xem dự báo trước và sau** chỉ mở tab Dự báo hiện hành, không có bản so sánh cho khoản đang xem. [Khung tác động](../../src/components/matching/match-panel.tsx#L349-L373).
- **Cần thấy và cách sửa** — Ở trạng thái trống, dùng **Chưa có gợi ý. Chọn Tìm giao dịch để đổi khoảng ngày.** và đưa focus tới trường đầu tiên khi người dùng mở bộ lọc. Giữ khung tác động tới khi chọn một ứng viên hợp lệ. Khi đó hiển thị hai khoản, ngày, tài khoản, số tiền và tác động dự báo đã tính. Chỉ ghi **Xem dự báo trước và sau** khi mở được bản so sánh. Nếu giữ đích hiện tại, ghi **Xem dự báo hiện tại**.

### UI2-3 · medium · Dự báo thiếu bộ lọc tài khoản thanh khoản

- **Ảnh và vùng** — Phần giữa bộ lọc kỳ và ba KPI. [Desktop](../screenshots/w2-du-bao-desktop.png), [mobile](../screenshots/w2-du-bao-mobile.png).
- **Đang thấy** — Kỳ **25/11–24/12** hiện rõ, thẻ đầu ghi **3 tài khoản thanh khoản**, nhưng không có lựa chọn tài khoản cho biểu đồ và số dư đang xem. Trang hiện lấy dữ liệu theo bộ lọc thời gian. [Trang Dòng tiền](../../src/app/(app)/dong-tien/page.tsx).
- **Cần thấy và cách sửa** — Thêm **Tài khoản đang xem** ngay dưới khoảng thời gian, mặc định **Tất cả tài khoản thanh khoản** và lưu lựa chọn trên URL. Khi đổi tài khoản, cập nhật cùng phạm vi ở thẻ số dư, biểu đồ, ngày thấp nhất và bảng theo ngày. Giữ **Còn tiêu được đến kỳ lương** theo toàn bộ tài khoản thanh khoản, như nhãn hiện có, và giữ liên kết giải thích phép tính. Đây cũng là điểm vào để kiểm dòng tiền của tài khoản trả thẻ.

### UI2-4 · medium · Thanh hành động của mô phỏng mobile chen chỗ với nút thêm giao dịch

- **Ảnh và vùng** — Cuối màn **Nếu mua món này?**, ngay dưới số sau khi mua. [Mobile](../screenshots/w2-mo-phong-mobile.png), [desktop](../screenshots/w2-mo-phong-desktop.png).
- **Đang thấy** — Ở 390 × 844, thanh **Hủy / Tiếp tục** dừng sát giữa khối kết quả, nơi mới lộ một phần nhãn **Còn tiêu được đến kỳ lương**. Bên dưới còn dải **Thêm giao dịch** và thanh điều hướng. Cảnh báo vượt **¥5.800**, số dư thấp nhất và bản so sánh nằm ngoài khung ban đầu, trong khi hai hành động ghi chép cùng xuất hiện rất gần nhau.
- **Cần thấy và cách sửa** — Dùng khung form toàn màn hình trên mobile như ngăn khớp, với nội dung cuộn riêng và một thanh **Hủy / Tiếp tục** có đệm vùng an toàn. Đưa cảnh báo vượt và số dư thấp nhất lên ngay sau hàng **Còn lại trước / sau khi mua**. Giữ biểu đồ và bảng ở dưới phần kết quả. Kiểm ở 390 px và khi bàn phím số mở để phần đang focus không bị che.

### UI2-5 · medium · Bảng xem trước ngân sách trên mobile cắt cột thay đổi

- **Ảnh và vùng** — Thẻ **Xem trước thay đổi**, hàng **Nguồn thu** và cột **Chênh**. [Mobile](../screenshots/w2-mau-ngan-sach-xem-truoc-mobile.png), [desktop](../screenshots/w2-mau-ngan-sach-xem-truoc-desktop.png).
- **Đang thấy** — Ở 390 px, **Nguồn** dính vào **¥285.000** và phần diễn giải tràn ngoài thẻ. Cột **Chênh** chỉ thấy một phần, các cột danh mục và phương pháp bị bẻ thành nhiều dòng ngắn. Mã dùng bảng cuộn ngang cho cả hai kích thước. [Phần xem trước](../../src/components/budget-methods/budget-methods-view.tsx#L443-L468), [bảng](../../src/components/budget-methods/budget-methods-view.tsx#L537-L569).
- **Cần thấy và cách sửa** — Dưới breakpoint desktop, hiện thẻ theo danh mục hoặc quỹ. Hàng đầu ghi tên, loại thay đổi và phương pháp đề xuất. Hàng dưới ghi **Trước**, **Sau**, **Chênh lệch** với số căn phải và `tabular-nums`. Đặt nhãn nguồn trên dòng riêng, dùng `gap-2` và cho phần diễn giải xuống dòng trong thẻ. Với đề xuất xung đột, đặt nút chọn ngay trên thẻ liên quan. Desktop giữ bảng, bổ sung cột **Nguồn** hoặc hiện nguồn ngay dưới tên phương pháp.

### UI2-6 · medium · Hai phạm vi tiền chưa phân bổ dùng chung tên và khoản dự kiến mang nhãn thực nhận

- **Ảnh và vùng** — Hai thẻ tổng trên màn **Mẫu ngân sách** và bản xem trước. [Chọn mẫu desktop](../screenshots/w2-mau-ngan-sach-desktop.png), [mobile](../screenshots/w2-mau-ngan-sach-mobile.png), [xem trước desktop](../screenshots/w2-mau-ngan-sach-xem-truoc-desktop.png), [mobile](../screenshots/w2-mau-ngan-sach-xem-truoc-mobile.png).
- **Đang thấy** — Cùng màn desktop ghi **Tiền chưa phân bổ ¥0** ở đầu và **Tiền chưa phân bổ trước / sau ¥94.000 → ¥94.000** ở bản xem trước dù các dòng đều giữ nguyên. KPI trên lấy số của danh mục Chưa phân bổ trong Ngân sách, bản xem trước lấy số theo phép tính của mẫu. Dòng **Nguồn thu thực nhận ¥285.000 · Một phần dự kiến từ lương chưa nhận** trộn hai trạng thái ngay trong một nhãn. [Nguồn KPI](../../src/app/(app)/ngan-sach/phuong-phap/page.tsx), [nhóm nguồn thu](../../src/server/repo/budget-methods.ts#L69-L96).
- **Cần thấy và cách sửa** — Dùng cùng cơ sở cho đầu trang và bản xem trước nếu cùng đo tiền còn để phân bổ. Nếu giữ cả hai số, ghi **Còn lại ở danh mục Chưa phân bổ** và **Tiền chưa phân bổ theo phương pháp**, kèm công thức ngắn của số thứ hai. Đổi tổng ¥285.000 thành **Nguồn thu dùng để xem trước**, tách riêng **Đã nhận** và **Dự kiến từ lương chưa nhận** với số từng phần. Ở 50/30/20, ghi rõ cơ sở thực nhận dùng khi áp dụng. Với bản giữ nguyên, hiển thị **Không có thay đổi để áp dụng** cho phần tiền. Nếu thao tác còn lưu lựa chọn phương pháp, nói rõ phạm vi đó trong xác nhận.

### UI2-7 · medium · Ngày trích và tài khoản trả thẻ xuống dưới phần cần đọc trước

- **Ảnh và vùng** — Đầu **Kỳ sao kê** và ba thẻ số tiền. [Mobile](../screenshots/w2-the-mobile.png), [desktop](../screenshots/w2-the-desktop.png).
- **Đang thấy** — Ảnh mobile hiện đủ cả ba thẻ đều **¥45.710**, nhưng dòng **Chốt 24/12 · Trích 10/01/2027 · Tài khoản trả Ngân…** mới lộ một phần ở ranh giới cuộn. Muốn biết tài khoản nào phải đủ tiền và mở kế hoạch, người dùng phải cuộn qua các số trùng nhau. Desktop đã có đủ thông tin cạnh nhau.
- **Cần thấy và cách sửa** — Đưa **Trích 10/01/2027 · Ngân hàng chính** vào ngay dưới **Còn phải trả**. Trên mobile, đặt thẻ có nhấn này ngay sau bộ chọn kỳ, gộp **Dư nợ hiện tại** và **Số phải trả kỳ sao kê** thành hai hàng phụ gọn. Giữ nhãn **Dự kiến** ở số chưa chốt, ghi **Tài khoản trả: Ngân hàng chính** và đặt **Xem kế hoạch** cạnh ngày trích. Kiểm thêm kỳ đã trả một phần để bảo đảm ba số khác nhau vẫn đọc đúng.

### UI2-8 · medium · Kakeibo dẫn số chi sang Ngân sách thay vì giao dịch của kỳ

- **Ảnh và vùng** — Thẻ **Chi trong kỳ ¥160.238** và liên kết bên dưới. [Desktop](../screenshots/w2-kakeibo-desktop.png), [mobile](../screenshots/w2-kakeibo-mobile.png).
- **Đang thấy** — Thẻ **Thu trong kỳ** mở giao dịch, thẻ **Chi trong kỳ** ghi **Xem ngân sách** và dẫn về Ngân sách. Từ con số cần giải thích cho câu hỏi **Tôi đã dùng tiền vào đâu?**, người dùng chưa mở thẳng được các khoản đã tính vào tổng chi. [Đích liên kết](../../src/components/kakeibo/kakeibo-view.tsx#L97-L126).
- **Cần thấy và cách sửa** — Đặt **Xem giao dịch chi** dưới số chi, mở Giao dịch theo đúng kỳ và cùng tập chi/hoàn dùng trong KPI, giữ mốc khi quay lại. Nếu cần, đặt **Xem ngân sách** thành hành động phụ. Trên mobile, có thể dùng ba hàng số gọn để câu hỏi đầu tiên xuất hiện sớm hơn, vẫn giữ vùng chạm 44 px của các đích chi tiết.

### UI2-9 · low · Trục tiền dùng hậu tố tiếng Anh và mốc ngày thiếu khoảng hở

- **Ảnh và vùng** — Trục dọc, điểm thấp nhất và ngày lương trên biểu đồ desktop. [Dự báo](../screenshots/w2-du-bao-desktop.png), [mô phỏng](../screenshots/w2-mo-phong-desktop.png).
- **Đang thấy** — Trục ghi **¥1.000k**, **¥750k**. Ở Dự báo, đường chọn ngày sát chữ **Ngày lương** và đường ngày lương chạy qua cụm nhãn **Thấp nhất · 22/12 · ¥644.516**. Ảnh mobile dừng trước biểu đồ.
- **Cần thấy và cách sửa** — Dùng chung formatter trục của Đợt 1, ví dụ **¥1.000.000** ở desktop, **¥1 triệu** ở mobile, và giữ số đầy đủ ở tooltip, bảng. Đặt nhãn thấp nhất về phía còn chỗ, chừa tối thiểu 8 px với đường đứng gần nhất hoặc dùng nền `--card` sau nhãn. Khi thiếu chỗ, giữ số và ngày trong dòng tóm tắt sẵn có. [Trục và mốc](../../src/components/cashflow/forecast-chart.tsx#L183-L224), [formatter hiện có](../../src/components/charts/balance-chart.tsx#L27-L38).

### UI2-10 · low · Nhãn “Đáy” lệch thuật ngữ của Dự báo

- **Ảnh và vùng** — Hai hàng số dư dưới khối kết quả mô phỏng. [Desktop](../screenshots/w2-mo-phong-desktop.png), [mobile](../screenshots/w2-mo-phong-mobile.png).
- **Đang thấy** — Desktop ghi **Đáy gốc** và **Đáy mới** với hai mốc **¥644.516 ngày 22/12** và **¥632.516 ngày 22/12**. Mobile ở đầu phần kết quả, mã dùng chung hai nhãn.
- **Cần thấy và cách sửa** — Dùng **Số dư thấp nhất trước khi mua** và **Số dư thấp nhất sau khi mua**, giữ ngày cùng từng giá trị. Trong **Xem cách tính**, bổ sung **tiền giữ cho quỹ** sau **dự phòng** như công thức ở Dự báo và ghi chỉ trừ phần chưa tính vào dòng tiền ra. [Nhãn và công thức](../../src/components/simulation/simulation-form.tsx#L570-L631).

### UI2-11 · low · Desktop hiển thị cấu hình mặc định khi chưa chọn phương pháp

- **Ảnh và vùng** — Cột phải màn **Mẫu ngân sách** khi mới mở. [Desktop](../screenshots/w2-mau-ngan-sach-desktop.png), [mobile](../screenshots/w2-mau-ngan-sach-mobile.png).
- **Đang thấy** — Desktop ghi **Chưa chọn phương pháp** nhưng mở sẵn **Cấu hình · Phong bì**, đánh dấu các danh mục và hiện **Lưu cấu hình**. Mobile chỉ hiện bước **Chọn phương pháp** và khóa **Cấu hình**. Hai bản thể hiện khác nhau về trạng thái đã chọn.
- **Cần thấy và cách sửa** — Khi chưa chọn, khung cấu hình desktop ghi **Chọn một phương pháp để cấu hình** và chưa hiện trường lưu. Sau khi chọn, phân biệt **Đã chọn để xem trước** với **Phương pháp đang dùng** nếu lựa chọn chưa lưu. Khi bỏ phương pháp đang sửa, mở phương pháp đã chọn còn lại hoặc trở về trạng thái trống.

## Đang sửa fixture · Mốc Trả thẻ

Ảnh Dự báo có chú giải hình vuông **Trả thẻ** nhưng không có mốc tương ứng. Ảnh kỳ sao kê ghi ngày trích **10/01/2027**, ngoài tầm nhìn **13/12/2026–07/01/2027**. **Đang sửa** fixture, không tính vào các phát hiện trên. Ở bản chụp tiếp theo, kiểm một mốc hình vuông trong tầm nhìn, một dòng nghĩa vụ đúng số còn phải trả, ngày trích và liên kết mở đúng kỳ sao kê. [Dự báo desktop](../screenshots/w2-du-bao-desktop.png), [Kỳ sao kê desktop](../screenshots/w2-the-desktop.png).

## Đạt

| Bộ ảnh | Phần đã xác nhận |
| --- | --- |
| [Dự báo desktop](../screenshots/w2-du-bao-desktop.png), [mobile](../screenshots/w2-du-bao-mobile.png) | Ba KPI có vai trò riêng và dùng nhãn chuẩn. Desktop tách phạm vi lịch sử và dự báo, có thực tế nét liền, dự báo nét đứt, chú giải, ngày lương, mốc đến hạn, ngày thấp nhất và lối mở bảng thay thế. **Dòng cấu thành** giữ ngày, dấu tiền và khoản dự phòng riêng. |
| [Kế hoạch desktop](../screenshots/w2-ke-hoach-desktop.png), [mobile](../screenshots/w2-ke-hoach-mobile.png) | Có nguồn **Nhập tay / Từ lịch định kỳ / Từ lịch thẻ**, tài khoản và trạng thái. **Phòng tập** có tên lịch nguồn. **Thưởng cuối năm** có nhãn **Thu chưa xác nhận** ở cả hai bản, desktop giải thích ngoài phép tính và có nút xác nhận. |
| [Định kỳ desktop](../screenshots/w2-dinh-ky-desktop.png), [mobile](../screenshots/w2-dinh-ky-mobile.png), [Thêm lịch desktop](../screenshots/w2-them-lich-desktop.png), [mobile](../screenshots/w2-them-lich-mobile.png) | Phân biệt hóa đơn và lương thực nhận. Danh sách có lần kế tiếp, số tiền và trạng thái. Form giữ nhãn trường và hiển thị ngày **13/12/2026**. Desktop có xem trước lịch ngày 31 kéo về **28/02/2027**, giải thích và ghi số lần trong tầm dự báo. |
| [Mô phỏng desktop](../screenshots/w2-mo-phong-desktop.png), [mobile](../screenshots/w2-mo-phong-mobile.png) | Có lựa chọn **Tiền mặt / Thẻ**, ngày mua, danh mục và tài khoản. Ca tiền mặt **¥12.000** cho thấy còn lại **¥6.200 → −¥5.800**. Desktop nói rõ **Mua sắm vượt ¥5.800**, thấy hai mốc thấp nhất và nút trung gian **Tiếp tục**. |
| [Kỳ sao kê desktop](../screenshots/w2-the-desktop.png), [mobile](../screenshots/w2-the-mobile.png) | Có hai tab **Giao dịch / Kỳ sao kê**, bộ chuyển kỳ, nhãn **Dự kiến** và ba số riêng. Desktop có giao dịch mua/hoàn, lịch sử và hai hành động **Ghi trả thẻ / Khớp giao dịch trả thẻ**. |
| [Quỹ mục tiêu desktop](../screenshots/w2-quy-muc-tieu-desktop.png), [mobile](../screenshots/w2-quy-muc-tieu-mobile.png), [Chi tiết desktop](../screenshots/w2-quy-chi-tiet-desktop.png), [mobile](../screenshots/w2-quy-chi-tiet-mobile.png) | Danh sách có tổng giữ, đích và tiến độ bằng số. Chi tiết giữ **Đang giữ / Số tiền mục tiêu / Còn cần**. Nút **Rút quỹ** khóa khi quỹ có ¥0. Thiếu hạn giải thích vì sao chưa có lịch góp và có nút đặt hạn. |
| [Mẫu desktop](../screenshots/w2-mau-ngan-sach-desktop.png), [mobile](../screenshots/w2-mau-ngan-sach-mobile.png), [Xem trước desktop](../screenshots/w2-mau-ngan-sach-xem-truoc-desktop.png), [mobile](../screenshots/w2-mau-ngan-sach-xem-truoc-mobile.png) | Đủ sáu tên mẫu theo bảng thuật ngữ. Có thể chọn đồng thời **Phong bì** và **Trích quỹ trước**, thấy thứ tự, giữ hạn mức hiện tại theo từng danh mục và mở bước xem trước riêng. Mobile có tiến trình ba bước. |
| [Kakeibo desktop](../screenshots/w2-kakeibo-desktop.png), [mobile](../screenshots/w2-kakeibo-mobile.png) | Có thu, chi, số đã giữ theo kỳ. Bản desktop đủ bốn câu hỏi, **Ghi chú cuối kỳ**, **Lưu nháp / Lưu ghi chú**, và câu **Ghi chú không tạo phân bổ**. |
| [Khớp từ kế hoạch desktop](../screenshots/w2-khop-desktop.png), [mobile](../screenshots/w2-khop-mobile.png), [Khớp từ giao dịch desktop](../screenshots/w2-khop-tu-giao-dich-desktop.png), [mobile](../screenshots/w2-khop-tu-giao-dich-mobile.png) | Hai điểm vào có tên đúng theo chiều khớp. Thẻ nguồn ghi khoản, ngày, tài khoản và số tiền. Ca có ứng viên khác nhau để trống lựa chọn và ghi rõ lệch số tiền, lệch ngày bằng chữ. |

Bộ ảnh chưa bao phủ sửa một lần hoặc cả chuỗi, xác nhận lương, quỹ có tiền và xác nhận nạp/rút, thanh toán thẻ một phần, mô phỏng bằng thẻ hoặc ngoài tầm nhìn, mẫu xung đột khi áp dụng, khớp thành công và bỏ khớp. Kiểm các ca này theo [mục bàn giao](wave2-spec.md#kiểm-tra-bàn-giao) trước nghiệm thu toàn bộ Đợt 2.
