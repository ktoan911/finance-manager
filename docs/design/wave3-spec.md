# Sổ Tiền · Đợt 3 · Phân tích, nhập liệu và sao lưu

Dùng lưới 1440/390 px, các token, thẻ, bảng, ngăn bên và thanh điều hướng đã có trong [đặc tả Đợt 1](design-spec.md). Quy tắc số liệu theo [quyết định D3–D8, D4a và D6a](../decisions.md). Văn bản màn hình và phản hồi ở [Nội dung tiếng Việt Đợt 3](copy-vi-wave3.md). Ví dụ dùng tiền nguyên yên, ngày Tokyo và dữ liệu hư cấu.

| Điểm vào | Màn hình hoặc thao tác |
| --- | --- |
| Báo cáo | Tổng hợp → chọn thước đo, thời gian và mốc so sánh → mở nhóm khoản, cửa hàng hoặc danh mục → giao dịch gốc. |
| Giao dịch | **Nhập CSV**, **Xuất CSV**; trong chi tiết có **Ghi hoàn tiền**, **Chi hộ**, **Chia tiền**, **Liên kết khoản nhận lại**. |
| Tài khoản | **Đối soát** theo tài khoản và ngày. Kết quả nhập CSV liên kết tới màn này với đúng tài khoản và khoảng ngày. |
| Cài đặt | Trong Danh mục có **Quy tắc gợi ý**. Trong Ngân sách có **Cảnh báo theo ngưỡng**. Trong Dữ liệu có **Sao lưu và khôi phục**. |

Danh sách, biểu mẫu và bộ lọc giữ vị trí khi tải. Khi có lỗi, hiển thị lý do sát trường hoặc dòng và đặt focus theo [quy tắc Đợt 1](typography-layout.md). Các bước xác nhận tách biệt với bản xem trước. Quay lại từ chi tiết giữ bộ lọc và vị trí cuộn. Trạng thái lỗi, nghi trùng, chênh lệch và thiếu dữ liệu luôn có nhãn chữ ngoài ký hiệu hoặc màu.

## 1. Báo cáo so sánh

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Báo cáo                                                       |
|             | [Kỳ lương v] [<] 25/11–24/12 [>] [Bộ lọc]                      |
|             | [Kỳ trước cùng mốc v] [Biến động trong ví | Phần tôi thực sự chịu]|
|             | Đến 13/12 · So 25/10–12/11                                    |
|             | [Kỳ này] [Kỳ so sánh] [Chênh lệch]                             |
|             | [Biểu đồ cặp thanh, đường 0]         [Bốn nhóm khoản chi]      |
|             | [Xem bảng số liệu]                   Cố định        [Xem >]  |
|             | [Theo cửa hàng] [Theo danh mục]       Thiết yếu      [Xem >]  |
|             | Tên | Số lần mua | Chi trung bình | Tổng chi | [Giao dịch]     |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| Báo cáo                 [Bộ lọc]    |
| [Kỳ lương v]                        |
| [<] 25/11–24/12 [>]                |
| [Kỳ trước cùng mốc v]               |
| [Biến động trong ví v]              |
| Đến 13/12 · So 25/10–12/11          |
| Kỳ này · Kỳ so sánh · Chênh lệch    |
| [Biểu đồ] [Xem bảng số liệu]        |
| [Nhóm khoản chi v]                  |
| [Theo cửa hàng] [Theo danh mục]     |
| Quán cơm A · 4 lần · ¥1.200 / lần  |
| Tổng ¥4.800 · [Xem giao dịch]       |
| Điều hướng dưới                    |
+-------------------------------------+
```

1. Bộ lọc thời gian ở hàng dưới tiêu đề, hỗ trợ **Tuần / Kỳ lương / Tháng / Quý / Năm**, nút trước/sau và hai đầu khoảng. Tuần bắt đầu thứ Hai, ngày tháng theo Tokyo, khoảng nửa mở. Mặc định đơn vị theo D4a nếu URL chưa chọn. Bộ lọc thêm tài khoản, danh mục, cửa hàng hoặc nhóm khoản, hiển thị tóm tắt và nút xóa.
2. **Kỳ trước cùng mốc** lấy đúng cùng số ngày tính từ đầu kỳ khi kỳ đang dở. Ví dụ đã có 19 ngày từ 25/11 tới hết 13/12 thì so với 19 ngày từ 25/10 tới hết 12/11. Giới hạn ở cuối kỳ đối chiếu khi kỳ đó ngắn hơn và ghi hai khoảng thực dùng. Kỳ đã hoàn tất mặc định so trọn kỳ trước, ghi độ dài mỗi khoảng nếu khác. Có kỳ chuyển tiếp thì dùng mốc lưu. **Trung bình các kỳ đã hoàn tất** mặc định lấy tối đa 3 kỳ trước đã hoàn tất cùng đơn vị, đủ dữ liệu theo bộ lọc. Cho chọn số kỳ 1–12 và xem danh sách kỳ thực dùng. Kỳ đã có dữ liệu hợp lệ với giá trị ¥0 tính vào trung bình. Kỳ thiếu dữ liệu hiển thị trong danh sách với lý do loại. Khi kỳ hiện tại đang dở, nhãn nêu rõ đang đối chiếu kỳ dở với **trung bình trọn kỳ**, cùng ngày đã qua và số kỳ mẫu. Trung bình tính trước khi làm tròn, hiển thị làm tròn đến yên với chú thích ở [nội dung tiếng Việt](copy-vi-wave3.md).
3. **Biến động trong ví** là luồng tiền thực tế theo ngày giao dịch trên tài khoản thanh khoản đã chọn, giữ dấu vào/ra. Mặc định dùng phạm vi thanh khoản D7. Khoản mua bằng thẻ phản ánh vào ví khi trả thẻ; chuyển giữa hai tài khoản cùng phạm vi có tác động ròng 0, nếu lọc một bên thì hiện tác động của bên đó. Hiện riêng **Tiền vào**, **Tiền ra** và **Thay đổi ròng**. **Phần tôi thực sự chịu** phân tích chi phí thuộc chủ sở hữu theo ngày mua gốc, gồm cả mua bằng thẻ. Cho xem giao dịch gốc, phần của mình, hoàn tiền áp vào phần của mình và khoản nhận lại của người khác. Hạn mức Đợt 1 vẫn theo D5/D6. Với một khoản trả thẻ gồm nhiều danh mục, báo cáo ví gắn nhãn **Trả thẻ** và mở kỳ sao kê thay vì gán toàn bộ tiền cho một cửa hàng.
4. Nhóm **Cố định / Thiết yếu / Linh hoạt / Một lần** dùng nhãn trên dòng chi. Danh mục có nhóm mặc định, chỉnh lại được ở dòng tách. Mỗi dòng thuộc một nhóm, dòng chưa gán có **Chưa phân nhóm** riêng để tổng không hụt. Hoàn tiền và tiền nhận lại mở được nguồn và kế thừa nhóm ở phần được liên kết. Ở thước đo Biến động trong ví, hiện các dòng ghi sổ có nguồn nhóm rõ và nhóm riêng cho dòng chưa quy được như trả thẻ, tránh phân nhóm đoán.
5. Bảng **Theo cửa hàng / Theo danh mục** mặc định theo **Phần tôi thực sự chịu**. Nếu đang xem ví, tài khoản/cửa hàng có nguồn trực tiếp vẫn mở được và ghi chú khoản trả thẻ chưa quy theo từng cửa hàng. Bấm tiêu đề để sắp xếp theo tên, số lần mua, chi trung bình hoặc tổng chi. **Số lần mua** là số giao dịch mua khác nhau có ít nhất một dòng thuộc hàng đang xem. Giao dịch tách hai dòng cùng danh mục chỉ đếm một lần trong danh mục, tách sang hai danh mục có thể xuất hiện ở cả hai hàng. Tổng số lần ở đầu bảng tính riêng trên giao dịch mua khác nhau. **Tổng chi** là tổng số tiền thuộc thước đo của hàng. **Chi trung bình mỗi lần** = tổng chi / số lần mua, hiện **—** khi số lần mua bằng 0. Hoàn tiền bấm về giao dịch gốc, khoản chưa rõ cửa hàng hiển thị **Chưa ghi cửa hàng**.
6. Bấm số hoặc thanh của một kỳ mở danh sách giao dịch đúng thước đo, khoảng, nhóm, cửa hàng hoặc danh mục. Với trung bình, mở danh sách các kỳ góp vào trung bình rồi chọn kỳ cần xem. Giữ đơn vị, ngày neo, so sánh, thước đo, bộ lọc và trạng thái sắp xếp trên URL. Quay lại khôi phục focus và vị trí cuộn. Dùng biểu đồ, chú giải, bảng và màu sẵn có, có nhãn chữ cho thiếu dữ liệu và chênh lệch.

| Trạng thái | Hành vi |
| --- | --- |
| Chưa có dữ liệu kỳ này / kỳ trước | Giữ mốc hai khoảng, để số thiếu là **—**, đề nghị xem khoảng khác hoặc nhập giao dịch. |
| Không đủ kỳ hoàn tất | Hiện số kỳ thực dùng hoặc ghi chưa có kỳ đủ dữ liệu. Link mở danh sách kỳ bị loại. |
| Kỳ đối chiếu bằng 0 | Hiện chênh lệch tiền và ghi **Không có mẫu số để tính tỷ lệ**. |
| Hoàn tiền ròng hoặc số âm | Giữ dấu và đường 0 trên biểu đồ. Nếu là tiền về ví, không diễn giải thành chi phí âm của chủ sở hữu nếu liên kết hoàn thuộc phần người khác. |
| Chưa phân nhóm hoặc lọc rỗng | Giữ dòng chưa phân nhóm hoặc cho xóa bộ lọc. |
| Đang tải / lỗi báo cáo | Giữ tiêu đề, bộ lọc và cấu trúc thẻ. Cho thử lại hoặc mở bảng nếu chỉ phần biểu đồ lỗi. |

## 2. Nhập CSV

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Giao dịch / Nhập CSV                                          |
|             | [1. Chọn tệp] [2. Ánh xạ cột] [3. Kiểm tra] [4. Xác nhận]     |
|             | Tệp [Chọn tệp CSV] [Mã hóa v] [Dấu phân cách v]                |
|             | [Tài khoản mặc định v] [Định dạng ngày v]                      |
|             | Dữ liệu gốc       | Cột trong Sổ Tiền       | Giá trị mẫu      |
|             | posting_date      | [Ngày giao dịch v]      | 13/12/2026       |
|             | debit, credit     | [Tiền ra v] [Tiền vào v] | ¥1.200           |
|             | [2 lỗi] [1 nghi trùng] [Xem tất cả]           [Quay lại] [Tiếp] |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Nhập CSV                 |
| Bước 2/4 · Ánh xạ cột               |
| sao-ke-mau.csv · UTF-8              |
| [Đổi tệp] [Mã hóa]                  |
| [Tài khoản mặc định] [Định dạng ngày]|
| posting_date                        |
| [Ngày giao dịch v] · 13/12/2026     |
| debit · [Tiền ra v]                  |
| credit · [Tiền vào v]                |
| [Xem cột khác v]                     |
| 2 lỗi · 1 nghi trùng                 |
| [Quay lại] [Tiếp tục]                |
+-------------------------------------+

1440 px · xem trước                        390 px · xem trước
+---------------------------------------+ +------------------------------------+
| Kiểm tra · [Lỗi] [Nghi trùng] [Hợp lệ]| | Bước 3/4 · Kiểm tra               |
| Dòng | Ngày | Tài khoản | Tiền | Lỗi | | [Lỗi (2)] [Nghi trùng (1)]        |
| 7    |  —   | Ngân hàng | ¥1.200    | | Dòng 7 · Ngày chưa hợp lệ         |
|      | [Sửa ngày] [Bỏ qua dòng]      | | [Sửa ngày] [Bỏ qua dòng]          |
| 9    | 13/12 | Ngân hàng | ¥1.200   | | Dòng 9 · Có thể trùng · [So sánh] |
|      | [So sánh] [Giữ cả hai] [Bỏ qua]| | [Giữ cả hai] [Bỏ qua dòng]        |
| [Tóm tắt nhập]        [Xác nhận nhập]| | [Tóm tắt] [Xác nhận nhập]          |
+---------------------------------------+ +------------------------------------+
```

| Bước | Tương tác và điều kiện chuyển tiếp |
| --- | --- |
| **1. Chọn tệp** | Chọn tệp hoặc kéo thả, luôn có nút cho bàn phím/mobile. Hỗ trợ UTF-8, UTF-8 có BOM và Shift-JIS/CP932. Mặc định **Tự nhận dạng**, hiện mã hóa, dấu phân cách nếu có và vài dòng đọc được. Có thể chọn lại khi chữ lỗi. Tệp rỗng, hỏng, sai định dạng hoặc vượt giới hạn được báo trong bước này. |
| **2. Ánh xạ cột** | Cột nghiệp vụ bắt buộc: **Ngày giao dịch**, **Tài khoản** (từ cột hoặc mặc định), **Số tiền** có dấu hoặc cặp **Tiền vào / Tiền ra**. Chọn quy ước dấu của nguồn và xem mẫu tích cực/tiêu cực được chuẩn hóa theo D5. Ánh xạ tùy chọn: **Loại giao dịch**, **Danh mục**, **Cửa hàng**, **Ghi chú**, **Mã giao dịch ngoài**, **Tài khoản chuyển đến** nếu tạo chuyển nội bộ. Hiện lỗi khi gán thiếu, gán trùng hoặc quy ước ngày mơ hồ. Hiện trước giá trị đọc được như ngày Tokyo, số tiền nguyên yên, loại, tài khoản và danh mục. Người dùng xác nhận danh mục gợi ý hoặc chọn lại. |
| **3. Kiểm tra** | Nhóm **Hợp lệ**, **Có lỗi**, **Có thể trùng**, **Đã có**, **Bỏ qua**. Mỗi hàng giữ số thứ tự trong tệp, có trường lỗi, giá trị gốc, giá trị dự kiến và hành động. Cho sửa bản nhập nháp hoặc bỏ qua có chủ ý. Hai dòng của cùng một chuyển khoản chỉ được gộp khi có định danh hoặc chủ sở hữu xác nhận hai phía, xem tiền nguồn/đích trước khi ghi. Một dòng không rõ đối ứng cần xử lý trước khi nhập như chuyển khoản. |
| **4. Xác nhận và kết quả** | Hiện số dòng sẽ nhập, số bỏ qua và lý do, theo tài khoản/ngày, tổng thu/chi/chuyển và phạm vi ảnh hưởng. Tại thời điểm ghi, kiểm tra lại quyền, tài khoản, danh mục, nghiệp vụ D5 và dữ liệu trùng. Xác nhận thao tác idempotent, gửi lại cùng khóa trả kết quả cũ. Khi dữ liệu đổi làm dòng không còn hợp lệ, quay lại bước kiểm tra với lỗi cụ thể trước khi ghi; không ghi một phần của tập dòng đã xác nhận. Kết quả có mã lần nhập, số dòng đã ghi, bỏ qua và liên kết **Xem giao dịch đã nhập** / **Đối soát tài khoản**. |

**Chống trùng.** Ưu tiên mã giao dịch ngoài trong phạm vi nguồn và tài khoản phù hợp. Nếu trùng mã và chi tiết khớp, xếp **Đã có**. Nếu cùng mã nhưng dữ liệu khác, khóa dòng và yêu cầu xem đối chiếu. Khi thiếu mã ngoài, dùng dấu vân tay từ các trường đã chuẩn hóa để **gợi ý**, kể cả giữa hai dòng trong tệp. Cho xem song song hai khoản với số dòng, ngày, tài khoản, số tiền và nội dung. Người dùng có thể **Giữ cả hai** cho hai khoản mua giống nhau hợp lệ hoặc **Bỏ qua dòng**. Số giữ/bỏ được ghi rõ khi xác nhận.

**Hoàn tất và lỗi.** Đang đọc, đang kiểm tra hoặc nhập thì cập nhật vùng trạng thái, giữ bước hiện tại. Quay lại giữ ánh xạ và thay đổi nháp. Đổi tệp sau khi đã sửa nháp mở xác nhận bỏ phần nhập dở. Cột không hiểu được có thể đổi mã hóa/ánh xạ. Ngày thiếu hoặc không phân biệt được thứ tự ngày/tháng, tiền không nguyên yên, tài khoản/danh mục bị lưu trữ, dòng gãy cấu trúc đều có lỗi theo dòng. Không thể xác nhận khi còn dòng lỗi hoặc nghi trùng chưa quyết định trong tập sẽ nhập. Nếu tất cả dòng đều bỏ qua, hiện **Không còn dòng để nhập** và nút về Giao dịch.

## 3. Đối soát theo tài khoản và ngày

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Tài khoản / Đối soát                         [Xem lần nhập]   |
|             | [Ngân hàng chính v] [Từ ngày] [Đến ngày]                       |
|             | [Số dư đầu sao kê] [Số dư cuối sao kê]             [So sánh]  |
|             | [Số dư sổ] [Số dư sao kê] [Chênh lệch]                         |
|             | Ngày | Đầu ngày | Vào | Ra | Cuối ngày | Đối chiếu / Cần xem   |
|             | 13/12        ¥90.000   ¥0  ¥1.200     ¥88.800   [Xem dòng]   |
|             | [Thiếu trong sổ] [Chỉ có trong sổ] [Số tiền khác]              |
|             | [Ghi nhận đã đối soát]                                          |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Đối soát                 |
| [Tài khoản v] [Từ ngày] [Đến ngày]  |
| [Số dư đầu] [Số dư cuối] [So sánh]  |
| Số dư sổ                   ¥88.800 |
| Số dư sao kê                ¥90.000 |
| Chênh lệch                  −¥1.200 |
| [13/12 · Cần xem v]                 |
| [Thiếu trong sổ] [Chỉ có trong sổ]  |
| [Xem giao dịch] [Mở lần nhập]       |
| [Ghi nhận đã đối soát]              |
+-------------------------------------+
```

Chọn một tài khoản, phạm vi ngày và số dư theo sao kê hoặc dùng số đọc từ bản nhập có cột số dư, hiện nguồn lấy số. Chênh lệch = **Số dư sổ cuối ngày − Số dư sao kê cuối ngày**, chuẩn hóa dấu theo loại tài khoản. Với thẻ cho nhập **Dư nợ theo sao kê** dương và đổi về quy ước số dư khi tính, ghi rõ dư nợ/số dư có. Soát theo ngày bằng số đầu, vào, ra, cuối ngày và chênh khi có số nguồn tương ứng. Nếu sao kê chỉ cho tổng cuối kỳ, giữ khả năng xem dòng theo từng ngày nhưng ghi **Chưa có số dư sao kê theo ngày**.

Khi có dữ liệu theo dòng, ghép xem song song theo mã ngoài hoặc nguồn nhập; trường hợp trùng dấu vân tay chỉ là gợi ý. Mở **Thiếu trong sổ**, **Chỉ có trong sổ**, **Số tiền khác**, **Ngày khác**, **Chưa đối chiếu** rồi đi tới giao dịch hoặc dòng tệp. **Thêm giao dịch** và **Điều chỉnh số dư** mở biểu mẫu Đợt 1, chủ sở hữu xem và lưu riêng. **Ghi nhận đã đối soát** có bản xem trước tài khoản, khoảng ngày, số dư chốt và chênh. Chênh bằng 0 và chưa còn mục cần xem thì ghi **Đã đối soát**. Có chênh thì cho lưu **Cần xem lại** kèm ghi chú, giữ dấu vết ngày và số. Nếu giao dịch liên quan thay đổi sau đó, hiện **Đã đổi sau đối soát** và mở bản so sánh mới.

Trạng thái: chưa chọn tài khoản/nguồn, chưa có số sao kê, khoảng không hợp lệ, chênh số dư đầu, không có dòng cần xem, chưa đủ dữ liệu, đã đối soát, cần xem lại, dữ liệu đổi, tải lỗi. Mọi kết quả CSV điều hướng bằng tài khoản và ngày đã nhập.

## 4. Hoàn tiền, chi hộ, chia tiền và nhận lại

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Giao dịch / Quán cơm A                                       |
|             | 13/12 · ¥6.000 · Tiền mặt                                    |
|             | [Ghi hoàn tiền] [Chi hộ] [Chia tiền] [Liên kết khoản nhận lại]|
|             | Biến động trong ví    −¥6.000    Phần tôi thực sự chịu ¥3.000 |
|             | Người             | Phải trả | Đã nhận | Còn cần nhận          |
|             | Bạn A             | ¥2.000   | ¥1.000  | ¥1.000               |
|             | Bạn B             | ¥1.000   | ¥1.000  | ¥0                   |
|             | Khoản liên quan · Hoàn tiền / Nhận lại · [Xem giao dịch]      |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Quán cơm A               |
| 13/12 · Tiền mặt           ¥6.000   |
| Biến động trong ví        −¥6.000   |
| Phần tôi thực sự chịu      ¥3.000   |
| [Ghi hoàn] [Chi hộ] [Chia tiền]      |
| Bạn A · Còn cần nhận       ¥1.000   |
| Bạn B · Đã nhận            ¥1.000   |
| [Liên kết khoản nhận lại]           |
| [Khoản liên quan v]                 |
+-------------------------------------+

1440 px · ngăn bên                       390 px · toàn màn hình
+-------------------------------------+ +------------------------------------+
| {Hoàn / Chi hộ / Chia / Nhận lại}   | | [Quay lại] {Tên thao tác}          |
| Giao dịch gốc · 13/12 · ¥6.000      | | Giao dịch gốc · ¥6.000            |
| [Ngày] [Tài khoản] [Số tiền]        | | [Ngày] [Tài khoản] [Số tiền]       |
| [Dòng gốc / Người]                 | | [Dòng gốc / Người]                |
| [Bằng nhau / Theo số tiền]           | | [Bằng nhau / Theo số tiền]          |
| [Phần tôi] [Thêm người]              | | [Phần tôi] [Thêm người]             |
| [Tạo khoản nhận / Chọn có sẵn]       | | [Chọn giao dịch có sẵn]             |
| [Xem trước] [Xác nhận]              | | [Xem trước] [Xác nhận]              |
+-------------------------------------+ +------------------------------------+
```

- **Ghi hoàn tiền** mở form hoàn tiền D5 với giao dịch gốc, ngày nhận, tài khoản nhận, số tiền và danh mục theo dòng được hoàn. Cho hoàn từng phần nhiều lần. Hiện số đã hoàn, phần còn có thể hoàn và danh mục. Hoàn từ cửa hàng giảm phần của người dùng theo phần gốc được hoàn và giảm nghĩa vụ của người tham gia nếu phân vào phần của họ. Nếu người đó đã thanh toán, xem trước số phải trả lại họ và giữ khoản cần xử lý riêng, tránh diễn giải thành nhận lại thêm. Hoàn chưa rõ giao dịch gốc vẫn có thể lưu, hiện **Chưa liên kết giao dịch gốc** và thao tác đối chiếu.
- **Chi hộ** nhập người phải hoàn lại (tên ngắn tùy ý), số chi hộ và phần mình chịu nếu có. **Chia tiền** cho nhập phần mình và từng người bằng số tiền, hoặc chia đều theo người và xem số phần nguyên. Dồn phần dư làm tròn vào người cuối theo thứ tự đã xem trước, cho sửa tay trước khi xác nhận. Tổng phần của mọi người phải bằng số dòng chi được chia. Hiện riêng phần của mình, đã nhận và còn chờ. Sửa chia tiền đã có khoản nhận lại cần xem trước ảnh hưởng lên từng người, giữ liên kết hiện có nếu vẫn hợp lệ.
- **Liên kết khoản nhận lại** chọn người và một hoặc nhiều phần từ các khoản chi gốc. Chọn giao dịch thu có sẵn hoặc ghi mới, nhập ngày nhận tiền, tài khoản, số tiền và các dòng liên kết. Hiện số chưa phân liên kết và số còn cần nhận của từng người. Cho nhận từng phần, không dùng lại cùng số tiền thu cho nhiều liên kết vượt số gốc. Khoản thu do người khác hoàn lại giữ nguyên tác động tiền vào ví, tách khỏi thu nhập thực và phần chi phí của mình trong báo cáo. Hủy liên kết có xác nhận, bản ghi tiền vẫn tồn tại và số còn cần nhận được tính lại.
- **Biến động trong ví** hiển thị chi lúc tiền rời ví và tiền nhận lúc nhận theo ngày thực tế. **Phần tôi thực sự chịu** hiển thị phần chủ sở hữu đã chịu sau hoàn tiền thuộc phần mình, gắn ngày và danh mục mua gốc, kèm dấu vết số liệu được cập nhật khi khoản hoàn được liên kết sau đó. Khoản thu trả hộ hoàn nghĩa vụ chờ nhận, không làm giảm phần mình lần thứ hai. Ví dụ chi tiền mặt ¥6.000, phần mình ¥3.000 và hai người nợ ¥3.000. Sau khi nhận ¥2.000, biến động ròng của bộ giao dịch là −¥4.000, phần mình là ¥3.000 và còn cần nhận ¥1.000. Báo cáo D5 của Đợt 1 vẫn hiện theo định nghĩa riêng của ngân sách.

| Trạng thái | Hành vi |
| --- | --- |
| Chưa có giao dịch gốc / chưa liên kết | Mời chọn giao dịch và hiển thị số nào chưa thể quy về chi phí gốc. |
| Còn phải nhận / đã nhận đủ / nhận một phần | Hiện số theo người, mốc và liên kết. |
| Số chia lệch tổng / hoàn quá mức / liên kết quá số | Hiện phần chênh hoặc mức tối đa, chưa xác nhận được. |
| Khoản gốc bị sửa/xóa hoặc từng kỳ đã chốt | Xem tác động trước khi lưu, cập nhật liên kết hợp lệ và cờ xem lại nếu áp dụng D6. |
| Đang ghi / lỗi / dữ liệu đổi | Giữ bản nhập, kiểm tra lại số còn, báo lỗi sát trường, cho thử lại với cùng thao tác. |

## 5. Quy tắc gợi ý và cảnh báo

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Cài đặt / Danh mục và cảnh báo                [+ Thêm quy tắc]|
|             | [Quy tắc gợi ý] [Cảnh báo theo ngưỡng]                          |
|             | Ưu tiên | Tên chứa      | Danh mục     | Trạng thái | [Sửa]    |
|             | 1       | Quán cơm A    | Ăn ngoài     | Đang bật  | [Lên/Xuống]|
|             | [Thử với tên giao dịch]  Kết quả · Ăn ngoài · Quy tắc số 1     |
|             | [Danh mục] [Kỳ] [Ngưỡng % / JPY] [Bật] [Lưu cảnh báo]         |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Danh mục và cảnh báo    |
| [Quy tắc gợi ý] [Cảnh báo]          |
| [+ Thêm quy tắc]                     |
| Quán cơm A → Ăn ngoài · Đang bật    |
| [Sửa] [Lên] [Xuống]                  |
| [Thử với tên giao dịch]              |
|-------------------------------------|
| [+ Thêm cảnh báo]                    |
| [Danh mục] [Kỳ] [Ngưỡng % / JPY]    |
| [Bật] [Lưu cảnh báo]                 |
+-------------------------------------+
```

- **Quy tắc gợi ý** áp dụng lúc nhập tay và bước xem trước CSV. Chọn **Tên chứa** hoặc **Tên khớp chính xác**, cụm chữ và danh mục đang dùng. So sau khi chuẩn hóa Unicode, bỏ khoảng trắng thừa và bỏ khác biệt chữ hoa/thường, giữ dấu tiếng Việt. Ưu tiên từ trên xuống, nút **Lên / Xuống** thao tác được bằng bàn phím. Dòng thử hiển thị quy tắc thắng và danh mục gợi ý. Tại form, ghi **Gợi ý theo quy tắc {tên}**, cho **Dùng danh mục này** và ghi đè bằng tay. Quy tắc mới áp dụng khi gợi ý tiếp theo, các giao dịch đã lưu chỉ đổi khi chủ sở hữu sửa. Nếu danh mục bị lưu trữ, vô hiệu gợi ý liên quan và cho chọn lại danh mục.
- **Cảnh báo theo ngưỡng** chọn danh mục hoặc tổng ngân sách, kỳ ngân sách theo chế độ D4a, loại ngưỡng **Tỷ lệ đã chi** hoặc **Số tiền đã chi** và giá trị. Tỷ lệ dựa trên hạn mức sau điều chỉnh dương, số tiền dùng số chi ròng. Xem trước ví dụ **Ăn ngoài đã chi ¥24.000 / ¥30.000, đạt ngưỡng 80%**. Màn Tổng quan và Ngân sách hiển thị cảnh báo trong ứng dụng, liên kết đúng kỳ/danh mục, ghi thời điểm và mức hiện tại. Một cảnh báo hiển thị theo ngưỡng và kỳ, cập nhật khi số liệu đổi. Ngưỡng chưa đạt, đã đạt và đã vượt đều có nhãn chữ. Với hạn mức bằng 0 hoặc âm, ngưỡng theo tỷ lệ không đủ cơ sở để tính, hiện lý do và đề nghị chọn ngưỡng tiền. Tắt quy tắc hoặc cảnh báo giữ được cấu hình đã nhập.

Trạng thái: danh sách trống, không khớp khi thử, nhiều quy tắc cùng khớp, quy tắc đã tắt, danh mục đã lưu trữ, giá trị ngưỡng sai, đang lưu, đã lưu, lỗi tải/lưu. Xóa cấu hình có xác nhận và nêu phạm vi ảnh hưởng.

## 6. Xuất CSV, sao lưu và khôi phục

```text
1440 px · xuất CSV                       390 px · xuất CSV
+-------------------------------------+ +------------------------------------+
| Xuất CSV theo bộ lọc                | | [Quay lại] Xuất CSV               |
| 25/11–24/12 · Ngân hàng chính       | | 25/11–24/12 · Ngân hàng chính     |
| 18 giao dịch · [Xem cột xuất]        | | 18 giao dịch                     |
| [Định dạng UTF-8 / UTF-8 có BOM]     | | [UTF-8 / UTF-8 có BOM]           |
| [Hủy] [Tải CSV]                      | | [Tải CSV]                        |
+-------------------------------------+ +------------------------------------+

1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Cài đặt / Dữ liệu                                              |
|             | Sao lưu JSON                        Khôi phục từ tệp           |
|             | [Tải bản sao lưu]                    [Chọn tệp JSON]           |
|             |                                      Kiểm tra phiên bản        |
|             | Xem trước khôi phục · Cũ → Mới · Có thể thay thế               |
|             | Tài khoản | Giao dịch | Kỳ / Phân bổ | Quỹ | Kế hoạch          |
|             | Danh sách vấn đề / Mốc dữ liệu / Phiên bản                    |
|             | [Tải bản sao hiện tại]                   [Tiếp tục xác nhận]   |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Dữ liệu                 |
| Sao lưu JSON [Tải bản sao lưu]      |
| Khôi phục từ tệp [Chọn tệp JSON]    |
| Tệp đã chọn · Phiên bản {x}         |
| [Vấn đề (n) v]                      |
| Xem trước · Cũ → Mới                 |
| [Tài khoản] [Giao dịch] [Kỳ]        |
| [Quỹ] [Kế hoạch]                     |
| [Tải bản sao hiện tại]               |
| [Tiếp tục xác nhận]                  |
+-------------------------------------+
```

- **Xuất CSV** từ Giao dịch mang theo bộ lọc đang áp dụng (khoảng ngày, tài khoản, danh mục, loại), ghi số dòng và vị trí lấy dữ liệu. Hộp xem trước nêu danh sách cột gồm ngày nghiệp vụ, loại, tài khoản, danh mục, số tiền, nội dung, mã liên kết nếu có. Nếu có dòng tách, ghi cách biểu diễn bằng mã giao dịch và các dòng tách để số tiền có thể đối chiếu. Tùy chọn UTF-8 hoặc UTF-8 có BOM. Xuất chính dữ liệu đã lọc, không giới hạn ở trang đang xem. Khi không có kết quả, giải thích và trở về bộ lọc. Dữ liệu văn bản được xuất an toàn cho bảng tính theo định dạng đã chọn.
- **Tải bản sao lưu** JSON có phiên bản lược đồ, thời điểm tạo và bộ dữ liệu ứng dụng của chủ sở hữu. Hiện rõ đây là tệp chứa thông tin tài chính. Xem trước loại dữ liệu trong tệp, gồm tài khoản kể cả đã lưu trữ, giao dịch, phân bổ và lịch sử, kỳ đã chốt, kế hoạch, quỹ, quy tắc và cài đặt nghiệp vụ. Thông tin bí mật, xác thực và phiên đăng nhập ở ngoài phạm vi bản sao. Việc tải cần kiểm quyền theo D8.
- **Khôi phục từ tệp** chọn JSON → đọc và kiểm lược đồ, phiên bản, ràng buộc dữ liệu và tham chiếu → xem trước → xác nhận → đối chiếu. Nếu tệp lỗi, nêu lỗi dữ liệu với mục liên quan và giữ khả năng đổi tệp. Với phiên bản chưa tương thích, ghi phiên bản tệp và phiên bản hoặc dải hỗ trợ, dừng trước xác nhận. Nếu có hỗ trợ chuyển phiên bản cũ, hiện việc chuyển đổi trong bản xem trước. Tệp hết hạn kiểm tra hoặc dữ liệu hiện tại đổi thì chạy xem trước lại.
- **Xem trước khôi phục** cho thấy số bản ghi theo loại trước/sau, khoảng ngày, mục thêm/thay thế hoặc không còn, lỗi liên kết và cài đặt sẽ khôi phục. Mở chi tiết danh sách theo nhóm. Màn xác nhận ghi rõ dữ liệu tài chính hiện tại sẽ được thay thế trong chế độ khôi phục toàn bộ, có lựa chọn **Tải bản sao hiện tại** và bước **Xác nhận khôi phục** riêng. Chỉ sau xác nhận mới ghi, theo một thao tác nguyên tử và idempotent. Xác thực lại ở thời điểm ghi. Nếu lỗi giữa chừng, hiển thị kết quả đã xác nhận từ máy chủ. Khi khôi phục thành công, hiển thị số lượng, thời điểm, nút **Đối soát tài khoản** và **Về Tổng quan**. Kiểm tra round-trip trên dữ liệu mẫu trước nghiệm thu, gồm cả các liên kết giữa giao dịch, hoàn tiền, ngân sách, lịch thẻ và kế hoạch đã khớp.

| Trạng thái | Hành vi |
| --- | --- |
| Không có dòng xuất / lỗi tạo tệp | Giữ bộ lọc và cho trở lại hoặc thử tải lại. |
| Tệp JSON lỗi / thiếu trường / tham chiếu sai | Chỉ rõ nhóm và bản ghi nếu xác định được, chọn lại tệp. |
| Phiên bản không tương thích | Hiện phiên bản tệp và phiên bản hỗ trợ, tắt xác nhận khôi phục. |
| Không có quyền / phiên hết hạn | Báo theo mẫu Đợt 1, cho đăng nhập lại trước khi tiếp tục thao tác dữ liệu. |
| Đang kiểm tra / đang khôi phục | Hiện giai đoạn và chặn gửi lặp, giữ bản xem trước nếu chỉ lỗi kiểm tra. |
| Khôi phục lỗi / chưa rõ kết quả | Phân biệt lỗi đã hoàn tác với kết quả chưa xác nhận. Với kết quả chưa rõ, thử lại cùng thao tác để kiểm tra. |
| Khôi phục thành công | Hiện mốc, số lượng, liên kết đối soát và về Tổng quan. |

## Kiểm tra bàn giao

- Kỳ đang dở, tháng ngắn, tuần qua năm và kỳ chuyển tiếp có khoảng so rõ ràng. Trung bình hiển thị số kỳ thực dùng và kỳ bị loại. Giao dịch tách danh mục không đếm lặp trong cùng hàng. Chuyển trả thẻ không là tiền chi phí cá nhân lần thứ hai.
- Tệp UTF-8 có/không BOM và Shift-JIS/CP932 đọc đúng chữ. Hai mua hàng trùng số/ngày có thể giữ cả hai khi thiếu mã. Mã ngoài xung đột và gửi lại cùng thao tác được xử lý đúng. Dòng lỗi không đi vào tập xác nhận nếu chưa sửa hoặc bỏ qua có chủ ý.
- Đối soát mở đúng tài khoản/ngày từ lần nhập và cập nhật khi số dư thay đổi. Khoản nhận lại một phần giảm số chờ, không làm giảm phần mình lần thứ hai. Quy tắc chồng nhau có lý do và lựa chọn sửa bằng tay.
- Xuất trùng phạm vi đang lọc, bản sao đủ liên kết, tệp hỏng và phiên bản ngoài dải dừng trước ghi. Khôi phục tệp mẫu giữ số tổng và quan hệ, lỗi lưu không để lại trạng thái nửa chừng.

## Điểm nghiệp vụ cần chốt khi triển khai

- Thước đo **Phần tôi thực sự chịu** đề xuất quy chi phí về ngày mua gốc, trong khi ngân sách MVP theo ngày giao dịch hoàn tiền. Cần chốt cách chỉ rõ số kỳ quá khứ đã đổi khi nhận khoản hoàn ở kỳ sau, nhất là kỳ ngân sách đã chốt.
- Cần chốt định danh nguồn cho mã ngoài theo từng bộ sao kê và các quy ước CSV Nhật được chấp nhận khi dữ liệu mơ hồ, ví dụ năm niên hiệu hoặc số tiền dạng toàn chiều rộng. Luồng đã có bước xem trước, chỉnh ánh xạ và báo lỗi từng dòng.
- Cần chốt dải phiên bản JSON hỗ trợ và các nhóm dữ liệu có thể phục hồi qua mỗi phiên bản. Bản thiết kế quy định xem trước và xác nhận thay thế dữ liệu tài chính, giữ tài khoản đăng nhập ngoài bản sao.
