# Rà soát ảnh đổi đơn vị tiền JPY/VND

Đã xem đủ 12 ảnh `currency-*` trên `f3f25e5`, gồm sáu cặp desktop rộng 1440 px và mobile 390 × 844 px. Bộ ảnh ghi lại Chào mừng với VND đang chọn, luồng quy đổi JPY → VND theo tỷ giá giả định 180 và hai màn sau quy đổi. Đối chiếu [đặc tả đơn vị tiền](currency-spec.md) và [nội dung tiếng Việt](copy-vi-currency.md).

**Kết quả** — CUR-1 chặn nghiệm thu bước xác nhận vì bản ghi có thể đổi sau khi người dùng xem trước. CUR-2 đến CUR-6 cần sửa theo mức độ bên dưới.

## Phát hiện

### CUR-1 · high · Xác nhận có thể ghi theo dữ liệu khác bản xem trước

- **Bằng chứng** — Hai bước đều hiện **215 bản ghi** và tỷ giá **1 JPY bằng 180 VND**. Ảnh chỉ minh họa ca dữ liệu đứng yên. Mã kiểm lại tổng số bản ghi bằng yêu cầu riêng, bỏ qua lỗi của lần kiểm này và gửi yêu cầu ghi mà thiếu phiên bản bản xem trước. Sửa một số tiền có thể giữ nguyên tổng số bản ghi. Các ví dụ cũng lấy từ dữ liệu lúc mở trang rồi tính ở trình duyệt. [Xem trước desktop](../screenshots/currency-xem-truoc-desktop.png), [xác nhận desktop](../screenshots/currency-xac-nhan-desktop.png), [luồng xác nhận](../../src/components/settings/currency-section.tsx#L141-L180), [thao tác máy chủ](../../src/server/actions/settings.ts#L169-L200).
- **Đề xuất** — Máy chủ trả phiên bản cùng ví dụ, số đếm, chiều và tỷ giá của bản xem trước. Khi xác nhận, so phiên bản trong cùng giao dịch ghi. Nếu lệch, trả bản xem trước mới, giữ lựa chọn và yêu cầu xác nhận lại. Khóa nút trong lúc kiểm, giữ khóa gửi lặp khi chưa rõ kết quả. Thử hai tab với ca sửa số tiền giữ nguyên số đếm và ca thêm bản ghi giữa xem trước và ghi.

### CUR-2 · medium · Thiếu số kỳ đã chốt, lịch sử và lối đi xem lại

- **Bằng chứng** — Màn xem trước và xác nhận có số bản ghi, chưa dành chỗ cho số kỳ đã chốt. Mã trả danh sách kỳ rỗng ở chế độ xem trước, chỉ gắn cờ khi thực ghi theo tỷ giá và chỉ hiện thông báo thành công. Vì ảnh không chụp ca có kỳ đã chốt, khoảng trống này được xác nhận qua mã. [Xem trước mobile](../screenshots/currency-xem-truoc-mobile.png), [xác nhận mobile](../screenshots/currency-xac-nhan-mobile.png), [dữ liệu xem trước và cờ](../../src/server/repo/currency.ts#L563-L626), [hộp thoại](../../src/components/settings/currency-section.tsx).
- **Đề xuất** — Trả số kỳ cần xem lại từ lần xem trước cho cả hai cách đổi và hiện cùng số ở xác nhận. Sau khi đổi, mở được đúng kỳ hoặc danh sách kỳ từ **Xem kỳ cần xem lại**. Hiện **Lịch sử đổi đơn vị** trong Cài đặt với thời điểm Tokyo, hai đơn vị, cách đổi và tỷ giá nếu có. Chụp lại ca có kỳ chốt và trạng thái thành công của cả hai cách đổi.

### CUR-3 · medium · Số đếm chỉ đổi ký hiệu và luồng sổ trống sai phạm vi

- **Bằng chứng từ mã** — Ảnh chỉ có ca quy đổi. Với **Chỉ đổi ký hiệu**, màn xem trước dùng cùng `affectedTotal` để nói có bao nhiêu bản ghi chứa tiền đổi cách hiển thị, trong khi máy chủ đếm một hàng Cài đặt. Hộp thoại cũng luôn mở bước chọn cách đổi. [Chọn cách đổi](../screenshots/currency-doi-don-vi-desktop.png), [màn xem trước](../../src/components/settings/currency-section.tsx#L352-L371), [đếm bản ghi](../../src/server/repo/currency.ts#L527-L585).
- **Đề xuất** — Trả riêng số bản ghi chứa tiền chịu tác động hiển thị và trạng thái sổ chưa có bản ghi tiền. Với sổ trống, chọn đích rồi **Lưu đơn vị**. Với sổ có dữ liệu, dùng số bản ghi chứa tiền cho cả xem trước và xác nhận chỉ đổi ký hiệu. Kiểm ca duy nhất có số dư đầu hoặc kịch bản tiết kiệm, và ca đổi ký hiệu giữ nguyên ¥36.000 thành 36.000 ₫.

### CUR-4 · medium · Dòng tóm tắt thấp nhất dùng nhầm ¥ trong sổ VND

- **Bằng chứng** — Tổng quan desktop hiện **Thấp nhất 22/12 · ¥116.012.880**, trong khi ngay trong biểu đồ nhãn **Thấp nhất** ghi **116.012.880 ₫**. Mã tóm tắt dùng `formatYen`. Ảnh mobile dừng trên phần biểu đồ. [Tổng quan desktop](../screenshots/currency-tong-quan-desktop.png), [mobile](../screenshots/currency-tong-quan-mobile.png), [tóm tắt biểu đồ](../../src/components/cashflow/balance-chart-card.tsx#L43-L57).
- **Đề xuất** — Dùng cùng bộ định dạng theo đơn vị sổ cho tóm tắt, trục, chú giải có số, tooltip và bảng. Kiểm một giá trị thấp nhất ở JPY và VND, gồm số âm, trên cả hai kích thước.

### CUR-5 · medium · KPI VND tràn khỏi thẻ mobile

- **Bằng chứng** — Ở 390 px, cụm **117.488.880 ₫** của **Số dư hiện tại** vượt viền phải của thẻ vào khe giữa hai KPI phụ. [Tổng quan mobile](../screenshots/currency-tong-quan-mobile.png).
- **Đề xuất** — Cho hai KPI phụ xếp nguyên hàng khi số đầy đủ vượt bề rộng khả dụng. Giữ dấu, số và ₫ cùng dòng. Kiểm 390 px, 320 px, phóng chữ và giá trị âm gần giới hạn D3.

### CUR-6 · medium · Xem trước mobile khó thấy hành động và nút tải mở trang khác

- **Bằng chứng** — Khi mở nhóm số bản ghi, ảnh mobile chỉ còn mép đầu nút **Tiếp tục** ở đáy, **Quay lại** ở dưới khung. Hai bước chọn và xem trước dùng bảng trượt dưới cùng vùng cuộn. Mã của **Tải bản sao lưu** mở trang sao lưu ở tab mới. [Xem trước desktop](../screenshots/currency-xem-truoc-desktop.png), [mobile](../screenshots/currency-xem-truoc-mobile.png), [nút sao lưu](../../src/components/settings/currency-section.tsx#L437-L464).
- **Đề xuất** — Dùng khung toàn màn hình cho hai bước trên mobile theo đặc tả. Giữ **Quay lại** dễ tìm và **Tiếp tục** trong thanh cuối có đệm vùng an toàn, cho số liệu cuộn riêng. Trên mobile, trình bày ví dụ thành từng khoản có nhãn **Trước** và **Sau** khi bảng chật. Cho tải bản sao trực tiếp từ bước xem trước và hiện trạng thái đang tải, lỗi và thử lại tại đó. Kiểm khi mở cả nhóm số đếm và phần làm tròn.

## Đạt

- **Chào mừng** — Nhóm **Đơn vị tiền** nằm ở bước **Kỳ lương**. Hai lựa chọn có tên đầy đủ, ví dụ **¥500** và **50.000 ₫**, VND đang chọn và nhóm xếp dọc vừa khung mobile. [Desktop](../screenshots/currency-chao-mung-desktop.png), [mobile](../screenshots/currency-chao-mung-mobile.png).
- **Chọn cách đổi** — Hai lựa chọn có mô tả riêng. Ví dụ giữ nguyên **36.000**, chiều nhập **1 JPY bằng bao nhiêu VND** rõ và có lối nhập theo hai số tiền. [Desktop](../screenshots/currency-doi-don-vi-desktop.png), [mobile](../screenshots/currency-doi-don-vi-mobile.png).
- **Xem trước và xác nhận** — Bốn ví dụ dương có tên và hai cột tiền, gồm **¥85.000 → 15.300.000 ₫**. Tỷ giá và số đếm **215** nhất quán qua hai bước. **Xác nhận quy đổi** có màu cảnh báo và nhãn rõ. [Xem trước desktop](../screenshots/currency-xem-truoc-desktop.png), [mobile](../screenshots/currency-xem-truoc-mobile.png), [Xác nhận desktop](../screenshots/currency-xac-nhan-desktop.png), [mobile](../screenshots/currency-xac-nhan-mobile.png).
- **Bề mặt VND** — KPI chính hiện **110.612.880 ₫**. Ngân sách hiện cả **0 ₫** và **−990.000 ₫**, có vạch vượt và giữ số đầy đủ ở cột tiền desktop. Trục Tổng quan desktop dùng tiền VND đầy đủ. [Tổng quan desktop](../screenshots/currency-tong-quan-desktop.png), [mobile](../screenshots/currency-tong-quan-mobile.png), [Ngân sách desktop](../screenshots/currency-ngan-sach-desktop.png), [mobile](../screenshots/currency-ngan-sach-mobile.png).

## Chưa có bằng chứng từ ảnh

Chưa có ảnh Cài đặt ở trạng thái chưa mở hộp thoại, mở Chào mừng với mặc định JPY, đổi đơn vị cho bản nháp, tỷ giá trống hoặc sai, chiều VND → JPY, làm tròn về 0 hay vượt giới hạn, lỗi tải sao lưu, và trạng thái sau đổi trong Cài đặt. Hành vi focus, thao tác nhập/dán, nhãn trục VND mobile, tooltip và hồ sơ thuế VND cần kiểm với trạng thái tương ứng.
