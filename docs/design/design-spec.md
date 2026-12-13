# Sổ Tiền · Đặc tả giao diện

Sổ Tiền mở bằng câu trả lời dùng được ngay: còn tiêu được bao nhiêu trước ngày lương. Mặt nền màu giấy ngà, số màu mực, nút chính xanh ngọc đậm. Đường dự báo màu tím và nét đứt. Bảng số liệu dùng đường phân cách nhẹ, thẻ không đổ bóng ngoài lớp nổi. Chỉ dùng màu cảnh báo khi có trạng thái tương ứng. Nhịp bố cục tham khảo từ [Finaity trên Dribbble](https://dribbble.com/shots/27854100-Finaity-personal-finance-dashboard) và mô tả bố cục của bản [Figma](https://www.figma.com/community/file/1699564495019965862), vốn không truy cập được khi soạn tài liệu.

Quy tắc nghiệp vụ theo [quyết định D3–D8, D11–D12](../decisions.md). Dùng [nội dung tiếng Việt](copy-vi.md), [màu](tokens.css), [chữ và lưới](typography-layout.md), [đặc tả biểu đồ](charts.md) và [icon](assets.md). Tất cả số liệu trong bản vẽ là ví dụ hư cấu. Bản vẽ thể hiện thứ tự và vùng cuộn, kích thước thật theo lưới.

## Điều hướng và bộ lọc

| Mục | Desktop | Mobile | Nội dung Đợt 1 |
| --- | --- | --- | --- |
| Tổng quan | Mục chính 1 | Thanh dưới 1 | Tình hình chi tiêu và dòng tiền |
| Giao dịch | Mục chính 2 | Thanh dưới 2 | Xem, lọc, thêm, sửa, xóa |
| Ngân sách | Mục chính 3 | Thanh dưới 3 | Phân bổ, điều chỉnh và chốt kỳ |
| Dòng tiền | Mục chính 4 | Thanh dưới 4 | Dòng thực tế, dự báo và kế hoạch nhập tay |
| Quỹ mục tiêu | Mục chính 5 | Trong Thêm | Sắp có · Đợt 2 |
| Báo cáo | Mục chính 6 | Trong Thêm | Sắp có · Đợt 3 |
| Tài khoản | Nhóm quản lý dưới đường phân cách | Trong Thêm | Vào nhanh từ giao dịch và số dư |
| Cài đặt | Nhóm quản lý, cuối sidebar | Trong Thêm | Lịch kỳ, dự phòng, danh mục và phiên đăng nhập |

Tách Tài khoản và Cài đặt khỏi các tác vụ phân tích hằng ngày. Trên desktop, nút **Thêm giao dịch** ở góc phải header. Trên mobile, thanh dưới có bốn mục thường dùng và **Thêm** (mở danh sách chức năng). Nút có chữ **Thêm giao dịch** neo bên phải ngay phía trên thanh dưới. Chừa đủ khoảng cuối trang và vùng an toàn để nút không che hàng cuối. Ẩn thanh dưới và nút thêm khi đang đi qua đăng nhập, thiết lập hoặc biểu mẫu toàn màn hình. Mục hiện tại có chữ, dấu nhấn và `aria-current="page"`. Nút **Thêm** hiện trạng thái đang ở nhóm phụ nếu một mục trong nhóm đang mở.

Trên mỗi trang có dữ liệu theo thời gian, đặt bộ lọc ở hàng ngay dưới tên trang, trên mọi nội dung và bộ lọc bổ sung. Desktop dùng một hàng, mobile dùng hai hàng với nhóm trước/sau bao quanh khoảng ngày. Đăng nhập, thiết lập, danh sách Tài khoản và Cài đặt là các màn hình theo trạng thái hiện tại. Lịch sử của một tài khoản dùng bộ lọc ở Giao dịch.

| Thành phần | Hành vi |
| --- | --- |
| Đơn vị thời gian | **Kỳ lương / Tháng / Quý / Năm**, thêm **Tuần** ở Báo cáo khi mở Đợt 3. Khi URL chưa có đơn vị, mặc định **Kỳ lương** nếu chế độ ngân sách là kỳ lương, hoặc **Tháng** nếu là tháng dương lịch (D4a). Trước/sau dịch đúng một đơn vị, tuần bắt đầu thứ Hai. Tháng, quý và năm theo lịch dương. |
| Khoảng hiển thị | Luôn có cả hai đầu, ví dụ **25/11–24/12** tương ứng `[2026-11-25, 2026-12-25)`. Khi qua năm, ghi năm ở cả hai đầu. Với kỳ đã lưu dùng mốc đã lưu, kể cả kỳ chuyển tiếp. Liên kết **Về kỳ hiện tại** đưa ngày neo về hôm nay theo Tokyo, giữ đơn vị đang chọn. |
| Các số theo thời điểm | **Số dư hiện tại** và **Còn tiêu được đến kỳ lương** có nhãn mốc hôm nay hoặc ngày lương kế. Khi xem kỳ khác, thẻ vẫn ghi mốc thực của các chỉ số hiện tại. Phần lịch sử dùng khoảng đã chọn. Biểu đồ dự báo trên Dòng tiền có phạm vi riêng ghi rõ từ hôm nay đến ngày lương kế và phần mở rộng nếu có. |
| Kỳ ngân sách | Trên Tổng quan, khối ngân sách và dòng **Bù kỳ sau** luôn dùng kỳ ngân sách đã lưu chứa ngày neo, bất kể đơn vị đang chọn (D4a). Ghi khoảng ngày của kỳ ngay trên khối. Nếu ngày neo chưa thuộc kỳ đã lưu, hiện trạng thái **Chưa có ngân sách** và nút **Thiết lập ngân sách**. Trên trang Ngân sách, nếu phạm vi tương ứng đúng một kỳ đã lưu, mở bảng kỳ đó. Nếu phạm vi rộng hoặc lệch mốc, hiện danh sách các kỳ ngân sách giao với khoảng đã chọn, có ngày và trạng thái. Chọn một kỳ để thao tác, với báo cáo tổng hợp vẫn giữ phạm vi ban đầu. |
| URL và quay lại | URL giữ đơn vị, ngày neo, khoảng ngày tùy chọn, tài khoản, danh mục, loại và kỳ ngân sách chi tiết nếu có. Ví dụ `?mode=payday&anchor=2026-12-13`. Drill-down thêm một mục vào lịch sử trình duyệt và lưu URL trang nguồn nội bộ. Nút **Về Tổng quan** hoặc nút Quay lại của trình duyệt khôi phục URL, vị trí cuộn và focus vào số liệu đã mở. Tiến/lùi trong bộ lọc cập nhật URL. URL chia sẻ mở đúng bộ lọc khi đã đăng nhập. |
| Drill-down theo nguồn | **Đã chi trong kỳ**, **Đã chi** của danh mục và thanh so sánh mở Giao dịch với đúng khoảng, danh mục nếu có, gồm chi và hoàn tiền. Khi lọc danh mục, chỉ cộng số tiền dòng tách khớp. **Số dư hiện tại** trước hết mở chi tiết số dư theo tài khoản, có số dư đầu và giao dịch tới hôm nay. **Còn tiêu được** mở bảng cấu thành và từ đó đi đến giao dịch, kế hoạch hoặc cài đặt theo từng dòng. **Bù kỳ sau** mở lịch sử phân bổ gắn với khoản ứng và có đường dẫn tới kỳ nguồn. |

## 1. Đăng nhập

```text
1440 px
+----------------------------------------------------------------------------+
| Sổ Tiền                                                                    |
|                  +----------------------------------+                      |
|                  | Đăng nhập                        |                      |
|                  | Dành cho chủ sở hữu Sổ Tiền.     |                      |
|                  | [ Tiếp tục với Google ]          |                      |
|                  | {Lỗi hoặc trạng thái đang mở}    |                      |
|                  +----------------------------------+                      |
+----------------------------------------------------------------------------+

390 px
+------------------------------------+
| Sổ Tiền                            |
|                                    |
| Đăng nhập                          |
| Dành cho chủ sở hữu Sổ Tiền.       |
| [       Tiếp tục với Google      ] |
| {Lỗi hoặc trạng thái đang mở}      |
+------------------------------------+
```

Ưu tiên tên ứng dụng, tiêu đề, nút đăng nhập, rồi phản hồi. Sau OAuth, chủ sở hữu chưa thiết lập vào Chào mừng. Chủ sở hữu đã thiết lập về trang hợp lệ đã yêu cầu hoặc Tổng quan. Khi lỗi, giữ nút thử lại, báo bằng tiếng Việt theo loại lỗi và đưa focus về thông báo. Môi trường phát triển có thể hiện **Đăng nhập thử** khi D8 cho phép.

## 2. Chào mừng và thiết lập ban đầu

```text
1440 px
+----------------------------------------------------------------------------+
| Sổ Tiền                                                                    |
|       +-------------------------------------------------------------+      |
|       | Chào mừng đến Sổ Tiền                 [Bắt đầu thiết lập]   |      |
|       | 1. Kỳ lương      2. Tài khoản        3. Danh mục             |      |
|       | A: Ngày lương [25]  Kỳ ngân sách [Kỳ lương v]               |      |
|       | B: Loại   Tên             Ngày số dư    Số dư đầu           |      |
|       |    [Ví]   [PASMO      ]    [25/11    ]   [¥5.000  ]         |      |
|       |    [+ Thêm tài khoản]                                      |      |
|       | C: Danh mục      Hạn mức       Cách xử lý phần dư           |      |
|       |    [Ăn ngoài]    [¥30.000]     [Giữ sang kỳ kế tiếp v]       |      |
|       |    [+ Thêm danh mục]                                       |      |
|       | [Quay lại]                           [Tiếp tục / Hoàn tất]  |      |
|       +-------------------------------------------------------------+      |
+----------------------------------------------------------------------------+

390 px
+------------------------------------+
| Sổ Tiền                            |
| Chào mừng đến Sổ Tiền              |
| [Bắt đầu thiết lập]                |
| Bước {n}/3 · {Tên bước}            |
| A: [Ngày lương] [Kỳ ngân sách]      |
|    Mốc kỳ xem trước                |
| B: Tài khoản 1                     |
|    [Loại] [Tên]                    |
|    [Ngày số dư] [Số dư đầu]         |
|    [+ Thêm tài khoản]              |
| C: [Tên] [Hạn mức]                 |
|    [Cách xử lý phần dư v]          |
|    [+ Thêm danh mục]               |
| [Quay lại] [Tiếp tục / Hoàn tất]    |
+------------------------------------+
```

A/B/C đại diện cho các bước hiển thị lần lượt sau màn chào mừng. Ưu tiên ngày lương và phạm vi kỳ, sau đó số dư từng tài khoản và danh mục. **Kỳ ngân sách** có lựa chọn tháng dương lịch hoặc kỳ lương. Xem trước mốc dựa trên ngày nhập, kể cả 29–31 ở tháng ngắn. Mỗi loại tài khoản điền sẵn cờ thanh khoản theo D5 và cho sửa. Thẻ nhập dư nợ dưới dạng số không âm rồi chuyển thành số dư âm khi lưu. Cho thêm nhiều tài khoản và xem danh mục mẫu để chọn, đổi tên, đặt hạn mức, loại thu/chi và cách xử lý phần dư cho danh mục chi. Đợt 1 cho chọn **Giữ sang kỳ kế tiếp** hoặc **Trả về Chưa phân bổ**, còn **Chuyển vào quỹ mục tiêu · Sắp có** hiện cùng lời giải thích. Quay lại giữ dữ liệu đang nhập, bước lỗi focus trường đầu tiên. **Hoàn tất thiết lập** lưu một lần và mở Tổng quan. Nếu chưa nhập giao dịch, dùng trạng thái trống với nút thêm.

## 3. Tổng quan

```text
1440 px
+-------------+--------------------------------------------------------------+
| Sổ Tiền     | Tổng quan                               [+ Thêm giao dịch] |
| Điều hướng  | [Kỳ lương v] [<] 25/11–24/12 [>]                            |
|             | [Còn tiêu được đến kỳ lương] [Số dư hiện tại] [Đã chi trong kỳ]|
|             | [Dòng tiền thực tế + dự báo........] [Ngân sách theo danh mục]|
|             | [Xem bảng số liệu]                   [Đã chi / Còn lại]       |
|             | [Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000]                       |
|             | [Sắp đến hạn]                     [Chi theo danh mục]        |
|             | [Ngày | Khoản | Tiền]             [Kỳ này / Kỳ trước]        |
+-------------+--------------------------------------------------------------+

390 px
+------------------------------------+
| Tổng quan                          |
| [Kỳ lương v]                       |
| [<]       25/11–24/12          [>] |
| Còn tiêu được đến kỳ lương         |
| ¥42.000    [Xem cách tính]          |
| [Số dư hiện tại] [Đã chi trong kỳ]  |
| Dòng tiền · Thực tế / Dự báo        |
| [Biểu đồ] [Xem bảng số liệu]        |
| Ngân sách theo danh mục            |
| Bù kỳ sau ¥4.000                    |
| Kỳ sau còn ¥26.000                  |
| Sắp đến hạn                        |
| Chi theo danh mục · So với kỳ trước|
|                   [+ Thêm giao dịch]|
| Tổng quan | Giao dịch | NS | DT | ...|
+------------------------------------+
```

Thanh dưới được viết tắt trong bản vẽ để vừa khung, nhãn thực theo mục điều hướng. Trên desktop các thẻ KPI chiếm 6/3/3 cột, bên dưới là biểu đồ 8 cột và ngân sách 4 cột. Trên mobile, KPI chính chiếm nguyên hàng, hai KPI phụ đứng cạnh nhau nếu đủ chỗ, rồi lần lượt biểu đồ, ngân sách, khoản bù, đến hạn và so sánh. KPI chính có ngày lương kế, phụ có mốc hôm nay hoặc ngày của kỳ đã chọn. Hiện trạng thái số âm ngay dưới số chính.

Danh mục sắp hết/vượt lên đầu, số đã chi bấm mở giao dịch. Dòng **Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000** gắn tên **Ăn ngoài** bên cạnh hoặc trong chi tiết. Có nhiều danh mục thì hiện từng danh mục bị ứng, tránh cộng chung phần còn lại khác phạm vi. Khoản đến hạn xếp theo ngày, quá hạn ở đầu và bấm mở khoản kế hoạch. So sánh chi theo danh mục dùng khoảng liền trước cùng đơn vị và ghi rõ mốc. Với kỳ đang diễn ra, so tới cùng số ngày đã qua, chặn ở cuối kỳ trước. Nếu thiếu kỳ đối chiếu thì giữ số kỳ này và báo thiếu dữ liệu.

## 4. Giao dịch

```text
1440 px
+-------------+--------------------------------------------------------------+
| Điều hướng  | Giao dịch                              [+ Thêm giao dịch]  |
|             | [Kỳ lương v] [<] 25/11–24/12 [>] [Về Tổng quan nếu có]        |
|             | [Từ ngày] [Đến ngày] [Tài khoản v] [Danh mục v] [Loại v]      |
|             | [Áp dụng] [Xóa bộ lọc]                                       |
|             | Ngày  | Nội dung        | Tài khoản | Danh mục | Số tiền     |
|             | 12/12 | Quán cơm A      | Tiền mặt  | Ăn ngoài | −¥1.200 [⋯]|
|             | 11/12 | Nạp PASMO    | Ngân hàng → Ví | Chuyển | ¥3.000 [⋯]|
|             | [Trang trước]                   [Trang sau]                  |
+-------------+--------------------------------------------------------------+

390 px
+------------------------------------+
| Giao dịch                          |
| [Kỳ lương v]                       |
| [<] 25/11–24/12 [>]                |
| [Bộ lọc (2)] [Xóa bộ lọc]           |
| [Từ ngày] [Đến ngày]                |
| [Tài khoản] [Danh mục] [Loại]       |
| [Áp dụng]                          |
| 12/12                              |
| Quán cơm A               −¥1.200   |
| Tiền mặt · Ăn ngoài            [⋯] |
| 11/12                              |
| Nạp PASMO                 ¥3.000   |
| Ngân hàng chính → PASMO        [⋯] |
| [Trang trước] [Trang sau]          |
|                   [+ Thêm giao dịch]|
| Điều hướng dưới                    |
+------------------------------------+
```

Ưu tiên khoảng ngày, bộ lọc, rồi danh sách từ mới đến cũ. Mobile mở bộ lọc trong bảng trượt dưới, các trường trong bản vẽ chỉ xuất hiện khi mở. Sau **Áp dụng**, đóng bảng, hiện số bộ lọc đang bật và nhãn có thể gỡ. Khoảng tùy chọn hiển thị ở vị trí bộ lọc thời gian, hai đầu do người dùng nhập là ngày bao gồm, truy vấn dùng ngày kết thúc cộng một ngày theo Tokyo. Chọn lại đơn vị thời gian để về khoảng chuẩn. Bấm tên giao dịch để mở chi tiết, gồm từng dòng tách và khoản liên kết. Từ menu hàng có **Sửa giao dịch** và **Xóa giao dịch**. Với khoản chuyển, khi lọc tài khoản dùng phía đi hoặc đến, hiện mũi tên và tên hai tài khoản. Phí có hàng chi riêng, bấm qua lại với giao dịch chuyển. Khi ghi từ form, thao tác chuyển và phí cùng thành công hoặc cùng lỗi. Sau lưu giữ bộ lọc. Nếu bản ghi nằm ngoài phạm vi, hiện thông báo có **Xem giao dịch**.

### Thêm và sửa giao dịch

```text
1440 px · ngăn bên phải
+----------------------------------------------+
| Thêm / Sửa giao dịch                    [X]  |
| [Chi] [Thu] [Hoàn tiền] [Điều chỉnh] [Chuyển] |
| Ngày [12/12]        Số tiền (JPY) [1.200]    |
| A. [Tài khoản v]    [Cửa hàng, nếu có]        |
|    Danh mục              Số tiền             |
|    [Ăn ngoài v]          [1.000]       [X]    |
|    [Tiện ích v]          [  200]       [X]    |
|    [+ Tách thêm dòng]    Đã chia ¥1.200      |
| B. [Từ tài khoản] → [Đến tài khoản]          |
|    [Phí chuyển] [Danh mục phí khi có phí]    |
| C. [Tài khoản v] [Tăng số dư / Giảm số dư]    |
| [Ghi chú]                                    |
| [Hủy]                       [Lưu giao dịch] |
+----------------------------------------------+

390 px · toàn màn hình
+------------------------------------+
| [Quay lại] Thêm / Sửa giao dịch    |
| [Loại giao dịch v]                 |
| [Số tiền (JPY)]     [Ngày]          |
| A. [Tài khoản] [Cửa hàng, nếu có]   |
|    [Danh mục] [Số tiền] [Xóa dòng]  |
|    [+ Tách thêm dòng]  Còn ¥200    |
| B. [Từ tài khoản] [Đến tài khoản]   |
|    [Phí chuyển] [Danh mục phí]     |
| C. [Tài khoản] [Tăng / Giảm]        |
| [Ghi chú]                          |
| [          Lưu giao dịch         ] |
+------------------------------------+
```

Hiện đúng nhóm theo loại: A cho chi/thu/hoàn, B cho chuyển, C cho điều chỉnh. Ngày mặc định là hôm nay ở Tokyo, loại mặc định **Chi**. Dùng bàn phím số cho tiền, chấp nhận số nguyên trong giới hạn D3, định dạng yên khi rời trường. Nhập nhanh ở dòng danh mục đầu, tiền dòng tự theo tổng cho đến khi tách. Khi có nhiều dòng, hiện **Đã chia** và **Còn phải chia** hoặc **Chia vượt**. Loại điều chỉnh chọn hướng, lưu số có dấu, không hiển thị dòng phân loại chi tiêu. Khoản hoàn tiền giảm chi theo danh mục trong kỳ nhận lại. Chuyển nội bộ bắt buộc nguồn khác đích, khi có phí cần danh mục phí và xem trước tổng tiền rời nguồn. Nạp PASMO và trả thẻ dùng loại **Chuyển**. Nhắc xác nhận nếu đóng khi có sửa chưa lưu. Vô hiệu hóa gửi lặp trong lúc lưu, giữ khóa thao tác khi thử lại sau lỗi chưa rõ kết quả.

## 5. Tài khoản

```text
1440 px
+-------------+--------------------------------------------------------------+
| Điều hướng  | Tài khoản                               [+ Thêm tài khoản]  |
|             | [Đang dùng] [Đã lưu trữ]                                     |
|             | Tên            Loại         Tính vào dòng tiền     Số dư     |
|             | Ngân hàng chính Ngân hàng   Có                   ¥85.000 [⋯]|
|             | PASMO           Ví          Có                    ¥5.000 [⋯]|
|             | Thẻ tín dụng    Thẻ         Không                −¥12.000 [⋯]|
|             | Chi tiết: [Số dư đầu] [Xem giao dịch] [Sửa] [Lưu trữ]        |
|             | Form: [Tên] [Loại] [Ngày số dư] [Số dư đầu] [Tính dòng tiền] |
+-------------+--------------------------------------------------------------+

390 px
+------------------------------------+
| Tài khoản          [+ Thêm]        |
| [Đang dùng] [Đã lưu trữ]            |
| Ngân hàng chính          ¥85.000   |
| Ngân hàng · Tính vào dòng tiền [⋯] |
| PASMO                     ¥5.000   |
| Ví · Tính vào dòng tiền        [⋯] |
| Thẻ tín dụng             −¥12.000  |
| Dư nợ ¥12.000                  [⋯] |
| Form: [Tên] [Loại]                  |
| [Ngày số dư] [Số dư đầu]            |
| [Tính vào dòng tiền] [Lưu]          |
| Điều hướng dưới                    |
+------------------------------------+
```

Ưu tiên tên, số dư và trạng thái thanh khoản. Bấm tên mở chi tiết số dư đầu/ngày, số dư hiện tại và liên kết tới Giao dịch đã lọc. Tên và số dư trọn vẹn ngay cả với số dài. Form thêm/sửa mở ngăn bên trên desktop, toàn màn hình trên mobile, phần form chỉ hiện khi mở. Cờ **Tính vào dòng tiền** mặc định theo loại, có mô tả phạm vi. Tài khoản đã có lịch sử dùng **Lưu trữ tài khoản** với xác nhận, vẫn có dữ liệu cũ để xem và lọc. Nếu có khoản kế hoạch chưa xử lý, hiện danh sách khoản liên quan trong xác nhận để người dùng biết vì sao dự báo có thể thay đổi. Hiện **Xóa tài khoản** chỉ khi đủ điều kiện xóa.

## 6. Ngân sách

```text
1440 px
+-------------+----------------------------------------------------------------------+
| Điều hướng  | Ngân sách                                  [Chốt kỳ] [Lịch sử]        |
|             | [Kỳ lương v] [<] 25/11–24/12 [>]                                      |
|             | {Kỳ đã chốt có thay đổi cần xem lại}                [Xem thay đổi]    |
|             | Danh mục | Cơ bản | Điều chỉnh | Chuyển | Ứng / | Chuyển | Đã | Còn    |
|             |          |        | / ngoại lệ | vào/ra | Phải bù| dư v/r | chi| lại    |
|             | Ăn ngoài |¥30.000 | ¥0         |+¥2.000 |+¥4.000| ¥0     |¥36k| ¥0 [⋯]|
|             | Chi tiết: Hạn mức sau điều chỉnh ¥36.000 · [Xem giao dịch]             |
|             | Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000                                  |
|             | [Chuyển ngân sách] [Ứng kỳ sau]                                       |
+-------------+----------------------------------------------------------------------+

390 px
+------------------------------------+
| Ngân sách                 [Lịch sử]|
| [Kỳ lương v]                       |
| [<] 25/11–24/12 [>]                |
| {Kỳ đã chốt cần xem lại} [Xem]      |
| Ăn ngoài        Còn lại ¥0     [⋯] |
| [Đã chi ¥36.000 / ¥36.000]          |
| [Xem phân bổ v]                    |
|   Hạn mức cơ bản           ¥30.000 |
|   Điều chỉnh / ngoại lệ         ¥0 |
|   Chuyển vào / ra     +¥2.000 / ¥0  |
|   Ứng / Phải bù       +¥4.000 / ¥0  |
|   Chuyển dư vào / ra       ¥0 / ¥0 |
| Bù kỳ sau ¥4.000                    |
| Kỳ sau còn ¥26.000                  |
| [Chuyển ngân sách] [Ứng kỳ sau]     |
| [Chốt kỳ]                          |
| Điều hướng dưới                    |
+------------------------------------+
```

Desktop dùng bảng có tiêu đề nhóm và các số chi tiết trong từng ô. Số rút gọn trong bản vẽ chỉ để vừa khung, giao diện ghi đủ **¥36.000**. Mobile dùng nhóm mở rộng theo danh mục với mọi trường của bảng. Hàng đầu ưu tiên **Còn lại**, **Đã chi**, **Hạn mức sau điều chỉnh**. Hàng có số âm hiện **Vượt ¥{số tiền}**. Menu danh mục có các thao tác hạn mức theo trạng thái kỳ (D6a), cùng **Chuyển ngân sách** và **Ứng kỳ sau**. Khi có đối ứng, hiện hai giá trị vào/ra, ứng/phải bù và chuyển dư vào/ra riêng. Dùng đúng số đã tính từ D6 cho Tổng quan và bảng. **Chưa phân bổ** là dòng riêng và có thể chọn làm nguồn/đích theo dữ liệu trả về.

Trong ca mẫu, kỳ 25/11–24/12 ghi cơ bản ¥30.000, chuyển vào ¥2.000, ứng ¥4.000, sau điều chỉnh ¥36.000, đã chi ¥36.000, còn ¥0. Kỳ 25/12/2026–24/01/2027 ghi cơ bản ¥30.000, phải bù kỳ trước ¥4.000, còn ¥26.000 trước chi mới. Dùng **Bù kỳ sau** trong kỳ đang hưởng và **Phải bù kỳ trước** trong kỳ nguồn. Lịch sử hiển thị thao tác ứng đó đúng một lần.

### Thiết lập ngân sách cho kỳ chưa tạo

Khi chưa có ngân sách cho kỳ đang xem, nút **Thiết lập ngân sách** mở bản xem trước, ghi rõ khoảng ngày của kỳ. Danh sách điền sẵn hạn mức cơ bản từ **Hạn mức mặc định** của từng danh mục chi đang hoạt động có giá trị mặc định. Nếu chưa có danh mục nào đặt hạn mức mặc định, giải thích rằng người dùng có thể thêm hạn mức sau khi tạo kỳ. **Xác nhận tạo kỳ** tạo kỳ và các hạn mức cơ bản trong cùng thao tác theo D6a, rồi mở bảng của kỳ vừa tạo. Mở trang hoặc xem trước chưa tạo kỳ. Nếu kỳ đã được tạo trong lúc xem trước, mở kỳ hiện có và giữ các hạn mức đã lưu.

### Thao tác phân bổ, lịch sử và chốt kỳ

```text
1440 px · mỗi khung là một lớp mở riêng
+-----------------------------------+  +------------------------------------+
| Chuyển ngân sách                  |  | Ứng kỳ sau                         |
| [Từ danh mục] [Đến danh mục]      |  | [Kỳ nguồn] [Danh mục nguồn]       |
| [Số tiền] [Lý do]                 |  | [Danh mục nhận] [Số tiền] [Lý do] |
| Còn lại trước → sau ở hai bên     |  | Còn lại kỳ nguồn trước → sau      |
| [Hủy] [Xác nhận chuyển]           |  | {Kỳ nguồn sẽ thiếu ¥2.000}        |
+-----------------------------------+  | [Quay lại] [Vẫn ứng ¥4.000]       |
                                       +------------------------------------+
+-----------------------------------+  +------------------------------------+
| Lịch sử phân bổ                   |  | Chốt kỳ 25/11–24/12                |
| Ngày | Loại | Từ → Đến | Tiền      |  | Thâm hụt: [Danh mục | Số thiếu]   |
| 12/12 | Ứng | B → A   | ¥4.000    |  | [Bù thâm hụt] [Tiếp tục chốt]     |
| Lý do · Đang áp dụng [Đảo khoản]   |  | Phần dư và nơi chuyển đến         |
| {Đã đảo ngày 13/12}               |  | [Hủy] [Xác nhận chốt kỳ]           |
+-----------------------------------+  +------------------------------------+

390 px · bảng trượt dưới hoặc toàn màn hình khi nội dung dài
+------------------------------------+
| [Đóng] {Tên thao tác}               |
| Chuyển: [Từ] [Đến] [Tiền] [Lý do]  |
| Ứng: [Kỳ nguồn] [Danh mục nguồn]   |
|      [Danh mục nhận] [Tiền] [Lý do]|
|      {Kỳ nguồn sẽ thiếu ¥2.000}    |
| Lịch sử: [Ngày · Loại · Tiền]      |
|          [Nguồn → Đích] [Đảo khoản]|
| Chốt: [Danh mục · Số thiếu]        |
|       [Bù thâm hụt] [Phần dư]      |
| [Quay lại] [Nút xác nhận]          |
+------------------------------------+
```

- **Hạn mức theo danh mục**. Trong kỳ đang mở, menu danh mục có cả **Sửa hạn mức cơ bản** và **Điều chỉnh hạn mức**. **Sửa hạn mức cơ bản** ghi đè hạn mức gốc của danh mục trong kỳ. **Điều chỉnh hạn mức** ghi một khoản `adjustment` có lý do, hiển thị ở cột **Điều chỉnh / Ngoại lệ** và trong lịch sử phân bổ. Với kỳ đã chốt, menu chỉ cho **Điều chỉnh hạn mức** trong nhóm thao tác hạn mức. Xác nhận điều chỉnh tạo cờ **Kỳ đã chốt có thay đổi cần xem lại**. Cả hai hộp thoại có bản xem trước gồm **Hạn mức sau điều chỉnh: trước → sau** và **Còn lại: trước → sau**.
- **Chuyển ngân sách** cùng kỳ. Chọn nguồn/đích khác nhau, số tiền và lý do, xem số còn lại mới của cả hai bên rồi xác nhận. Dữ liệu phân bổ thay đổi ngay sau khi máy chủ xác nhận.
- **Ứng kỳ sau** có kỳ nhận theo ngữ cảnh, chọn kỳ nguồn tương lai và danh mục hai phía. Hiện **Còn lại trước** và **Còn lại sau** của kỳ nguồn. Nếu kỳ nguồn chưa được tạo, hiện **Còn lại trước** theo hạn mức mặc định của danh mục nguồn và gắn nhãn **Dự kiến theo hạn mức mặc định**. Kỳ nguồn và hạn mức cơ bản của kỳ được lưu khi xác nhận ứng thành công (D6a). Nếu số còn lại mới âm, bước xác nhận riêng ghi danh mục, khoảng kỳ nguồn và số thiếu trước khi có nút **Vẫn ứng ¥{số tiền}**. Nếu dữ liệu đổi trong lúc xác nhận, tải số mới và yêu cầu xác nhận lại theo cảnh báo mới. Thành công cập nhật kỳ nhận, kỳ nguồn và lịch sử.
- **Lịch sử phân bổ** có ngày, loại, kỳ/danh mục nguồn và đích, số tiền, lý do, trạng thái. Bấm **Đảo khoản** để xem tác động và xác nhận. Mục gốc giữ lại với nhãn **Đã đảo**, liên kết tới bản ghi đảo. Nếu kỳ đã chốt bị ảnh hưởng, ghi rõ kỳ cần xem lại ngay trong xác nhận.
- **Chốt kỳ** liệt kê mọi thâm hụt và các khoản dư sẽ đi đâu. **Bù thâm hụt** mở chuyển/ứng từ danh mục đó rồi tính lại xem trước. Nếu tiếp tục khi còn thiếu, xác nhận phải nói rõ số thiếu được ghi trong số liệu chốt và không tự chuyển. Chốt xong chuyển màn hình sang số liệu đã lưu tại thời điểm chốt. Các thao tác lặp hiển thị kết quả hiện có theo D6.
- **Kỳ đã chốt có thay đổi cần xem lại** hiện ở đầu trang kỳ, có số mục chưa xử lý. **Xem thay đổi** liệt kê lý do và bản ghi liên quan với mức chênh sau chốt. Cho xem cạnh nhau số tại lúc chốt và số sau thay đổi. **Tạo điều chỉnh** mở form số tiền có hướng tăng/giảm, danh mục và lý do. Khi việc xử lý đã được ghi nhận theo dữ liệu trả về, mục đổi trạng thái **Đã xử lý**. Giữ lịch sử số liệu chốt và chuyển dư gốc theo D6.

## 7. Dòng tiền

```text
1440 px
+-------------+--------------------------------------------------------------+
| Điều hướng  | Dòng tiền                               [+ Thêm kế hoạch]   |
|             | [Kỳ lương v] [<] 25/11–24/12 [>]                             |
|             | [Số dư hiện tại] [Số dư dự kiến theo ngày] [Còn tiêu được...] |
|             | [Biểu đồ thực tế / dự báo]             [Dòng cấu thành]      |
|             | | đến hạn    v thấp nhất    | lương     Ngày | Khoản | Tiền  |
|             | [Xem bảng số liệu]                     [Xem khoản liên quan]|
|             | Kế hoạch nhập tay                                            |
|             | Ngày | Khoản | Tài khoản | Thu/chi | Số tiền | Trạng thái   |
|             | 20/12| Tiền nhà | Ngân hàng chính | Chi | −¥60.000 | [⋯]    |
+-------------+--------------------------------------------------------------+

390 px
+------------------------------------+
| Dòng tiền        [+ Thêm kế hoạch] |
| [Kỳ lương v]                       |
| [<] 25/11–24/12 [>]                |
| Số dư hiện tại           ¥90.000   |
| Số dư dự kiến theo ngày           |
| [<] 20/12 [>]           ¥47.000   |
| Còn tiêu được đến kỳ lương         |
| ¥42.000     [Xem cách tính]         |
| [Biểu đồ: đến hạn, đáy, ngày lương] |
| [Xem bảng số liệu]                  |
| [Dòng cấu thành v]                  |
| Kế hoạch nhập tay                   |
| Tiền nhà · 20/12          −¥60.000 |
| Ngân hàng chính · Sắp đến hạn [⋯]  |
|                   [+ Thêm giao dịch]|
| Điều hướng dưới                    |
+------------------------------------+
```

Ba số có phạm vi rõ và ghi ngày bên cạnh. **Số dư hiện tại** lấy đến hôm nay trên các tài khoản thanh khoản đang dùng. **Số dư dự kiến theo ngày** là điểm cuối ngày đang chọn trên đường dự báo, mặc định chọn ngày thấp nhất có dữ liệu. Chọn điểm, ô bảng hoặc nút ngày trước/sau đồng bộ chỉ số này. **Còn tiêu được đến kỳ lương** mở bảng dòng cấu thành, gồm số dư, dòng vào đã xác nhận, khoản phải trả, quá hạn, dự phòng và phần giữ cho quỹ nếu có. Dự phòng thuộc phép tính còn tiêu được và không tạo một mốc chi giả trên biểu đồ. Khoản từ ngày lương kế có thể hiện trên biểu đồ dự báo từ mốc đó, ngoài phép tính còn tiêu của kỳ hiện tại. Cho bấm vào nhãn từng dòng để mở tài khoản/giao dịch, kế hoạch hoặc Cài đặt. Khi âm, ghi số thiếu, ngày và khoản gây ra cạnh chỉ số, đồng thời đánh dấu ngày liên quan trong biểu đồ và bảng. Nếu thiếu do dự phòng hoặc không có khoản đơn lẻ phù hợp, ghi cấu phần cụ thể trả về từ dữ liệu.

### Thêm hoặc sửa kế hoạch nhập tay

```text
1440 px · ngăn bên phải                   390 px · toàn màn hình
+-----------------------------------+     +------------------------------------+
| Thêm / Sửa kế hoạch          [X]  |     | [Quay lại] Thêm / Sửa kế hoạch     |
| [Tên khoản] [Thu / Chi]           |     | [Tên khoản]                        |
| [Ngày đến hạn] [Số tiền]          |     | [Thu / Chi] [Ngày đến hạn]         |
| [Tài khoản] [Danh mục, tùy chọn]  |     | [Số tiền] [Tài khoản]              |
| [Đã xác nhận] (chỉ với thu)       |     | [Danh mục, tùy chọn]               |
| [Hủy] [Lưu kế hoạch]              |     | [Đã xác nhận] [Lưu kế hoạch]       |
+-----------------------------------+     +------------------------------------+
```

Danh sách mặc định hiện các khoản kế hoạch trong phạm vi ngày đã chọn và cho truy cập khoản quá hạn kể cả ngoài khoảng. Mở từng khoản để xem ngày, loại thu/chi, tài khoản, số tiền, danh mục tùy chọn và có thể sửa hoặc hủy khoản còn hiệu lực. Thu chưa xác nhận có nhãn và vắng khỏi dự báo đến khi được xác nhận. Khoản quá hạn còn hiệu lực có ngày gốc và nhãn **Quá hạn** trong bảng cấu thành. Khoản đã khớp hoặc đã hủy có lịch sử trạng thái và được loại khỏi dự báo. Gắn giao dịch để khớp là luồng Đợt 2. Nếu chủ sở hữu nhập giao dịch thực tế trong Đợt 1, cho mở kế hoạch tương ứng và hủy phần dự kiến để số liệu không tính lặp.

## 8. Cài đặt

```text
1440 px
+-------------+--------------------------------------------------------------+
| Điều hướng  | Cài đặt                                                      |
|             | Kỳ lương và ngân sách                                        |
|             | [Ngày lương] [Kiểu kỳ ngân sách] [Tiền dự phòng]              |
|             | [Dự báo thêm sau ngày lương (ngày): 14]                      |
|             | Mặc định 14 ngày · {Gợi ý hoặc lỗi nhập}                    |
|             | Áp dụng từ {ngày} · Kỳ chuyển tiếp {mốc nếu có} [Lưu cài đặt]|
|             | Danh mục                         [+ Thêm danh mục]          |
|             | Tên | Loại | Cách xử lý phần dư | Hạn mức mặc định     [⋯]  |
|             | [Giao diện: Theo thiết bị / Sáng / Tối]                      |
|             | [Ngôn ngữ: Tiếng Việt] [JPY] [Asia/Tokyo]                    |
|             | Dữ liệu: [Sao lưu và khôi phục · Sắp có]                     |
|             | Phiên đăng nhập                          [Đăng xuất]        |
+-------------+--------------------------------------------------------------+

390 px
+------------------------------------+
| Cài đặt                            |
| Kỳ lương và ngân sách              |
| [Ngày lương] [Kiểu kỳ]              |
| [Tiền dự phòng]                    |
| Dự báo thêm sau ngày lương (ngày)  |
| [14]                               |
| {Gợi ý hoặc lỗi nhập}              |
| Áp dụng từ {ngày}                  |
| [Lưu cài đặt]                      |
| Danh mục                 [+ Thêm]  |
| Ăn ngoài · Giữ sang kỳ kế tiếp [⋯] |
| [Giao diện]                         |
| Tiếng Việt · JPY · Asia/Tokyo       |
| Sao lưu và khôi phục · Sắp có      |
| [Đăng xuất]                        |
| Điều hướng dưới                    |
+------------------------------------+
```

Ưu tiên ngày lương, kiểu kỳ, dự phòng và **Dự báo thêm sau ngày lương (ngày)**, sau đó danh mục. Trường dự báo mặc định là **14**, nhận số nguyên từ **0 đến 366** theo D7a. Giá trị **0** cho dự báo đến ngày lương kế tiếp. Hiện gợi ý dưới trường và báo lỗi tại chỗ theo [nội dung tiếng Việt](copy-vi.md). Trước khi lưu đổi lịch, hiện ngày hiệu lực, kỳ cuối giữ nguyên mốc và kỳ chuyển tiếp nếu có. Danh mục mở form tên, loại, hạn mức mặc định và chính sách phần dư cho danh mục chi. Danh mục đã có lịch sử thì lưu trữ và vẫn dùng được trong lọc lịch sử. Chọn giao diện áp dụng ngay theo hệ thống hoặc lựa chọn Sáng/Tối. Ngôn ngữ, tiền và múi giờ là giá trị đọc theo D3/D4/D12. Đăng xuất đưa về trang đăng nhập.

## Vị trí mở rộng Đợt 2–3

Luồng đầy đủ và bản vẽ desktop/mobile nằm ở [Đặc tả Đợt 2](wave2-spec.md) và [Đặc tả Đợt 3](wave3-spec.md).

| Đợt | Điểm vào và bố cục | Luồng chính |
| --- | --- | --- |
| 2 · Quỹ mục tiêu | Mục **Quỹ mục tiêu** đã có trong điều hướng. Danh sách theo tiến độ, cạnh nút **Tạo quỹ**. Chi tiết có số đã giữ, đích, mốc và phần còn góp mỗi kỳ. | Tạo mục tiêu → xem số góp từng kỳ → xác nhận giữ tiền → xem lịch sử quỹ. Phần làm tròn dồn vào kỳ cuối. Cách xử lý phần dư của danh mục có thêm đích quỹ. Tiền giữ xuất hiện một lần trong phần cấu thành. |
| 2 · Khoản định kỳ | Dòng tiền có **Kế hoạch**, **Định kỳ** và lịch đến hạn. Chi tiết có hóa đơn, lương thực nhận và lịch thẻ/ngày trích. | Lập lịch → xem các kỳ sẽ sinh → xác nhận → sửa từng lần hoặc lịch tương lai → khớp giao dịch thật, khoản dự kiến tương ứng rời dự báo. |
| 2 · Nếu mua món này? | Nút trên Dòng tiền mở bảng mô phỏng cạnh biểu đồ, trên mobile mở toàn màn hình. | Số tiền, ngày, danh mục và tiền mặt/thẻ → so hạn mức còn lại và ngày/số dư thấp nhất trước–sau → xác nhận ghi theo lựa chọn. Với thẻ, chi tiêu dùng ngày mua và dự báo dùng ngày trả. |
| 2 · Mẫu ngân sách | Ngân sách có **Mẫu ngân sách** bên cạnh lịch sử, xem mẫu theo danh sách. | **Phong bì** dùng hạn mức danh mục, **Phân bổ về 0** hiện tiền chưa phân bổ, **Trích quỹ trước** theo thứ tự ưu tiên, **Quỹ theo kỳ** chia mục tiêu theo các kỳ, **50/30/20** chỉnh tỷ lệ trên thu nhập thực nhận, **Kakeibo** có câu hỏi và ghi chú cuối kỳ. Xem trước tác động lên phân bổ đang có → áp dụng mẫu → dùng chung một sổ phân bổ khi kết hợp. |
| 3 · Báo cáo so sánh | Mục **Báo cáo** cùng bộ lọc ở vị trí cũ và thêm **Tuần**. KPI chênh lệch → biểu đồ → bảng danh mục/cửa hàng. | Chọn so kỳ trước cùng mốc hoặc trung bình kỳ đã hoàn tất → xem chi cố định, thiết yếu, linh hoạt, một lần và phân biệt thực trả với biến động tiền → số lần mua, trung bình, tổng → giao dịch gốc. Mở rộng chi hộ/chia tiền và liên kết khoản nhận lại từ chi tiết giao dịch. |
| 3 · Nhập/Xuất CSV | Giao dịch có **Nhập CSV** và **Xuất CSV** cạnh bộ lọc. Cài đặt danh mục là điểm vào quy tắc gợi ý theo tên và ngưỡng cảnh báo do người dùng nhập. | Chọn tệp và mã hóa → ánh xạ cột → xem lỗi và nghi trùng từng dòng, xác nhận giữ các mục giống hợp lệ → đối soát theo tài khoản/ngày → xác nhận nhập một lần. Xuất theo bộ lọc hiện tại. |
| 3 · Sao lưu và khôi phục | Cài đặt → Dữ liệu. Hai hành động **Tải bản sao lưu** và **Khôi phục từ tệp**. | Tải JSON có phiên bản → chọn tệp để khôi phục → kiểm tra phiên bản, dữ liệu và quyền → xem thay đổi → xác nhận → xem kết quả đối soát. |

Trong Đợt 1, các mục chưa triển khai có trang với tiêu đề, nhãn **Sắp có**, mô tả một câu theo [nội dung tiếng Việt](copy-vi.md) và liên kết về tác vụ dùng được. Trong tính năng đang chạy, phần sắp có dùng nhãn kế bên tên và lời giải thích khi mở. Trang **Báo cáo** giữ vị trí dành cho bộ lọc khi có dữ liệu, hiện tại có thể dẫn tới so sánh chi trong Tổng quan.

```text
1440 px                                  390 px
+-------------+-----------------------+  +------------------------------------+
| Điều hướng  | {Tên tính năng}        |  | {Tên tính năng}                    |
|             | Sắp có                 |  | Sắp có                             |
|             | {Mô tả một câu}        |  | {Mô tả một câu}                    |
|             | [Tác vụ dùng được]     |  | [Tác vụ dùng được]                 |
+-------------+-----------------------+  | Điều hướng dưới                    |
                                         +------------------------------------+
```
