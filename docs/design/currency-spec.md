# Sổ Tiền · Đơn vị tiền JPY và VND

Theo [D18](../decisions.md), Sổ Tiền dùng một đơn vị cho toàn bộ sổ, mặc định **Yên Nhật (JPY)**. **Đồng Việt Nam (VND)** là lựa chọn thứ hai. Cả hai dùng số nguyên theo D3. Ngày nghiệp vụ vẫn theo giờ Tokyo. Nội dung hiển thị ở [copy tiếng Việt về đơn vị tiền](copy-vi-currency.md). Giữ [lưới, vùng chạm và focus](typography-layout.md), [token](tokens.css) và [mẫu ô nhập, bảng số liệu, hộp thoại](design-spec.md).

## 1. Chọn đơn vị trong Chào mừng

Đặt **Đơn vị tiền** ở bước **Kỳ lương**, trước bước nhập số dư đầu. Giữ ba bước hiện có. Nhóm chọn duy nhất có hai lựa chọn với ví dụ trình bày ngay dưới tên. Chọn JPY sẵn. Đơn vị được lưu khi **Hoàn tất thiết lập**. Mọi nhãn, đơn vị và ví dụ ở các bước kế tiếp đổi theo lựa chọn đang soạn. Nếu người dùng quay lại sau khi đã nhập số dư hoặc hạn mức vào bản nháp, báo trước các con số đã nhập sẽ giữ nguyên, cho **Quay lại** hoặc **Đổi đơn vị cho bản nháp**. Luồng quy đổi dữ liệu đã lưu nằm trong Cài đặt.

```text
1440 px
+----------------------------------------------------------------------------+
| Sổ Tiền                                                                    |
|         +-------------------------------------------------------+          |
|         | Bước 1/3 · Kỳ lương                                   |          |
|         | Đơn vị tiền                                            |          |
|         | (o) Yên Nhật (JPY) · ¥500   ( ) Đồng Việt Nam (VND)    |          |
|         |                                  50.000 ₫             |          |
|         | Sổ Tiền dùng một đơn vị cho toàn bộ sổ.               |          |
|         | [Ngày nhận lương] [Kỳ ngân sách v]                     |          |
|         | Kỳ xem trước · 25/11–24/12                             |          |
|         | [Quay lại]                                  [Tiếp tục] |          |
|         +-------------------------------------------------------+          |
+----------------------------------------------------------------------------+

390 px
+------------------------------------+
| Sổ Tiền                            |
| Bước 1/3 · Kỳ lương                |
| Đơn vị tiền                        |
| (o) Yên Nhật (JPY)        ¥500     |
| ( ) Đồng Việt Nam (VND)  50.000 ₫ |
| Một đơn vị cho toàn bộ sổ.         |
| [Ngày nhận lương] [Kỳ ngân sách]    |
| Kỳ xem trước · 25/11–24/12         |
| [Quay lại] [Tiếp tục]               |
+------------------------------------+
```

## 2. Đổi đơn vị trong Cài đặt

Mở **Cài đặt → Giao diện và vùng → Đơn vị tiền**. Hàng hiện đơn vị đang dùng cạnh nút **Đổi đơn vị**. Đặt cạnh thông tin **Tiếng Việt** và **Giờ Tokyo**, với gợi ý đổi đơn vị không đổi múi giờ. Khi chưa có bản ghi tiền nào, người dùng chọn đơn vị đích và bấm **Lưu đơn vị**. Khi có bất kỳ số tiền thực đã lưu, kể cả số dư đầu, hạn mức, dự phòng, quỹ hoặc kịch bản tiết kiệm, dùng luồng có xem trước. Việc có dữ liệu và danh sách nhóm ảnh hưởng theo kết quả máy chủ, tránh suy từ trang đang xem.

```text
1440 px                                   390 px
+-------------+-------------------------+ +------------------------------------+
| Điều hướng  | Cài đặt                  | | Cài đặt                            |
|             | Giao diện và vùng        | | Giao diện và vùng                  |
|             | Tiếng Việt · Giờ Tokyo   | | Tiếng Việt · Giờ Tokyo            |
|             | Đơn vị tiền              | | Đơn vị tiền                        |
|             | Yên Nhật (JPY)           | | Yên Nhật (JPY)                     |
|             |          [Đổi đơn vị]   | | [Đổi đơn vị]                       |
|             | Dữ liệu                  | | Dữ liệu                            |
|             | [Sao lưu và khôi phục]   | | [Sao lưu và khôi phục]             |
+-------------+-------------------------+ +------------------------------------+
```

### Bước 1 · Chọn cách đổi

Hiện đơn vị hiện tại và đơn vị đích trong tiêu đề. Nếu có dữ liệu, để trống lựa chọn cách đổi và yêu cầu người dùng chọn một cách trước khi **Xem trước thay đổi**.

| Cách đổi | Cách trình bày |
| --- | --- |
| **Chỉ đổi ký hiệu** | Dành cho trường hợp đã nhập đúng con số nhưng chọn sai đơn vị. Giữ nguyên các con số, đổi ký hiệu và cách trình bày. Ví dụ **¥36.000 → 36.000 ₫**. Ẩn trường tỷ giá. |
| **Quy đổi theo tỷ giá** | Thay đổi các số tiền theo tỷ giá tự nhập. Trường chính nêu rõ chiều **1 {đơn vị hiện tại} bằng {giá trị} {đơn vị mới}**. Ví dụ hư cấu **1 JPY bằng 180 VND**, nên **¥36.000 → 6.480.000 ₫**. Không điền sẵn tỷ giá. |

Tỷ giá hướng từ đơn vị đang dùng sang đơn vị mới. Có thể nhập tỷ giá thập phân dương dùng dấu phẩy, ví dụ **0,005** trong chiều VND → JPY. Đề xuất cho nhập hai lượng nguyên dương bằng tùy chọn **Nhập tỷ giá theo hai số tiền**. Ví dụ **180 VND = 1 JPY** thể hiện đúng phân số 1/180 khi dạng thập phân phải làm tròn. Giao diện chuẩn hóa tỷ giá nhập thành phân số theo D18, không lấy tỷ giá thị trường và không làm tròn tỷ giá để tính. Khi đổi cách nhập, giữ giá trị chính xác nếu biểu diễn được, nếu không thì giữ cặp số nguyên và ghi rõ lý do.

```text
1440 px · hộp thoại giữa trang            390 px · biểu mẫu toàn màn hình
+--------------------------------------+  +------------------------------------+
| Đổi đơn vị tiền · JPY đến VND        |  | [Quay lại] Đổi đơn vị tiền        |
| ( ) Chỉ đổi ký hiệu                  |  | JPY đến VND                        |
|     ¥36.000 → 36.000 ₫              |  | ( ) Chỉ đổi ký hiệu                |
| (o) Quy đổi theo tỷ giá              |  |     ¥36.000 → 36.000 ₫            |
|     1 JPY bằng [180] VND             |  | (o) Quy đổi theo tỷ giá            |
|     [Nhập theo hai số tiền]          |  |     1 JPY bằng [180] VND           |
| [Hủy] [Xem trước thay đổi]            |  | [Xem trước thay đổi]               |
+--------------------------------------+  +------------------------------------+
```

### Bước 2 · Xem trước và tải bản sao lưu

Bản xem trước ghi cách đổi, chiều tỷ giá đang dùng (nếu quy đổi), số bản ghi bị ảnh hưởng, ví dụ trước/sau và số kỳ đã chốt cần xem lại theo kết quả trả về. Hai cách có lời giải thích về phạm vi riêng. **Chỉ đổi ký hiệu** ghi số bản ghi chứa tiền sẽ hiển thị theo đơn vị mới, không ghi thành số bản ghi đã quy đổi. **Quy đổi** ghi số bản ghi tiền trong phạm vi quy đổi và phân nhóm theo kết quả thực, chẳng hạn giao dịch, số dư tài khoản và phân bổ ngân sách. Dùng số bản ghi từ máy chủ, ghi đơn vị đếm ở mỗi nhóm và tránh cộng bản ghi mẫu, số tổng hoặc cùng dòng vào hai lần.

Mỗi ví dụ có tên khoản, số **Trước** và **Sau**. Dùng dấu âm thật khi có số dư âm. Ví dụ quy đổi 1 JPY = 180 VND cho **−¥4.000 → −720.000 ₫**. Tính lại bản xem trước khi sửa phương thức/tỷ giá. Nếu với cùng tỷ giá, một khoản dương thành 0 do làm tròn, nêu số bản ghi và ví dụ khi máy chủ báo. Trường hợp giá trị vượt D3 hoặc quy đổi làm vi phạm quy tắc số tiền của bản ghi, hiện bản ghi bị ảnh hưởng nếu biết và cho quay lại chỉnh tỷ giá. Chỉ cho qua bước cuối với bản xem trước hợp lệ.

Theo D18, quy đổi làm tròn tới đơn vị nguyên gần nhất, phần đúng giữa hai số chọn số chẵn gần nhất. Ví dụ **150 ₫** và **250 ₫** cùng thành **¥2** ở tỷ giá giả định **100 VND = 1 JPY**. Dòng tách và phân bổ giữ khớp tổng sau quy đổi bằng cách dồn chênh lệch làm tròn vào dòng cuối. Có thể mở **Xem cách làm tròn** ngay dưới bảng. Ví dụ kỹ thuật minh họa hai dòng **150 ₫ + 150 ₫** có tổng **300 ₫ → ¥3**, hiển thị **¥2 + ¥1** sau khi cân dòng cuối.

Trên màn xem trước, đặt **Tải bản sao lưu** ngay dưới số liệu. Nút tải sao lưu từ dữ liệu hiện tại, giữ người dùng ở bước xem trước. Gợi ý tải trước khi đổi, người dùng vẫn có thể **Tiếp tục** khi chưa tải. Nếu tải lỗi, hiện lỗi riêng và nút thử lại, giữ bản xem trước.

```text
1440 px · hộp thoại có vùng cuộn          390 px · xem trước toàn màn hình
+--------------------------------------+  +------------------------------------+
| Xem trước thay đổi · JPY đến VND     |  | [Quay lại] Xem trước thay đổi     |
| Quy đổi · 1 JPY = 180 VND            |  | JPY đến VND · 1 JPY = 180 VND     |
| 12 bản ghi trong phạm vi quy đổi     |  | 12 bản ghi trong phạm vi quy đổi |
| Giao dịch 6 · Tài khoản 4 · ...      |  | [Xem số bản ghi theo nhóm v]       |
| Ví dụ       Trước          Sau       |  | Ăn ngoài                          |
| Ăn ngoài    ¥36.000     6.480.000 ₫  |  | Trước ¥36.000 · Sau 6.480.000 ₫   |
| 1 kỳ đã chốt cần xem lại             |  | 1 kỳ đã chốt cần xem lại          |
| [Xem cách làm tròn]                   |  | [Tải bản sao lưu]                 |
| [Tải bản sao lưu]                     |  | [Quay lại] [Tiếp tục]              |
| [Quay lại] [Tiếp tục]                  |  +------------------------------------+
+--------------------------------------+
```

### Bước 3 · Xác nhận và trở về

Hộp thoại cuối ghi **Đổi từ {đơn vị cũ} sang {đơn vị mới}?**, cách đổi đã chọn, số bản ghi, bất kỳ kỳ đã chốt bị ảnh hưởng và tỷ giá nếu quy đổi. Nút phá hủy `--destructive` có nhãn rõ **Xác nhận chỉ đổi ký hiệu** hoặc **Xác nhận quy đổi**. Focus khởi đầu vào **Quay lại**. Tránh phải gõ một chuỗi xác nhận, vì màn xem trước và lần xác nhận riêng đã nêu rõ tác động.

```text
1440 px · hộp thoại xác nhận              390 px · bảng trượt dưới
+--------------------------------------+  +------------------------------------+
| Đổi từ JPY sang VND?                 |  | Đổi từ JPY sang VND?              |
| Quy đổi 12 bản ghi theo tỷ giá       |  | Quy đổi 12 bản ghi                |
| 1 JPY = 180 VND.                     |  | 1 JPY = 180 VND                   |
| 1 kỳ đã chốt sẽ cần xem lại.         |  | 1 kỳ đã chốt sẽ cần xem lại.      |
| [Quay lại] [Xác nhận quy đổi]         |  | [Quay lại] [Xác nhận quy đổi]     |
+--------------------------------------+  +------------------------------------+
```

- Khi gửi, hiển thị **Đang đổi đơn vị…**, vô hiệu gửi lặp và giữ khóa thao tác khi máy chủ chưa xác nhận kết quả. Sổ Tiền chỉ chuyển bề mặt sang đơn vị mới sau khi thao tác đã thành công, tránh một màn hiển thị lẫn đơn vị cũ và mới khi làm mới dữ liệu.
- Khi thành công, hiện **Đã đổi đơn vị tiền sang {đơn vị}**. Cài đặt có **Lịch sử đổi đơn vị** với ngày giờ Tokyo, cách đổi, chiều và giá trị tỷ giá nếu có. **Xem kỳ cần xem lại** mở Ngân sách nơi đã có cờ của các kỳ ảnh hưởng. Nếu có nhiều kỳ, mở danh sách mốc được trả về. Cả hai cách đổi đều ghi lịch sử và cờ theo D18.
- Khi máy chủ báo dữ liệu đã thay đổi sau khi xem trước, quay về bước xem trước, giữ đích/cách đổi/tỷ giá và hiển thị số liệu mới để xác nhận lại. Lỗi đã xác nhận không ghi dùng thông báo rõ và cho thử lại hoặc sửa đầu vào. Khi chưa biết đã ghi chưa, giữ trạng thái gốc rồi kiểm tra kết quả của thao tác thay vì hiển thị thành công sớm.

## 3. Hiển thị tiền trong giao diện

| Khu vực | JPY | VND |
| --- | --- | --- |
| Số tiền, KPI, bảng, tooltip, chú giải có số và bảng thay thế đồ thị | **¥36.000**, số âm **−¥4.000** | **36.000 ₫**, số âm **−4.000 ₫** |
| Trục desktop | **¥36.000**, **¥1.200.000** | **36.000 ₫**, **1.200.000 ₫** |
| Trục mobile khi thiếu chỗ | **¥36 nghìn**, **¥1,2 triệu** | **36 nghìn ₫**, **1,2 triệu ₫** |
| Nhãn nhập | **Số tiền (JPY)**, **Số dư đầu (JPY)** | **Số tiền (VND)**, **Số dư đầu (VND)** |
| Gợi ý nhập nhanh | Placeholder **500**. Gợi ý **Ví dụ ¥500**. | Placeholder **50.000**. Gợi ý **Ví dụ 50.000 ₫**. |
| Các ví dụ khác | Số dư đầu **¥85.000**, hạn mức **¥30.000**, dự phòng **¥5.000**. | Số dư đầu **8.500.000 ₫**, hạn mức **3.000.000 ₫**, dự phòng **500.000 ₫**. |

Phân nhóm nghìn bằng dấu chấm, dùng dấu âm U+2212 trước tiền và khoảng trắng không ngắt U+00A0 trước ký hiệu ₫. Dấu dương minh thị dùng **+36.000 ₫** hoặc **+¥36.000** khi cần chỉ dòng vào. Căn phải cột tiền, dùng `tabular-nums`, giữ dấu và đơn vị trên một dòng. Bảng hẹp chuyển hàng thành nhóm hoặc giãn thẻ; giữ số tiền đầy đủ ở KPI, báo lỗi, tooltip, bảng xem trước và bảng thay thế đồ thị. Trục có thể rút gọn đến một chữ số sau dấu phẩy, nhưng giữ số chính xác trong dữ liệu, tooltip, bảng và nội dung công nghệ hỗ trợ. Nếu nhãn gần nhau bị trùng sau khi rút gọn, giảm số vạch chia hoặc hiện nhãn đầy đủ.

Ô nhập hiển thị mã tiền trong label và đặt ký hiệu đúng cạnh theo đơn vị. Chấp nhận các dạng nhập D18, kể cả **36.000**, **36000**, **36.000 ₫**, **36.000đ** ở VND và chữ số toàn chiều rộng. Cần phân biệt dấu nhóm nghìn của số tiền với phần thập phân của tỷ giá. Ô tiền dùng số nguyên, định dạng lại khi rời ô. Nếu dán ký hiệu khác đơn vị đang dùng, báo rõ đơn vị sổ và mời nhập lại. Trạng thái thiếu số dùng **—** kèm lý do khi cần, còn số bằng không dùng **¥0** hoặc **0 ₫**.

## 4. Hồ sơ thuế trong Máy tính lãi tiết kiệm

Mở **Quỹ mục tiêu → Tính lãi tiết kiệm → Máy tính → Hồ sơ thuế**. Mô phỏng mới mặc định theo đơn vị của sổ, gắn nhãn **Gợi ý theo đơn vị tiền**. Hồ sơ có thể đổi trước khi tính. Việc đổi tiền không thay hồ sơ đã chọn rõ cho kịch bản đã lưu; khi tính lại, hiện hồ sơ hiện tại và cho tự chọn dùng gợi ý mới. Tỷ giá đổi tiền và hồ sơ thuế là hai đầu vào riêng. Múi giờ Tokyo và đơn vị tiền không xác định nơi chịu thuế.

| Đơn vị | Hồ sơ gợi ý | Giải thích trong Máy tính |
| --- | --- | --- |
| **JPY** | **Nhật Bản · 20,315%** | Máy tính dùng 15,315% thuế quốc gia và 5% thuế địa phương cho hồ sơ lãi tiền gửi tại Nhật. Bạn có thể đổi hồ sơ nếu khoản gửi dùng quy định khác. [Cơ quan Thuế Nhật Bản](https://www.nta.go.jp/publication/pamph/koho/kurashi/html/04_5.htm). |
| **VND** | **Không chịu thuế** | Đây là gợi ý cho lãi tiền gửi cá nhân tại tổ chức tín dụng theo quy định Việt Nam. Chọn hồ sơ khác nếu khoản gửi chịu quy định khác. [Điều 4, khoản 6 trong văn bản hợp nhất Luật Thuế thu nhập cá nhân](https://xaydungchinhsach.chinhphu.vn/thu-nhap-tu-chuyen-nhuong-vang-mieng-phai-nop-thue-thu-nhap-ca-nhan-119260629112710724.htm). |

## Kiểm tra bàn giao

- Chọn VND trước khi nhập số dư đầu, hoàn tất thiết lập và kiểm cùng đơn vị ở Tổng quan, Giao dịch, Ngân sách, Dòng tiền và Máy tính lãi. Đổi tiền giữ múi giờ Tokyo. Khi quay lại bước thiết lập, giá trị nháp còn nguyên.
- Đổi ký hiệu cho ca **¥36.000 → 36.000 ₫**. Quy đổi ở 1 JPY = 180 VND cho **¥36.000 → 6.480.000 ₫** và **−¥4.000 → −720.000 ₫**. Kiểm chiều ngược, tỷ giá thập phân, phân số, cách làm tròn đúng giữa và cộng khớp tổng dòng tách/phân bổ.
- Kiểm bản xem trước gồm cùng phương thức, tỷ giá và số đếm ở màn xác nhận. Tải bản sao trước khi đổi, có trường hợp tải lỗi và vẫn quay lại được. Thử gửi lại khi chưa rõ kết quả, kiểm mỗi lần đổi được ghi đúng một lần và kỳ đã chốt nhận cờ cần xem lại.
- Tại 390 px, đọc đủ ký hiệu tiền ở bảng, biểu đồ và nút xác nhận. Nhãn trục như **36 nghìn ₫** và **1,2 triệu ₫** có bảng số liệu với số tiền đầy đủ. Kiểm focus và nút quay lại trong mỗi bước.
