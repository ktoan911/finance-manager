# Sổ Tiền · Đợt 2 · Lập kế hoạch

Dùng điều hướng, thẻ, bảng, ngăn bên desktop và biểu mẫu toàn màn hình mobile của [Đợt 1](design-spec.md). Bản vẽ thể hiện vùng nội dung ở 1440 px và 390 px, giữ sidebar hoặc thanh dưới ở vị trí cũ. Giữ [token](tokens.css), [quy tắc focus](typography-layout.md), [mã nét biểu đồ](charts.md) và [định dạng JPY/ngày Tokyo](../decisions.md). Nội dung hiển thị nằm ở [Nội dung tiếng Việt Đợt 2](copy-vi-wave2.md).

| Điểm vào | Màn hình hoặc thao tác | Trạng thái điều hướng |
| --- | --- | --- |
| Dòng tiền | **Dự báo**, **Kế hoạch**, **Định kỳ**. Từ từng khoản hoặc mốc đến hạn có thể mở chi tiết, khớp hoặc bỏ khớp. | Giữ ngày đang chọn, khoảng thời gian, tài khoản và tab trên URL. |
| Quỹ mục tiêu | Danh sách → chi tiết → nạp/rút → lịch sử. | Giữ bộ lọc quỹ đang dùng hoặc đã lưu trữ khi quay lại. |
| Tài khoản → thẻ tín dụng | **Kỳ sao kê** và **Cài lịch thẻ**. Mốc thanh toán từ Dòng tiền mở đúng kỳ sao kê. | Giữ mã thẻ, kỳ sao kê và nơi bắt đầu. |
| Giao dịch → chi tiết | **Khớp với kế hoạch** hoặc mở kế hoạch đã khớp. | Về Giao dịch giữ bộ lọc. |
| Dòng tiền → Nếu mua món này? | Ngăn mô phỏng cạnh biểu đồ ở desktop, màn hình riêng trên mobile. | Đóng trả focus cho nút mở. Dữ liệu nháp chỉ tồn tại khi biểu mẫu còn mở. |
| Ngân sách → Mẫu ngân sách | Chọn mẫu → cấu hình → xem trước → áp dụng. | Giữ kỳ ngân sách đã lưu, cùng mốc D4a trên Tổng quan. |

Ở cả hai cỡ màn hình, trạng thái tải giữ vị trí bố cục. Khi lưu lỗi, giữ nội dung đang nhập và đặt focus ở trường cần sửa, hoặc ở thông báo nếu lỗi chung. Khi thành công, quay lại chi tiết mới cập nhật và thông báo ngắn. Khoản quá hạn, thiếu hụt, xung đột và lỗi có nhãn chữ và chi tiết liên quan ngoài màu.

## 1. Hóa đơn định kỳ và lương thực nhận

```text
1440 px
+-------------+---------------------------------------------------------------+
| Điều hướng  | Dòng tiền                         [+ Thêm lịch định kỳ]     |
|             | [Dự báo] [Kế hoạch] [Định kỳ]                                |
|             | [Kỳ lương v] [<] 25/11–24/12 [>]                             |
|             | [Tất cả loại v] [Đang chạy v] [Tất cả tài khoản v]            |
|             | Lịch          | Loại | Lặp             | Lần kế | Số tiền   |
|             | Tiền nhà      | Chi  | Ngày 20/tháng   | 20/12  | ¥60.000   |
|             | Lương chính   | Thu  | Ngày nhận lương | 25/12  | ¥250.000  |
|             | [Chi tiết lịch] [Sửa cả chuỗi] [Tạm dừng]                    |
|             | Các lần trong khoảng · 20/12 · Tiền nhà · [Sửa lần này]      |
+-------------+---------------------------------------------------------------+

390 px
+-------------------------------------+
| Dòng tiền            [+ Thêm lịch]  |
| [Dự báo] [Kế hoạch] [Định kỳ]        |
| [Kỳ lương v] [<] 25/11–24/12 [>]     |
| [Bộ lọc]                            |
| Tiền nhà                ¥60.000     |
| Chi · Ngày 20/tháng · Kế 20/12  [>] |
| Lương chính            ¥250.000     |
| Thu · Ngày nhận lương · 25/12   [>] |
| [Các lần trong khoảng]              |
| 20/12 · Tiền nhà · [Sửa lần này]     |
| Điều hướng dưới                     |
+-------------------------------------+

1440 px · ngăn bên                         390 px · toàn màn hình
+-----------------------------------+     +------------------------------------+
| Thêm / Sửa lịch định kỳ      [X]  |     | [Quay lại] Thêm lịch định kỳ      |
| [Hóa đơn / Lương thực nhận]       |     | [Hóa đơn / Lương thực nhận]      |
| [Tên] [Số tiền]                   |     | [Tên] [Số tiền]                   |
| [Tài khoản] [Danh mục]            |     | [Tài khoản] [Danh mục]            |
| [Lặp lại] [Ngày / Thứ]            |     | [Lặp lại] [Ngày / Thứ]            |
| [Bắt đầu] [Kết thúc v]            |     | [Bắt đầu] [Kết thúc v]            |
| [Xác nhận lương theo từng lần]    |     | [Xác nhận lương theo từng lần]    |
| Xem trước · 20/12 · 20/01 · 20/02 |     | Xem trước · Ba lần đầu           |
| [Hủy] [Lưu lịch]                  |     | [Lưu lịch]                        |
+-----------------------------------+     +------------------------------------+
```

1. Chọn **Hóa đơn** cho khoản chi hoặc **Lương thực nhận** cho số tiền về tài khoản sau khấu trừ. Nhập tên, số tiền nguyên yên dương, tài khoản đang dùng, danh mục tùy chọn. Có thể thêm nhiều lịch lương, mỗi lịch thể hiện riêng trong kế hoạch.
2. Chọn **Hằng tuần** (thứ), **Hằng tháng** (ngày 1–31), **Theo ngày nhận lương** (đọc Cài đặt) hoặc **Hằng năm** (ngày và tháng). Chọn ngày bắt đầu và **Không có ngày kết thúc** hoặc ngày kết thúc bao gồm. Ngày vượt cuối tháng lấy ngày cuối tháng, kể cả tháng Hai năm nhuận. Xem trước ít nhất ba lần đầu còn hiệu lực hoặc hết lịch nếu ít hơn, ghi ngày hiệu lực và lưu ý khi ngày dịch. Có ngày nghỉ thực tế thì sửa từng lần. Lịch lương đọc ngày nhận lương, độc lập với đơn vị lọc tháng hay kỳ lương.
3. Lưu tạo lịch và sinh các khoản kế hoạch trong phạm vi dự báo cần dùng. Mỗi lần sinh có khóa theo lịch và lần đến hạn để tải lại hoặc chạy đồng thời vẫn chỉ có một khoản. UI hiển thị một khoản cho một lần, có nhãn **Từ lịch {tên}**. Tab **Kế hoạch** hiển thị cả khoản nhập tay và khoản sinh từ lịch, có bộ lọc nguồn. Xem lịch tương lai xa hơn chỉ hiển thị bản xem trước nếu chưa có kế hoạch đã sinh. Số thu mới cần **Đã xác nhận** ở từng lần hoặc bật lựa chọn **Tự xác nhận số tiền theo lịch** khi số lương chắc chắn. Khoản thu chưa xác nhận có trong danh sách nhưng chưa cộng vào dự báo theo D7.
4. Bấm một lần đến hạn để mở chi tiết. **Sửa lần này** sửa ngày, số tiền, tài khoản, ghi chú hoặc đã xác nhận trên lần được chọn. **Bỏ qua lần này** để lại dấu vết **Đã bỏ qua** và lần đó ngừng vào dự báo. **Sửa cả chuỗi** cho chọn mốc từ lần đang xem hoặc từ lần tiếp theo. Bản xem trước ghi số lần tương lai sẽ đổi, mốc đầu, mốc cuối, lần đã chỉnh riêng và lần đã khớp được giữ. Những lần đã khớp hoặc đã qua giữ lịch sử. Chuyển lần đã chỉnh riêng về lịch bằng thao tác rõ **Dùng lại lịch gốc**. Cảnh báo và yêu cầu xem lại nếu bản ghi đổi trong lúc xem trước.
5. **Tạm dừng lịch** và **Tiếp tục lịch** có mốc hiệu lực và bảng xem trước ảnh hưởng. Khi tạm dừng, các lần tương lai thuộc chuỗi trong phạm vi tạm dừng được loại khỏi dự báo, giữ lịch sử và lần đã khớp. Khi tiếp tục, xem trước các lần sẽ sinh lại. **Kết thúc lịch** đặt ngày kết thúc, cũng hiển thị các lần bị ảnh hưởng.

| Trạng thái | Hành vi |
| --- | --- |
| Chưa có lịch / không khớp lọc | Hiện hành động tạo lịch hoặc xóa bộ lọc tương ứng. |
| Đã tạm dừng / đã kết thúc | Hiện nhãn và ngày hiệu lực. Các lần trước vẫn mở chi tiết được. |
| Tài khoản đã lưu trữ | Cảnh báo ở lịch và khoản tương lai, yêu cầu chọn tài khoản đang dùng để tiếp tục sinh kế hoạch hợp lệ. |
| Không có lần nào trong khoảng | Giữ danh sách lịch, ghi trạng thái riêng trong bảng lần đến hạn. |
| Đang tải / lỗi sinh hoặc lưu | Giữ bộ lọc và bản đang nhập. Cho thử lại, khóa nút đang gửi, giữ khóa thao tác cũ khi kết quả gửi chưa rõ. |

## 2. Quỹ mục tiêu

```text
1440 px
+-------------+---------------------------------------------------------------+
| Điều hướng  | Quỹ mục tiêu                                   [+ Tạo quỹ]  |
|             | [Đang dùng] [Đã lưu trữ]           Tổng đang giữ   ¥35.000   |
|             | [Du lịch        ¥20.000 / ¥60.000  ====-----]                 |
|             | [Dự phòng       ¥15.000 / ¥30.000  =====----]                 |
|             +--------------------------+------------------------------------+
|             | Du lịch · Hạn 24/03/2027  | Tiến độ      ¥20.000 / ¥60.000   |
|             | [Nạp quỹ] [Rút quỹ] [Sửa] | Còn cần ¥40.000 · 4 kỳ còn lại   |
|             | [Lịch sử]                 | Gợi ý góp mỗi kỳ       ¥10.000  |
|             | Ngày · Loại · Nguồn/đích · Số tiền · [Xem phân bổ liên quan] |
+-------------+---------------------------------------------------------------+

390 px
+-------------------------------------+
| Quỹ mục tiêu             [+ Tạo quỹ]|
| [Đang dùng] [Đã lưu trữ]            |
| Tổng đang giữ             ¥35.000  |
| Du lịch  ¥20.000 / ¥60.000 [====--] |
| Dự phòng ¥15.000 / ¥30.000 [=====--]|
|-------------------------------------|
| [Quay lại] Du lịch         [Sửa]    |
| Còn cần ¥40.000 · Hạn 24/03/2027    |
| [Nạp quỹ] [Rút quỹ]                |
| Gợi ý mỗi kỳ ¥10.000 · [Xem lịch]   |
| Lịch sử · 12/12 · Nạp ¥5.000        |
+-------------------------------------+

1440 px · ngăn bên                         390 px · toàn màn hình
+-----------------------------------+     +------------------------------------+
| Tạo / Sửa quỹ                    |     | [Quay lại] Tạo / Sửa quỹ          |
| [Tên] [Số tiền mục tiêu]          |     | [Tên] [Số tiền mục tiêu]          |
| [Hạn mục tiêu] [Ghi chú]          |     | [Hạn mục tiêu] [Ghi chú]          |
| [Xem lịch góp] [Lưu quỹ]           |     | [Xem lịch góp] [Lưu quỹ]           |
|-----------------------------------|     |------------------------------------|
| Nạp / Rút quỹ                     |     | Nạp / Rút quỹ                     |
| [Kỳ] [Nguồn / Đích] [Số tiền]      |     | [Kỳ] [Nguồn / Đích]               |
| [Lý do]  Quỹ trước → sau          |     | [Số tiền] [Lý do]                 |
| Còn tiêu được trước → sau         |     | Quỹ / Còn tiêu được trước → sau  |
| [Hủy] [Xác nhận nạp / rút]         |     | [Xác nhận nạp / rút]              |
+-----------------------------------+     +------------------------------------+
```

Danh sách ưu tiên số đang giữ, tiến độ và ngày đích. Mobile chọn hàng để sang chi tiết. Tạo quỹ có tên, số mục tiêu nguyên yên dương, hạn tùy chọn, ghi chú tùy chọn. Mục tiêu có hạn hiển thị kỳ ngân sách từ mốc hiện hành đến kỳ chứa hạn, với mốc đã lưu nếu có, và lịch góp dự kiến. Chọn một hàng trong lịch sử để xem tác động lên sổ phân bổ hoặc giao dịch liên quan. Quỹ đạt đích có **Đã đạt mục tiêu** và vẫn có thể xem lịch sử, nạp hoặc rút. Quỹ hết hạn còn thiếu hiện cả số thiếu và nút **Đổi hạn mục tiêu**.

- **Nạp quỹ** giữ thêm tiền từ **Chưa phân bổ** hoặc khoản dư được phân bổ cho quỹ theo chính sách danh mục. Nạp/rút thủ công ghi kỳ, số tiền và lý do. **Rút quỹ** giải phóng tiền về **Chưa phân bổ** của kỳ được chọn. Hiện giá trị trước/sau của quỹ, số tiền nguồn và **Còn tiêu được đến kỳ lương**. Số rút không vượt số quỹ đang giữ. Một khoản chuyển dư tới quỹ mở được từ cả lịch sử ngân sách lẫn lịch sử quỹ, cùng một bản ghi nguồn, áp dụng D6 và D6a.
- Một lần giữ tiền thay đổi phân bổ và khoản dự phòng. Chuyển tiền giữa hai tài khoản thanh khoản vẫn là chuyển nội bộ theo D5, số trên quỹ chỉ đổi khi người dùng ghi phân bổ tương ứng. Nếu tiền quỹ đã đi ra khỏi phạm vi thanh khoản (giao dịch thực tế) hoặc đã nằm trong dòng ra dự kiến của cùng phép tính, phần có liên kết đó được loại khỏi khoản **Tiền giữ cho quỹ** trong phép tính còn tiêu được. Nếu chỉ giải phóng tiền để chi, số trở lại **Chưa phân bổ**, giao dịch chi là bước riêng. Khi ghi khoản chi dùng quỹ, cho mở chi tiết khoản giữ được dùng để không giảm hai lần.
- Minh họa đối soát: Thanh khoản ¥100.000, giữ ¥20.000 và không có dòng khác thì còn tiêu ¥80.000. Nếu chi ¥5.000 từ quỹ và đã ghi thực tế, thanh khoản còn ¥95.000, quỹ còn giữ ¥15.000, vẫn còn tiêu ¥80.000. Nếu chuyển ¥5.000 sang tài khoản khác vẫn trong phạm vi thanh khoản và tiền tiếp tục để dành, thanh khoản toàn phạm vi vẫn ¥100.000 và khoản giữ vẫn ¥20.000.
- Lưu trữ quỹ khi đã đưa phần đang giữ về **Chưa phân bổ** hoặc xử lý xong. Nếu danh mục đang chuyển dư vào quỹ, màn xác nhận liệt kê và đưa tới thiết lập đích mới. Trang đã lưu trữ vẫn mở lịch sử.

| Trạng thái | Hành vi |
| --- | --- |
| Chưa có quỹ | Nêu cách hoạt động của tiền giữ, kèm **Tạo quỹ**. |
| Chưa có hạn | Hiện tiến độ theo số tiền, mời đặt hạn để tính lịch góp. |
| Thiếu tiền nguồn / rút quá số giữ | Hiện số tối đa hiện có và lỗi tại ô tiền, giữ bản đang nhập. |
| Nạp làm còn tiêu được âm | Hiện số thiếu, ngày và dòng cấu thành trước khi xác nhận lại. |
| Đổi cùng lúc / lỗi lưu | Cập nhật số mới và yêu cầu xem lại. Lỗi tải lịch sử tách khỏi việc tải số tổng. |

## 3. Lịch thẻ tín dụng và kỳ sao kê

```text
1440 px
+-------------+---------------------------------------------------------------+
| Điều hướng  | Tài khoản / Thẻ tín dụng                      [Cài lịch thẻ]|
|             | [Giao dịch] [Kỳ sao kê]                                      |
|             | [<] Sao kê 11/11–10/12 [>]                                  |
|             | [Dư nợ hiện tại ¥42.000] [Số phải trả ¥30.000] [Còn ¥30.000] |
|             | Chốt 10/12 · Trích 05/01/2027 · Ngân hàng chính · [Xem kế hoạch] |
|             | Giao dịch mua/hoàn trong kỳ · Ngày | Nội dung | Số tiền      |
|             | Lịch sử thanh toán · [Ghi trả thẻ] [Khớp giao dịch trả thẻ]   |
+-------------+---------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Thẻ tín dụng [Cài lịch]  |
| [Giao dịch] [Kỳ sao kê]            |
| [<] Sao kê 11/11–10/12 [>]         |
| Dư nợ hiện tại            ¥42.000  |
| Số phải trả               ¥30.000  |
| Còn phải trả              ¥30.000  |
| Chốt 10/12 · Trích 05/01/2027       |
| Ngân hàng chính · [Xem kế hoạch]    |
| [Giao dịch trong sao kê v]           |
| [Lịch sử thanh toán v]               |
| [Ghi trả thẻ] [Khớp trả thẻ]         |
+-------------------------------------+

1440 px · ngăn bên                         390 px · toàn màn hình
+-----------------------------------+     +------------------------------------+
| Cài lịch thẻ                      |     | [Quay lại] Cài lịch thẻ           |
| [Ngày chốt] [Ngày trích]          |     | [Ngày chốt] [Ngày trích]          |
| [Tháng trích] [Tài khoản trả]     |     | [Tháng trích] [Tài khoản trả]     |
| [Hiệu lực từ kỳ]                  |     | [Hiệu lực từ kỳ]                  |
| Xem trước hai kỳ · [Lưu lịch thẻ] |     | [Xem trước] [Lưu lịch thẻ]       |
+-----------------------------------+     +------------------------------------+
```

- Cấu hình ngày chốt, ngày trích (1–31), **Cùng tháng chốt** hoặc **Tháng sau**, tài khoản trả thẻ đang dùng và kỳ bắt đầu áp dụng. Dời ngày vượt cuối tháng về cuối tháng. Xem trước hai khoảng sao kê và ngày trích thực tế, yêu cầu ngày trích sau ngày chốt của kỳ. Các ngày sao kê dùng ngày mua theo Tokyo. Ví dụ ngày chốt 10 ghi ngày 10 là ngày cuối bao gồm, kỳ kế bắt đầu ngày 11 theo khoảng nửa mở. Trường hợp ngày trích theo lịch ngân hàng khác ngày tính được, cho sửa mốc của một kỳ ở kế hoạch tương ứng.
- Phân biệt **Dư nợ hiện tại** của toàn thẻ, **Số phải trả kỳ sao kê** và **Còn phải trả** sau các khoản thanh toán đã phân vào kỳ. Khi kỳ chưa chốt ghi **Dự kiến**, khi đã chốt giữ số kỳ và hiện chỉnh sửa phát sinh để người dùng đối chiếu. Cho mở tổng giao dịch mua/hoàn, số dư đầu hoặc mục chưa phân kỳ nếu tồn tại, và cả khoản trả thẻ. Số dư tín dụng dương ghi **Số dư có**, không trình bày thành dư nợ âm.
- Một kỳ có một nguồn nghĩa vụ trả thẻ. Ở Dòng tiền, hiện số còn phải trả vào ngày trích qua khoản kế hoạch tài khoản thanh khoản trả thẻ, và bấm đến kỳ sao kê. Mua bằng thẻ ghi chi tiêu vào ngày mua, trả thẻ mở biểu mẫu **Chuyển nội bộ** từ tài khoản trả sang thẻ. Khi có thanh toán một phần, cập nhật phần đã trả, giữ kế hoạch cho phần còn lại, chưa đánh dấu khớp toàn bộ nghĩa vụ. Nếu đã có kế hoạch nhập tay cho kỳ, hiển thị lựa chọn liên kết kế hoạch hiện có trước khi dùng lịch để tránh hai dòng dự báo. Khoản đã trả đủ hoặc đã khớp rời dự báo.

| Trạng thái | Hành vi |
| --- | --- |
| Chưa cài lịch | Hiện dư nợ hiện tại và **Cài lịch thẻ**. Nếu có kế hoạch nhập tay, vẫn mở được. |
| Chưa chốt / đã chốt / đã trả một phần / đã trả đủ | Nhãn chữ cạnh kỳ. Hiện giá trị còn phải trả và khoản dự báo đã cập nhật. |
| Quá hạn / thiếu tiền ở tài khoản trả | Ghi ngày và số phải trả, liên kết khoản dự báo và chi tiết tài khoản. Phân biệt số dư riêng tài khoản với tổng thanh khoản. |
| Thiếu sao kê hoặc ngày trích không hợp lệ | Giữ khoảng đang chọn, nêu lý do và mở hành động cài lịch hoặc chỉnh mốc. |
| Lỗi lưu lịch / dữ liệu mới | Giữ biểu mẫu, tải lại bản xem trước khi thay đổi ảnh hưởng các khoản dự kiến. |

## 4. Khớp kế hoạch với giao dịch

```text
1440 px · ngăn bên                         390 px · toàn màn hình
+-----------------------------------+     +------------------------------------+
| Khớp với giao dịch                |     | [Quay lại] Khớp với giao dịch     |
| Tiền nhà · 20/12 · ¥60.000        |     | Tiền nhà · 20/12 · ¥60.000        |
| [Gợi ý] [Tìm giao dịch]            |     | [Gợi ý] [Tìm giao dịch]           |
| ( ) 20/12 · Ngân hàng · ¥60.000    |     | ( ) 20/12 · ¥60.000               |
|     Trùng tài khoản, số tiền, ngày|     |     Trùng tài khoản, tiền, ngày   |
| [Bộ lọc ngày / tài khoản]          |     | [Bộ lọc]                          |
| Tác động · Dự báo trước → sau    |     | Dự báo trước → sau               |
| [Hủy] [Xác nhận khớp]              |     | [Xác nhận khớp]                   |
| Đã khớp: [Xem giao dịch] [Bỏ khớp] |     | Đã khớp: [Xem] [Bỏ khớp]          |
+-----------------------------------+     +------------------------------------+
```

Gợi ý bằng quy tắc thấy được: cùng hướng, tài khoản, số tiền và ngày. Ưu tiên cùng ngày, sau đó ngày gần nhất trong khoảng tìm kiếm đã hiển thị. Có bộ lọc và tìm thủ công nếu ngày lệch. Trả thẻ xét tác động ra từ tài khoản thanh khoản và đúng thẻ nhận. Nhiều kết quả ngang nhau thì để trống lựa chọn và hiện lý do từng dòng. Số tiền khác cần sửa kế hoạch hoặc giao dịch sau khi đối chiếu. Với thanh toán thẻ từng phần dùng luồng của kỳ sao kê. Kế hoạch thường khớp toàn bộ với một giao dịch hợp lệ và giao dịch chỉ khớp một kế hoạch theo D7.

1. Chọn bản ghi, hiện hai bên với tài khoản, hướng, ngày và số tiền, kèm chênh ngày nếu có. **Xác nhận khớp** liên kết hai bản ghi, khoản dự kiến rời dự báo và giao dịch thật ở lịch sử. Hai chi tiết có liên kết ngược.
2. **Bỏ khớp** mở xác nhận ghi số tiền sẽ trở lại dự báo (nếu còn hiệu lực), kèm ngày gốc và cờ quá hạn nếu ngày đã qua. Sau xác nhận giao dịch thật vẫn xem được. Nếu người dùng muốn loại hẳn khoản dự kiến, chọn **Hủy kế hoạch** riêng.
3. Khi giao dịch bị xóa, bản kế hoạch thôi hiển thị đã khớp và được tính lại theo trạng thái còn hiệu lực. Khi chỉnh ngày, số tiền hoặc tài khoản khiến liên kết không còn hợp lệ, hỏi xác nhận thay đổi kèm việc mở lại đối chiếu, ghi lịch sử. Nếu kỳ đã chốt bị ảnh hưởng, hiển thị cờ theo D6. Giao dịch bị khớp ở nơi khác khi đang chọn hiện lỗi cạnh dòng và làm mới ứng viên.

Trạng thái riêng: **Chưa có gợi ý**, **Không có giao dịch khớp bộ lọc**, **Đã khớp**, **Đã hủy kế hoạch**, **Đã được khớp ở nơi khác**, **Đang xác nhận**, lỗi giữ nguyên lựa chọn, **Đã khớp / Đã bỏ khớp** có liên kết xem kết quả.

## 5. Dự báo theo ngày

```text
1440 px
+-------------+---------------------------------------------------------------+
| Điều hướng  | Dòng tiền                         [Nếu mua món này?]        |
|             | [Dự báo] [Kế hoạch] [Định kỳ]                                |
|             | [Kỳ lương v] [<] 25/11–24/12 [>] [Tài khoản thanh khoản v]   |
|             | [Hiện tại] [Dự kiến cuối ngày] [Còn tiêu được đến kỳ lương]  |
|             | Dự báo 13/12/2026–08/01/2027 · [Đổi số ngày dự báo]          |
|             |  ─ Thực tế  -- Dự báo  o Thấp nhất  <> Đến hạn  | Ngày lương|
|             | [Xem bảng số liệu]             [Khoản ngày 20/12]            |
|             | Ngày | Đầu ngày | Vào | Ra | Cuối ngày | Mốc                 |
|             | [Xem cách tính] [Xem khoản chưa xác nhận]                    |
+-------------+---------------------------------------------------------------+

390 px
+-------------------------------------+
| Dòng tiền                           |
| [Dự báo] [Kế hoạch] [Định kỳ]        |
| [Kỳ lương v] [<] 25/11–24/12 [>]     |
| [Tài khoản thanh khoản v]           |
| Hiện tại · Cuối ngày · Còn tiêu     |
| Dự báo 13/12/2026–08/01/2027        |
| [Biểu đồ / mốc]                     |
| [<] 20/12 · Cuối ngày ¥47.000 [>]   |
| [Xem khoản trong ngày]              |
| [Xem bảng số liệu] [Xem cách tính]  |
| [Nếu mua món này?]                  |
+-------------------------------------+
```

- Dự báo mặc định từ hôm nay đến hết ngày lương kế cộng số ngày cài ở D7a, mặc định 14, nhận 0–366. Nhãn khoảng thực tế theo bộ lọc và nhãn khoảng dự báo xuất hiện riêng. Nếu khoảng lịch sử và dự báo rời nhau, hiển thị hai vùng theo [đặc tả biểu đồ](charts.md). Bộ lọc tài khoản đổi phạm vi biểu đồ và số dư đang xem. KPI **Còn tiêu được đến kỳ lương** vẫn ghi rõ phạm vi toàn bộ thanh khoản, với đường dẫn đến bảng cấu thành.
- Mỗi ngày mở bảng có số đầu ngày, tiền vào, tiền ra, cuối ngày, danh sách khoản và mốc. Hiện ngày lương, khoản đến hạn, điểm thấp nhất và lần đầu xuống dưới 0 nếu có. Áp dụng đủ dòng của ngày rồi ghi số cuối ngày. Khoản quá hạn còn hiệu lực hiện ngày gốc, có nhãn **Quá hạn**, thuộc dự báo ngày hiện tại theo D7. Thu chưa xác nhận, khoản đã hủy và phần đã khớp có lý do ngoài bảng số dự báo và mở được từ kế hoạch.
- **Còn tiêu được** loại khoản đến từ ngày lương kế theo khoảng nửa mở, gồm dự phòng và phần quỹ giữ đúng một lần. Biểu đồ số dư cho thấy dòng tiền, kể cả ngày lương kế và phần tầm nhìn sau đó. Điểm dự báo của hôm nay có thể khác **Số dư hiện tại**. Cả bảng và biểu đồ cùng chọn một ngày. Dùng nét, hình mốc, chú thích, nút trước/sau, phím mũi tên, bảng tóm tắt theo [đặc tả biểu đồ](charts.md). Cảnh báo số âm liên kết tới ngày và các khoản cấu thành.
- Nếu chỉ có số dư ban đầu, hiện đường dự báo ngang với nhãn **Chưa có khoản đã xác nhận trong phạm vi này** và dẫn tới **Thêm kế hoạch**. Nếu thiếu số dư đầu hoặc lỗi tải, hiển thị lý do theo tài khoản và đánh dấu đoạn chưa đủ dữ liệu. Khi khoảng dài cần gom nhãn trục hoặc mốc, bảng vẫn mở đủ từng ngày. Đổi cấu hình số ngày tải lại dự báo và giữ ngày đang chọn nếu ngày đó còn trong khoảng.

## 6. Nếu mua món này?

```text
1440 px
+-------------+---------------------------------------------------------------+
| Dòng tiền   | Biểu đồ: Dự báo gốc / Sau khi mua    | Nếu mua món này? [X] |
|             | [Xem bảng số liệu trước / sau]      | [Tên món] [Số tiền]   |
|             |                                    | [Ngày mua] [Danh mục] |
|             |                                    | [Tiền mặt / Thẻ]      |
|             |                                    | [Tài khoản / Thẻ]     |
|             |                                    | [Ngày trích dự kiến] |
|             |                                    | Còn lại: trước → sau  |
|             |                                    | Đáy: số + ngày        |
|             |                                    | [Hủy] [Tiếp tục]      |
+-------------+---------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Nếu mua món này?         |
| [Tên món] [Số tiền]                  |
| [Ngày mua] [Danh mục]               |
| [Tiền mặt / Thẻ]                    |
| [Tài khoản / Thẻ]                   |
| [Ngày trích dự kiến, nếu dùng thẻ]   |
| Còn lại    ¥8.000 → ¥3.000          |
| Đáy gốc   ¥11.000 ngày 20/12        |
| Đáy mới    ¥6.000 ngày 21/12        |
| [Xem cách tính]                     |
| [Đường trước / sau] [Xem bảng]      |
| [Hủy] [Tiếp tục]                    |
+-------------------------------------+
```

Nhập tên, số tiền, ngày mua từ hôm nay, danh mục chi và phương thức **Tiền mặt** (chọn tài khoản thanh khoản) hoặc **Thẻ** (chọn thẻ). Xem trước sau khi đủ trường. Với tiền mặt, khoản tiền ra ở ngày mua. Thẻ dùng kỳ sao kê và ngày trích tương ứng, cho nhập ngày dự kiến nếu chưa cài lịch. Đưa khoản chi vào hạn mức của kỳ ngân sách chứa ngày mua. Kỳ chưa tạo dùng hạn mức mặc định xem trước theo D6a. Khoản thẻ mô phỏng tăng phần phải trả tại mốc thanh toán, cộng vào nghĩa vụ hiện có của kỳ sao kê một lần. Nếu ngoài tầm nhìn, ghi ngày và mở cài đặt tầm nhìn trước khi người dùng diễn giải điểm thấp nhất.

Bản xem trước ghi hạn mức sau điều chỉnh, đã chi và còn lại trước/sau, số dư thấp nhất và ngày tương ứng, và thiếu hụt nếu có. Cả hai đường dự báo dùng nét đứt, thêm ký hiệu và chú giải **Dự báo gốc** / **Sau khi mua**. Giữ đường thực tế như cũ và có bảng tương đương. Nếu chưa có ngân sách, dự báo hoặc lịch thẻ cần thiết, ghi rõ phần nào chưa tính được. Nếu số dư hoặc hạn mức biến động khi đang mở, cập nhật kết quả và yêu cầu xem lại trước khi xác nhận.

**Tiếp tục** mở màn xác nhận với lựa chọn phù hợp: **Ghi giao dịch chi** cho khoản mua đã thực hiện hôm nay, mở biểu mẫu chi điền sẵn theo D5 và chỉ ghi khi bấm **Lưu giao dịch**. **Lưu khoản mua dự kiến** mở bản xác nhận kế hoạch gồm ngày mua, tác động dự kiến theo danh mục và mốc dòng tiền. Kế hoạch tiền mặt đưa dòng ra ở ngày mua. Kế hoạch mua bằng thẻ chỉ góp phần vào tiền trả thẻ ở ngày trích, với một liên kết tới nghĩa vụ theo kỳ sao kê hoặc một mốc thủ công nếu chưa có lịch. Khi khớp khoản mua đã mua thật, thay phần dự kiến của khoản mua bằng dữ liệu mua thực tế trong chính nghĩa vụ đó. **Hủy** bỏ bản tạm, thay đổi chưa lưu dùng xác nhận từ Đợt 1.

## 7. Mẫu phương pháp ngân sách

```text
1440 px
+-------------+---------------------------------------------------------------+
| Điều hướng  | Ngân sách / Mẫu ngân sách                                    |
|             | [Kỳ lương v] [<] Kỳ ngân sách 25/11–24/12 [>]                |
|             | [Phong bì] [Phân bổ về 0] [Trích quỹ trước]                   |
|             | [Quỹ theo kỳ] [50/30/20] [Kakeibo]                             |
|             +------------------------------+-------------------------------+
|             | Phương pháp đã dùng [+ Thêm]  | Cấu hình phương pháp         |
|             | 1. Trích quỹ trước [Lên][Xuống]| [Nguồn thu / Quy tắc]         |
|             | 2. Phong bì                   | [Danh mục / Quỹ / Hạn mức]    |
|             | Tiền chưa phân bổ   ¥25.000   | [Xem trước thay đổi]          |
|             | Trước → sau · Xung đột · Hạn mức · Quỹ · [Áp dụng]           |
+-------------+---------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Mẫu ngân sách           |
| [<] Kỳ ngân sách 25/11–24/12 [>]    |
| Tiền chưa phân bổ          ¥25.000  |
| [Phong bì] [Phân bổ về 0]           |
| [Trích quỹ trước] [Quỹ theo kỳ]      |
| [50/30/20] [Kakeibo]                 |
| [Phương pháp đã dùng v]             |
| [Cấu hình phương pháp v]            |
| [Xem trước thay đổi]                |
| [Danh mục · Trước / Sau v]          |
| [Giải quyết đề xuất trùng] [Áp dụng]|
+-------------------------------------+
```

Desktop dùng bảng trước/sau cạnh form cấu hình. Mobile đi từng bước **Chọn phương pháp → Cấu hình → Xem trước**, bấm vào từng nhóm để sửa và quay lại đúng bước. Mẫu có thể kết hợp, dùng số liệu D6 của cùng một kỳ ngân sách. Nếu kỳ chưa có, xem bản mặc định D6a và chỉ tạo khi có xác nhận. Nếu kỳ đã chốt, cấm sửa hạn mức gốc trong luồng mẫu, cho về Ngân sách để dùng **Điều chỉnh hạn mức** với lý do và cờ xem lại. Kakeibo vẫn ghi được ghi chú cuối kỳ. Với kỳ mở, xem trước cho biết thay đổi nào ghi hạn mức cơ bản, thay đổi nào là phân bổ sang quỹ và các số tiền dự kiến theo nguồn từng dòng.

| Phương pháp | Cấu hình và xem trước |
| --- | --- |
| **Phong bì** | Chọn danh mục chi, ánh xạ mỗi phong bì tới danh mục hiện có và nhập hoặc giữ hạn mức cơ bản. Xem đã chi, còn lại, chính sách phần dư và chênh hạn mức. Một danh mục chỉ có một hạn mức gốc trong kỳ. |
| **Phân bổ về 0** (Zero-based) | Chọn nguồn thu thực nhận trong kỳ và xem các khoản đã phân bổ. Hiện KPI **Tiền chưa phân bổ** từ cùng sổ phân bổ, kèm chi tiết nguồn thu, chuyển dư và các khoản đã cấp. Cho phân phần còn lại vào danh mục hoặc quỹ. Âm thì hiện thiếu nguồn và đánh dấu dòng làm vượt. |
| **Trích quỹ trước** (Pay yourself first) | Chọn nhiều quỹ, số trích mỗi quỹ, sắp xếp thứ tự bằng **Lên / Xuống**. Xem phần đã cấp và phần còn đề xuất. Phân lần lượt tới số tiền nguồn còn lại. Nếu hết nguồn, dòng tiếp theo hiện phần còn thiếu và mức có thể trích. Cho cập nhật mức trích trước khi áp dụng. |
| **Quỹ theo kỳ** (Sinking funds) | Chọn quỹ và hạn, hiển thị số còn cần, số kỳ còn lại và mốc từng kỳ. Số mỗi kỳ = phần nguyên làm tròn xuống của số còn cần chia số kỳ, phần dư dồn vào kỳ cuối. Ví dụ còn ¥10.001 trong 3 kỳ thì ¥3.333, ¥3.333, ¥3.335. Nếu chưa có hạn, yêu cầu đặt hạn để chia kỳ. Nếu hết hạn, hiện số còn thiếu và cho đổi hạn hoặc nạp thủ công. |
| **50/30/20** | Ba nhóm **Thiết yếu**, **Linh hoạt**, **Tiết kiệm và trả nợ**, có nhãn mô tả và tỷ lệ chỉnh được, tổng 100%. Gán danh mục/quỹ vào các nhóm, chọn cơ sở **Lương thực nhận đã ghi** và hiển thị số tiền trước khi phân. Nếu mới có lương kế hoạch, hiển thị số thử có nhãn **Dự kiến từ lương chưa nhận** và phân biệt với cơ sở thực nhận dùng khi áp dụng. Tính theo số nguyên, dồn phần dư làm tròn vào nhóm cuối theo D3. |
| **Kakeibo** | Hiện số thu, số chi và số đã giữ trong kỳ cùng bốn câu hỏi về tiền có, tiền muốn để dành, đã dùng vào đâu và thay đổi muốn thử. Cho ghi chú cuối kỳ, lưu nháp hoặc lưu ghi chú. Mở chi tiết giao dịch từ số liệu. Ghi chú không tạo phân bổ. |

Sau **Xem trước thay đổi**, hiện số tiền chưa phân bổ trước/sau, cùng một dòng cho mỗi danh mục hoặc quỹ được tác động, tên mẫu đóng góp đề xuất, nguồn tiền và chênh lệch. Khi hai mẫu đề xuất hai giá trị khác nhau cho cùng hạn mức hoặc hai khoản giữ trùng nhau, đặt cạnh nhau và yêu cầu chọn giá trị áp dụng. Cho một mức chung khi các mẫu đồng ý. Nếu một khoản đã giữ, hiện phần đã giữ và chỉ đề xuất chênh lệch nếu người dùng chọn. Mỗi đồng yên chỉ xuất một lần khỏi nguồn chưa phân bổ và mỗi khoản giữ chỉ có một bản ghi. **Áp dụng** mở xác nhận phạm vi, rồi áp dụng đúng bản xem trước. Khi nguồn hoặc kỳ đổi, làm mới và xác nhận lại. Nút gửi lại dùng cùng thao tác để tránh cấp trùng.

| Trạng thái | Hành vi |
| --- | --- |
| Chưa cấu hình / thiếu nguồn thu | Hiện trạng thái và liên kết tới số thu thực tế hoặc kỳ cần thiết lập, giữ bản nháp. |
| Chưa có quỹ / chưa có hạn | Gợi ý tạo quỹ hoặc đặt hạn, quay lại đúng bước sau khi lưu. |
| Tỷ lệ chưa đủ / vượt 100% | Hiện tổng và lỗi cạnh nhóm tỷ lệ. |
| Dòng đề xuất xung đột / vượt nguồn | Giải quyết từng dòng trước khi áp dụng, hiện số tiền còn thiếu ở tổng. |
| Đã áp dụng / không có thay đổi | Hiện nút về ngân sách của kỳ và lịch sử tương ứng. |
| Đang tải / lưu lỗi / số liệu đã đổi | Giữ cấu hình và hiển thị xem trước mới hoặc cho thử lại. |

## Kiểm tra bàn giao

- Lịch ngày 31 qua tháng Hai có mốc đúng, chỉnh một lần không sửa các lần khác, chạy sinh lại chỉ có một khoản cho mỗi lần. Lương chưa xác nhận có nhãn và vắng khỏi dự báo.
- Cùng một khoản trả thẻ xuất một lần ở dòng tiền, mua tính ngày mua, trả một phần chỉ để lại phần nghĩa vụ chưa trả. Khớp hai lần bấm giữ một liên kết, bỏ khớp hiện lại khoản theo đúng ngày/trạng thái.
- Quỹ góp, rút, chuyển dư và dùng tiền đã giữ cho cùng một khoản hiển thị số giữ và số dự báo nhất quán. Dự báo mặc định và 0 ngày mở rộng đều có ngày lương kế, còn KPI tiền còn dùng loại đúng ngày đó.
- Đóng mô phỏng giữ nguyên dữ liệu. Xác nhận khoản thẻ dùng ngày mua để xét ngân sách và ngày trích để dự báo. Hai mẫu tác động một danh mục chỉ áp dụng một giá trị đã chọn. Ví dụ chia ¥10.001 trong 3 kỳ tạo đúng tổng.

## Điểm nghiệp vụ cần chốt khi triển khai

- Cách xác định một khoản trả thẻ thuộc kỳ nào khi trả sớm hoặc trả một lần cho nhiều kỳ, và cách cơ cấu kế hoạch phần còn lại trong khi D7 dùng liên kết khớp một–một. Đề xuất cho chủ sở hữu gán số đã trả ở chi tiết kỳ sao kê, đồng thời giữ một nghĩa vụ dự báo còn lại cho mỗi kỳ.
- Nguồn dữ liệu chuẩn để bao quát lương thực nhận của kỳ và cách đánh dấu số lương thực tế khi một người có nhiều lịch. Đề xuất dùng các giao dịch lương đã ghi hoặc khớp do chủ sở hữu chọn, hiển thị rõ bộ lọc.
- Quy tắc ghi nhận mốc dự kiến của khoản mua thẻ tương lai khi kỳ sao kê được sửa. Đề xuất xem trước lại theo lịch mới, giữ liên kết của khoản mua với nghĩa vụ trả thẻ và không thêm dòng ra thứ hai.
