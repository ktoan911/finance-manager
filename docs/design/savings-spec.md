# Máy tính lãi tiết kiệm · Đặc tả giao diện

Ưu tiên hai câu trả lời **Tổng cuối sau thuế** và **Rút được không mất lãi vào ngày cần dùng**. Cùng một mức góp có thể cho lãi khác nhau và lịch nhận tiền khác nhau. Hiện ngày và giả định cạnh mỗi số. [D15, D3 và D4](../decisions.md) là quy ước hiện hành. Các mở rộng còn chờ duyệt nằm ở [luật gợi ý và đề xuất D15](savings-rules.md). Dùng [nội dung tiếng Việt](copy-vi-savings.md), [bảng màu](tokens.css), [chữ và lưới](typography-layout.md), [bảng thay thế biểu đồ](charts.md).

## Điều hướng

Đề xuất đặt **Tiết kiệm** bên trong **Quỹ mục tiêu**, qua một nút **Tính lãi tiết kiệm** ở danh sách quỹ và nút **Tính theo quỹ này** trong chi tiết. Trên desktop giữ mục **Quỹ mục tiêu** đang chọn ở sidebar. Mobile đi từ **Thêm → Quỹ mục tiêu**, rồi dùng điều hướng con. Nút vào công cụ dùng được ngay cả khi chưa tạo quỹ. Người dùng có thể thử tự do, sau đó chọn **Dùng mục tiêu của quỹ**. Dùng URL riêng cho từng màn và trạng thái điều hướng cơ bản như tab, tháng lịch, mã kịch bản. Khoản tiền, lãi suất và tên quỹ nằm trong trạng thái form hoặc dữ liệu kịch bản, không đưa vào URL.

| Màn hình | Cách mở | Hành động chính |
| --- | --- | --- |
| Máy tính | Quỹ mục tiêu → Tính lãi tiết kiệm | Nhập dòng góp, kỳ hạn, lãi suất, hồ sơ thuế và ngày kết thúc. |
| Bảng lãi suất | Tab **Lãi suất** hoặc **Chọn từ bảng lãi suất** trong Máy tính | Thêm, sửa và dùng bảng lãi theo kỳ hạn do người dùng nhập. |
| So sánh | Tab **So sánh** hoặc **Tính và so sánh** | So tổng, lãi và tiền khả dụng, xem giả định, lưu kịch bản. |
| Tính ngược | Tab **Tính ngược** hoặc từ một quỹ | Tính mức góp cần có hoặc thời gian cần thiết. |
| Lịch đáo hạn | Tab **Đáo hạn** hoặc bấm một ngày/sổ ở kết quả | Xem đáo hạn, kỳ tái tục và đặt nhắc cho kịch bản đã lưu. |
| Kịch bản đã lưu | Tab **Đã lưu** hoặc nút **Lưu kịch bản** | Mở bản đã lưu, sao chép để thử, tính lại bằng bảng lãi mới. |

Điều hướng con chia **Máy tính / So sánh / Tính ngược** ở hàng chính và **Lãi suất / Đáo hạn / Đã lưu** ở hàng phụ trên mobile, có thể dùng menu **Thêm mục tiết kiệm** khi chật. Chọn tab bằng bàn phím. Khi quay lại giữ đầu vào nháp, vùng cuộn, lựa chọn chiến lược và ngày đang xem trong phiên. Bảng và form mobile dùng danh sách nhãn, không buộc cuộn ngang cả trang. Kích thước chạm từ 44 px, viền focus `--ring`, trạng thái cảnh báo `--warning` hoặc `--negative` kèm chữ và số. Các số trong hình là fixture hoặc kết quả minh họa theo giả định, không phải mức lãi hiện hành.

## 1. Bảng lãi suất theo kỳ hạn

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Tiết kiệm / Lãi suất                         [+ Thêm bảng lãi]|
|             | [Máy tính] [So sánh] [Tính ngược] [Lãi suất] [Đáo hạn] [Đã lưu]|
|             | [Tổ chức A v] [Sản phẩm A v]     Nguồn · Tự nhập · 13/12/2026  |
|             | Kỳ hạn          Lãi suất/năm   Cách tính lãi       Đáo hạn     |
|             | Không kỳ hạn       0,100%       Theo chu kỳ trả     —          |
|             | 1 tháng            0,200%       Lãi đơn              Rút về    |
|             | 3 tháng            0,300%       Lãi đơn              Rút về    |
|             | 3 năm              0,500%       Nhập gốc nửa năm    Tái tục   |
|             | [Chính sách rút sớm] [Sửa bảng lãi] [Dùng bảng lãi này]         |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Tiết kiệm                |
| [Máy tính] [So sánh] [Tính ngược]   |
| [Lãi suất] [Đáo hạn] [Đã lưu]       |
| Lãi suất               [+ Thêm bảng]|
| [Tổ chức A] [Sản phẩm A v]          |
| Tự nhập · 13/12/2026                |
| 1 tháng · 0,200%/năm               |
| Lãi đơn · Rút về                   |
| 3 tháng · 0,300%/năm               |
| Lãi đơn · Rút về                   |
| [Chính sách rút sớm v]             |
| [Dùng bảng lãi này]                |
+-------------------------------------+
```

Tên tổ chức và sản phẩm do người dùng nhập. Ngăn thêm/sửa có tên, ngày ghi nhận theo Tokyo, nguồn tùy chọn và bảng nhiều dòng. Mỗi dòng có kỳ hạn (tháng hoặc năm, quy về số tháng), lãi năm, quy tắc trả/nhập gốc, cách xử lý đáo hạn và lãi không kỳ hạn dùng chung nếu có. Các quy tắc sản phẩm mở rộng (bậc rút sớm, ngày thực trả, mức góp tối thiểu) chỉ hiện khi đã được duyệt và hỗ trợ. Lãi suất **0** là giá trị hợp lệ, khác với ô trống (chưa nhập). Nếu hai kỳ hạn giống nhau trong một bảng, mở dòng lỗi để sửa hoặc tách sản phẩm. Có thể so nhiều ngân hàng qua bản sao giả định của từng bảng, luôn hỏi trước khi thay bảng đang dùng. **Dùng bảng lãi này** đem bản hiện tại sang Máy tính, đổi bảng tương lai không sửa bản đã lưu.

## 2. Máy tính

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Tiết kiệm / Máy tính                                          |
|             | [Máy tính] [So sánh] [Tính ngược] [Lãi suất] [Đáo hạn] [Đã lưu]|
|             | [Số tiền ban đầu] [Ngày gửi ban đầu]     Lịch góp xem trước    |
|             | [Số góp mỗi tháng] [Ngày góp lần đầu]    {số lần} lần · {gốc}   |
|             | [Ngày góp hằng tháng] [Tính tới ngày]    Bắt đầu · Kết thúc    |
|             | [Bảng lãi suất] [Kỳ hạn] [Không kỳ hạn]  {Ngày cần tiền}       |
|             | [Hồ sơ thuế] [Cách tính lãi] [Đáo hạn]   [Xem lịch góp]        |
|             | [Nhu cầu rút tiền v]                     [Tính và so sánh]     |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Tiết kiệm / Máy tính     |
| [Máy tính] [So sánh] [Tính ngược]   |
| [Số tiền ban đầu] [Ngày gửi đầu]    |
| [Số góp mỗi tháng]                  |
| [Ngày góp lần đầu] [Ngày góp 25]    |
| [Số tháng / Ngày muốn có tiền]       |
| [Bảng lãi và kỳ hạn v]              |
| [Thuế, cách trả lãi và đáo hạn v]   |
| [Nhu cầu rút tiền v]                 |
| {số lần} lần góp · Gốc {số tiền}     |
| [Xem lịch góp]                       |
| [Tính và so sánh]                    |
+-------------------------------------+
```

- Nhập khoản ban đầu, số góp mỗi tháng, ngày gửi ban đầu, ngày góp lần đầu, ngày góp theo tháng và tầm nhìn bằng số tháng hoặc ngày muốn có tiền. Số ban đầu và số góp có thể là ¥0. Nếu cả hai bằng ¥0, hiện trạng thái chưa có dòng góp và không xếp hạng. Ngày tháng Tokyo, ngày 29–31 dời về cuối tháng ngắn và trở lại ngày neo ở tháng đủ ngày. Ngày góp lần đầu do người dùng xác nhận, mặc định đề xuất lần tiếp theo sau ngày gửi ban đầu. Nếu cùng ngày, lịch xem trước ghi rõ hai khoản. Trước khi tính, ghi ngày góp cuối và tổng số lần theo mốc đã nhập. Ví dụ xem trước có gốc ¥400.000 từ ¥100.000 ban đầu và 12 lần ¥25.000. Số lần xác nhận dựa trên chính sách biên của domain, đề xuất loại tiền góp đúng ngày xem khỏi khoảng D4 ở [D15-B](savings-rules.md#đề-xuất-làm-rõ-và-mở-rộng-d15).
- Chọn kỳ hạn, bảng lãi hoặc nhập lãi dùng một lần. Hiện riêng lãi áp cho mở từng sổ, góp một sổ và không kỳ hạn. Hồ sơ mặc định **Nhật Bản · 20,315%**, cho xem hai thành phần thuế. Có **Không chịu thuế · giả định** và **Tỷ lệ tùy chỉnh**. Sản phẩm có **Lãi đơn đến đáo hạn** hoặc **Nhập gốc theo kỳ**. Xử lý đáo hạn trong nhóm riêng gồm giữ không kỳ hạn, tái tục gốc, tái tục gốc và lãi ròng. Ghi lãi suất tái tục hiện đang giả định theo D15, nêu rõ khi lấy cùng lãi.
- **Nhu cầu rút tiền** cho nhập ngày và số tiền tùy chọn, phải cùng khoảng mô phỏng (có thể chọn đúng ngày xem kết quả). Hai trường đi cùng nhau. Cho sửa ngày nếu vượt khoảng thay vì tự kẹp ngày. Nếu kỳ hạn vượt ngày xem, hiện ngày đáo hạn dự kiến và cách tính đang áp dụng. D15 dùng lãi không kỳ hạn cho dự báo rút sớm khi không có kỳ hạn phù hợp. Nếu ứng dụng chưa hỗ trợ điều kiện chính thức của sản phẩm, ghi rõ giả định và hiển thị dữ liệu nào còn thiếu. Người dùng có thể đổi kỳ hạn ngay.
- Trên mobile, giữ phần đơn giản trước, nhóm thuế, lãi và đáo hạn mở rộng được. Nút tính có vùng đệm và không che trường. Khi thay dữ liệu sau khi đã có kết quả, giữ kết quả trước với nhãn **Cần tính lại**. Nút **Tính và so sánh** làm mới kết quả và đưa focus tới tiêu đề **So sánh**.

## 3. So sánh chiến lược

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Tiết kiệm / So sánh                           [Lưu kịch bản]  |
|             | Cùng {số lần} lần góp · Gốc {gốc} · Tính đến {ngày}            |
|             | [Tổng cuối sau thuế] [Rút được ngày đã chọn] [Chênh lệch]       |
|             | {Gợi ý theo luật}                       [Vì sao có gợi ý này?]|
|             | Chiến lược  Gốc   Lãi trước thuế   Thuế   Lãi ròng  Tổng   Rút|
|             | Mở từng sổ       [...]                                         |
|             | Gửi góp một sổ   [...]           [Mở giả định và lịch]         |
|             | Không kỳ hạn     [...]                                         |
|             | Gửi một lần · Mốc tham chiếu     [Gốc riêng]                   |
|             | [Tổng và gốc] [Lãi ròng] [Rút được] [Xem bảng số liệu]         |
|             | [Biểu đồ theo tháng, chú giải]        [Mở lịch đáo hạn]       |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] So sánh          [Lưu]   |
| {Gốc} · {số lần} lần góp            |
| Tính đến {ngày}                     |
| Tổng cuối sau thuế        {số tiền}|
| Rút được ngày {ngày}       {số tiền}|
| {Gợi ý} · [Vì sao?]                 |
| [Mở từng sổ v]                     |
| Gốc · Lãi trước thuế · Thuế        |
| Lãi ròng · Tổng cuối · Rút được     |
| [Gửi góp vào một sổ v]             |
| [Không kỳ hạn v] [Mốc tham chiếu v]|
| [Tổng và gốc v] [Biểu đồ]          |
| [Xem bảng số liệu] [Đáo hạn]        |
+-------------------------------------+
```

Hai KPI tách giá trị kinh tế cuối kỳ và tiền có thể rút đúng nhu cầu. Khi một chiến lược có khoản chưa đáo hạn, dòng chi tiết ghi **Tiền còn trong sổ**, **Tiền đã khả dụng**, và **Giả sử rút hết** nếu đủ dữ liệu. Nhãn **Tổng cuối sau thuế** phải cùng cách định giá giữa các hàng được so, có tóm tắt **Giả định của kết quả**. Mốc **Gửi một lần** chỉ đưa số ban đầu theo D15. Nếu cùng dòng vốn với các hàng khác thì có thể đưa vào nhóm so, còn vốn khác thì để ở **Mốc tham chiếu**. Hàng mở rộng ghi cách tính lãi, kỳ hạn thực dùng, lợi suất hiệu dụng năm nếu tính được, điều kiện rút và ngày đáo hạn. Không hiện lợi suất % cho trường hợp thiếu cơ sở.

Mỗi chiến lược có nét và nhãn. Dùng `--chart-1` cho mở từng sổ, `--chart-2` cho góp một sổ, `--chart-3` cho không kỳ hạn. Đường mô phỏng dùng ba mẫu nét riêng và nhãn ở chú giải. Gốc lũy kế là đường tham chiếu `--muted-foreground`, tổng sau thuế xem cùng trục yên. Có chế độ **Lãi ròng** và **Rút được** riêng để mắt đọc được chênh lệch nhỏ. Chạm điểm hoặc chọn tháng mở tooltip có tháng, gốc, lãi trước thuế, thuế, lãi ròng, tổng và rút được. **Xem bảng số liệu** dùng cùng chuỗi tháng, lọc theo chiến lược, cột tiền căn phải, nút trước/sau và tên đầy đủ. Mục **Vì sao có gợi ý này?** mở điều kiện và số liệu của luật, không dùng thẻ màu đơn độc.

## 4. Tính ngược

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Tiết kiệm / Tính ngược                                        |
|             | [Cần góp mỗi tháng] [Cần bao lâu] [Dùng mục tiêu của quỹ]      |
|             | [Mục tiêu] [Số tiền ban đầu]         [Lịch góp]                 |
|             | [Hạn mục tiêu / Mức góp]             [Kỳ hạn] [Hồ sơ thuế]    |
|             | [Tính mức góp / Tính thời gian]                                |
|             | Chiến lược          Cần góp/tháng        Tháng đầu tiên đạt    |
|             | Mở từng sổ          {số tiền}            {tháng hoặc ngày}     |
|             | Gửi góp một sổ      {số tiền}            {tháng hoặc ngày}     |
|             | [Kiểm lại bằng máy tính] [Lưu kịch bản]                         |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Tính ngược               |
| [Cần góp] [Cần bao lâu]             |
| [Dùng mục tiêu của quỹ]             |
| [Mục tiêu] [Số tiền ban đầu]        |
| [Hạn mục tiêu / Mức góp]            |
| [Giả định tính lãi v]               |
| [Tính mức góp / Tính thời gian]     |
| Mở từng sổ                          |
| {số tiền}/tháng · Đạt {ngày}        |
| [Xem cách kiểm lại]                 |
| [Kiểm lại bằng máy tính]            |
| [Lưu kịch bản]                      |
+-------------------------------------+
```

**Cần góp mỗi tháng** xác định mức góp nguyên yên theo từng chiến lược với mục tiêu và hạn. **Cần bao lâu** giữ mức góp, tìm mốc tháng đầu đạt và hiện ngày cụ thể. Mỗi bảng có số tiền đạt được, số lần góp và can thiệp nếu kẹt dòng tiền. Khi người dùng có ngày nhận tiền, ghi rõ mục tiêu đo bằng **Tổng cuối** hay **Rút được vào ngày cần**. Trong phạm vi D15, kết quả ngược dùng tổng cuối. Thước đo rút được có thể xem lại trong So sánh theo cùng đầu vào, và chỉ chuyển chữ **Đạt số rút được** khi thực sự tính theo ràng buộc đó. Thước đo mở rộng cần duyệt trước khi áp dụng cho solver.

Khi lấy Quỹ mục tiêu, chọn **Tính trên toàn mục tiêu** (mục tiêu đầy đủ và vốn đầu kỳ do người dùng chọn, có thể lấy số đã giữ) hoặc **Tính phần còn thiếu** (lấy mục tiêu trừ số đã dành một lần, đặt số ban đầu ¥0). Dùng hạn của quỹ làm gợi ý, giữ quyền sửa. Quỹ không có hạn mở **Cần bao lâu** hoặc mời nhập ngày. Nếu vốn đầu kỳ đủ, hiện **Đã đạt ở ngày bắt đầu** và mức góp ¥0. Nếu mô phỏng chưa đạt trong giới hạn, hiện mốc đã xét, phần còn thiếu và mức góp đang dùng. Ví dụ 0%, mục tiêu ¥400.000 với vốn ¥100.000, 12 lần góp thì cần ¥25.000/lần. Lãi và số lần để kiểm lại lấy từ cùng mô hình đã chọn.

## 5. Lịch đáo hạn

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Tiết kiệm / Đáo hạn                          [Chọn kịch bản]  |
|             | [Chiến lược v]  [<] Tháng 12/2027 [>] [Về tháng hiện tại]     |
|             | [Rút được trong tháng]    [Sắp đáo hạn]     [Còn khóa]        |
|             | Ngày     Sổ/khoản góp   Gốc   Lãi ròng   Về tài khoản   Xử lý   |
|             | 25/12    Khoản tháng 9   [...]  [...]       [...]   Tái tục    |
|             | [Chi tiết mốc] [Xem kỳ tiếp] [Nhắc trước đáo hạn]               |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Đáo hạn                  |
| [Kịch bản v] [Chiến lược v]         |
| [<] Tháng 12/2027 [>]               |
| Tiền về trong tháng       {số tiền}|
| 25/12/2027 · Khoản góp tháng 9     |
| Gốc · Lãi ròng · Số nhận           |
| [Xử lý đáo hạn v]                   |
| [Nhắc trước đáo hạn]               |
| [Xem các mốc sau tầm nhìn]          |
+-------------------------------------+
```

Danh sách theo tháng, mỗi sổ nhóm theo ngày đáo hạn, hiện ngày mở, gốc, lãi trước thuế, thuế, lãi ròng, phần tài khoản nhận, phần tái tục và ngày kỳ mới. Trên mobile bấm hàng mở chi tiết. Tái tục gốc và lãi không được gắn nhãn đã rút được. Tái tục chỉ gốc vẫn hiện lãi về không kỳ hạn. Hiển thị gốc khả dụng đúng thời điểm có thể chọn không tái tục nếu hồ sơ có thông tin này, ghi mốc dự kiến và khoản còn khóa. Cho xem các đáo hạn sau tầm nhìn với nhãn riêng, tách ngày thực trả khi hồ sơ có dữ liệu. Trạng thái sổ mang tính mô phỏng. Số dư ứng dụng và giao dịch thực giữ nguyên khi chuyển tháng hay xem chi tiết.

Với kịch bản đã lưu, chọn mốc, bật **Nhắc trước đáo hạn**, mặc định 7 ngày, xem ngày nhắc và xác nhận. Nếu mốc nhắc đã qua, cho chọn ngày còn hiệu lực hoặc mở ngay quyết định tái tục. Bản đầu dùng nhắc trong ứng dụng, một mục cho cùng sổ, mốc đáo hạn và ngày nhắc. Khi đổi kịch bản làm mốc đổi, yêu cầu xem lại nhắc đang gắn. Khi chưa chọn kịch bản, vẫn xem lịch của bản tính đang mở và mời lưu nếu muốn đặt nhắc.

## 6. Lưu kịch bản

```text
1440 px
+-------------+----------------------------------------------------------------+
| Điều hướng  | Tiết kiệm / Đã lưu                           [Tạo kịch bản]   |
|             | Tên      Ngày tính   Bảng lãi dùng   Hạn   Tổng cuối    [...]  |
|             | Du lịch  13/12/2026  Sản phẩm A      25/12  {số tiền}  [Mở]    |
|             | [Mở kết quả cũ] [Sao chép để thử] [Tính lại với bảng lãi]       |
|             +--------------------------------------------------------------+
|             | Lưu kịch bản                                                 |
|             | [Tên kịch bản] [Quỹ mục tiêu (tùy chọn)] [Ghi chú]             |
|             | Lãi suất ngày {ngày} · Thuế {hồ sơ} · Mô hình {phiên bản}       |
|             | [Hủy] [Lưu kịch bản]                                         |
+-------------+----------------------------------------------------------------+

390 px
+-------------------------------------+
| [Quay lại] Kịch bản đã lưu   [+ Tạo]|
| Du lịch · Tính ngày 13/12/2026 [>]  |
| Bảng lãi: Sản phẩm A                |
| Tính đến {ngày} · {số tiền}          |
| [Sao chép để thử] [Tính lại]        |
|-------------------------------------|
| Lưu kịch bản                        |
| [Tên kịch bản]                      |
| [Quỹ mục tiêu (tùy chọn)] [Ghi chú] |
| {Bảng lãi} · {Hồ sơ thuế}           |
| [Hủy] [Lưu kịch bản]                |
+-------------------------------------+
```

Lưu tên, ghi chú, quỹ tùy chọn, đầu vào nguyên, lịch gửi, bản sao bảng lãi và nguồn/ngày, hồ sơ thuế, kết quả, kiểu định giá và phiên bản mô hình. Từ danh sách có **Mở kết quả cũ**, **Sao chép để thử**, **Tính lại với bảng lãi mới** và **Xóa kịch bản** có xác nhận. Xóa kịch bản xem trước số nhắc đi kèm sẽ bị xóa. Khi mở lại, giữ số và giả định cũ. Bảng lãi đã đổi hoặc mô hình mới hiện thông báo và cho tạo bản mới, không cập nhật bản cũ tự động. Khi quỹ được lưu trữ hoặc đổi mục tiêu, kịch bản giữ dữ liệu thời điểm lưu và cho xem quỹ ở chế độ đọc nếu còn quyền.

Liên kết quỹ mang theo mục tiêu để tính. Thao tác lưu chỉ ghi kịch bản. Liên kết mở rộng **Tạo kế hoạch gửi định kỳ** cần màn xác nhận riêng theo [ý tưởng mở rộng](savings-ideas.md), gồm số phát sinh, nguồn tài khoản, ngày, phạm vi thanh khoản và xem trước **Còn tiêu được**. Nếu khoản gửi làm tiền ra ngoài thanh khoản, tính dòng ra dự kiến một lần theo D7. Nếu đã giữ khoản tương ứng trong quỹ, điều chỉnh phần tiền giữ đang bị đếm trùng. Việc mô phỏng và nhắc đáo hạn không tự ghi giao dịch.

## Trạng thái và nghiệm thu

| Trạng thái | Mong đợi |
| --- | --- |
| Trống | Lãi suất chưa có bảng thì cho nhập trực tiếp hoặc thêm bảng. So sánh chưa tính thì mở Máy tính. Đáo hạn chưa có mốc thì ghi tháng đang xem và mở tháng có mốc. Chưa lưu thì gợi ý thử một phép tính. |
| Nhập sai | Báo tại trường và focus lỗi đầu tiên. Từ chối tiền âm, số lẻ yên, lãi âm, phần trăm quá ba số lẻ, kỳ hạn không dương, ngày ngoài miền D4b, ngày sai thứ tự và tỷ lệ thuế tùy chỉnh ngoài 0–100%. Chấp nhận dấu phẩy hoặc dấu chấm thập phân cho lãi suất khi chỉ có một dấu, hiển thị lại theo tiếng Việt. Tiền cho nhập số nguyên và dấu nhóm nghìn hợp lệ vì giao diện dùng dấu chấm. |
| Kỳ hạn vượt tầm nhìn | Luôn nêu ngày giữ đến đáo hạn và phần còn khóa. Kết quả nếu rút sớm có giả định, hoặc **Chưa tính được** khi thiếu. Hàng vẫn xuất hiện, chỉ được xếp hạng nếu cùng cách định giá với nhóm chính. |
| Lãi suất 0 | Gốc giữ nguyên, lãi, thuế và lãi ròng đều ¥0. Biểu đồ tổng theo gốc, bảng có số 0 thay cho ký hiệu thiếu. Thanh khoản vẫn phụ thuộc kỳ hạn. |
| Số rất lớn | Nhận tiền nguyên trong miền D3 `≤ ¥1.000.000.000.000`. Nếu tổng góp hoặc kết quả vượt miền, hiện lỗi phạm vi và giữ nguyên bản nhập. Số còn trong miền ghi đầy đủ, chuyển thẻ sang nguyên hàng ở mobile để không ngắt ký hiệu/dấu. |
| Tải, lỗi, dữ liệu đổi | Giữ chiều cao vùng số liệu khi tính. Lỗi chỉ làm vô hiệu kết quả đang lỗi và giữ dữ liệu nhập. Khi bảng lãi hoặc cấu hình đổi, hiển thị **Cần tính lại** với bản xem trước cũ nếu có. Lưu và đặt nhắc khóa gửi lặp, thử lại cùng thao tác nếu chưa rõ kết quả. |

Kiểm cả 1440 và 390 px với một kịch bản 0%, một bản 365 ngày có thuế theo D15, ngày gửi 31 qua tháng Hai, kỳ hạn vượt tầm nhìn, số tiền lớn, và mốc góp đúng ngày kết thúc. Tạo fixture trong đó **Mở từng sổ** kém một khoản lãi nhỏ nhưng rút được nhiều hơn vào ngày cần để kiểm G02. So khớp từng dòng tháng giữa biểu đồ và bảng. Kiểm mức tối thiểu từ Tính ngược trên Máy tính và kiểm mở lại kịch bản với bảng lãi thay đổi.
