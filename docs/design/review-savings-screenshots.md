# Rà soát ảnh Máy tính lãi tiết kiệm

Đã xem đủ 12 ảnh `savings-*` trên `f3f25e5`, gồm sáu cặp desktop rộng 1440 px và mobile 390 × 844 px. Đối chiếu [đặc tả giao diện](savings-spec.md), [luật gợi ý](savings-rules.md) và [nội dung tiếng Việt](copy-vi-savings.md). Các số trong ảnh là dữ liệu mô phỏng JPY.

## Phát hiện

### SAV-1 · medium · Máy tính khóa lịch góp vào ngày gửi ban đầu

- **Bằng chứng** — Form desktop chỉ có **Ngày gửi ban đầu** và **Tầm nhìn (tháng)**. Bản xem trước tính khoản ban đầu ¥100.000 và khoản góp tháng đầu ¥25.000 cùng ngày 13/12/2026, tổng gốc ¥400.000 sau 12 lần góp. Mã tạo lịch từ ngày gửi ban đầu và không có đầu vào ngày góp lần đầu, ngày góp hằng tháng hay ngày muốn có tiền. Hai thời điểm gửi ban đầu và góp định kỳ cần cấu hình riêng theo đặc tả. [Máy tính desktop](../screenshots/savings-may-tinh-desktop.png), [form](../../src/components/savings/calculator-view.tsx#L151-L219), [lịch góp](../../src/domain/savings/engine.ts#L31-L51).
- **Đề xuất** — Thêm **Ngày góp lần đầu**, **Ngày góp hằng tháng** và lựa chọn kết thúc bằng số tháng hoặc ngày. Mặc định đề xuất lần góp tiếp theo sau ngày gửi ban đầu. Hiện lịch từng khoản, số lần và ngày góp cuối trước khi tính. Kiểm góp cùng ngày gửi, góp lần đầu ở tháng sau, ngày neo 31 qua tháng Hai, và khoản góp đúng ngày kết thúc.

### SAV-2 · medium · Cảnh báo thiếu tiền và số rút được khó hiểu khi đọc cùng kết quả lãi

- **Bằng chứng** — So sánh cho thấy **Tổng cuối sau thuế ¥400.629**, **Rút được vào 13/06/2027 ¥0**, cần ¥200.000. KPI thứ hai không ghi phương án hoặc điều kiện **không mất lãi** trong ca đã nhập nhu cầu. Mobile dừng ở tiêu đề **Gợi ý theo luật**, nên chưa thấy G03 cạnh số ¥0. Desktop hiện G03 báo phương án gửi góp thiếu ¥200.000 và G02 gợi ý mở từng sổ rút được ¥150.166, còn bảng phía dưới cho thấy không kỳ hạn rút được ¥275.075. Thẻ G03 chỉ cho mở lý do, chưa có đường tới phương án đáp ứng nhu cầu như luật yêu cầu. [So sánh desktop](../screenshots/savings-so-sanh-desktop.png), [mobile](../screenshots/savings-so-sanh-mobile.png), [KPI](../../src/components/savings/compare-view.tsx#L474-L499), [thẻ gợi ý](../../src/components/savings/bits.tsx#L143-L194).
- **Đề xuất** — Ghi **Rút được không mất lãi vào 13/06/2027** và tên phương án cạnh số. Đặt G03 sát KPI này, ngay trước thẻ chênh lệch trên mobile, và thêm **Xem phương án đủ ¥200.000** dẫn đến hàng không kỳ hạn. Giữ G02 cho nhóm gần nhau về tổng cuối và nêu rõ khi lựa chọn trong nhóm vẫn thiếu tiền. Kiểm thêm ca kết quả thiếu dữ liệu để hiển thị **Chưa tính được** ở nơi đang đọc số rút được.

### SAV-3 · medium · Hạn mục tiêu được trình bày như kết quả đã đạt

- **Bằng chứng** — Ngay dưới trường **Hạn mục tiêu (tháng)**, hai ảnh ghi **Đạt vào 13/12/2028**. Mã tạo chú thích bằng ngày bắt đầu cộng số tháng, nên câu này xuất hiện trước khi tính hoặc với mục tiêu không đạt. Phần kết quả desktop có câu **Đạt ¥1.000.000 vào 13/12/2028** dựa trên kết quả mô phỏng, nhưng thước đo tổng cuối sau thuế chỉ được giải thích ở cuối danh sách. [Tính ngược desktop](../screenshots/savings-tinh-nguoc-desktop.png), [mobile](../screenshots/savings-tinh-nguoc-mobile.png), [nhãn hạn mục tiêu](../../src/components/savings/reverse-view.tsx#L287-L305).
- **Đề xuất** — Dùng **Hạn mục tiêu 13/12/2028** dưới trường và chỉ dùng **Đạt** ở kết quả đã tính. Đặt **Mục tiêu đo bằng tổng cuối sau thuế** ngay trên kết quả và đưa lối xem số rút được gần đó. Kiểm G13 với mức góp chưa đủ, ca đã đủ từ ngày bắt đầu và chế độ **Cần bao lâu**.

### SAV-4 · medium · Lịch đáo hạn ghi “Số nhận” cho khoản tái tục toàn bộ

- **Bằng chứng** — Mốc **13/03/2027 · Khoản ngày đầu** ghi **Tái tục gốc và lãi ròng**, **Số nhận ¥125.074**, **Về tài khoản ¥0** và **Tiền tái tục ¥125.074**. KPI **Tiền về trong tháng** đúng là ¥0. Cụm **Số nhận** trên thẻ dễ được hiểu là tiền về tài khoản, trái với hai dòng kế tiếp. Ảnh mobile dừng trước thẻ mốc và mã dùng chung các nhãn. [Đáo hạn desktop](../screenshots/savings-dao-han-desktop.png), [mobile](../screenshots/savings-dao-han-mobile.png), [chi tiết mốc](../../src/components/savings/maturity-view.tsx#L365-L398).
- **Đề xuất** — Đổi **Số nhận** thành **Tổng khi đáo hạn**. Hiện **Về tài khoản ¥0** cạnh **Tiền tái tục ¥125.074** và đưa dòng tiền về tài khoản lên trước trong thẻ mobile. Kiểm cả ba ca tái tục toàn bộ, chỉ tái tục gốc và rút về.

### SAV-5 · medium · Bảng lãi mobile thiếu nhịp trả lãi

- **Bằng chứng** — Desktop ghi **Không kỳ hạn · 0,100%/năm · Trả lãi mỗi 6 tháng**, còn thẻ tương ứng trên mobile chỉ hiện tên và lãi suất. Mã thẻ mobile cũng bỏ trường nhịp trả lãi giữa kỳ của các kỳ hạn dù desktop hiện khi có cấu hình. [Lãi suất desktop](../screenshots/savings-lai-suat-desktop.png), [mobile](../screenshots/savings-lai-suat-mobile.png), [bảng và thẻ](../../src/components/savings/rates-view.tsx#L451-L494).
- **Đề xuất** — Hiện cùng thông tin trả lãi trên thẻ mobile, kèm cách tính lãi và cách xử lý đáo hạn. Kiểm ở 390 px với lãi không kỳ hạn trả mỗi sáu tháng và một kỳ hạn trả giữa kỳ.

## Đạt

- **Máy tính và Lãi suất** — Ô tiền có mã JPY và ký hiệu ¥. Ngày dùng thứ tự ngày/tháng/năm. Bản xem trước nêu hai khoản cùng ngày và cho đối chiếu gốc ¥400.000. Bảng lãi có nguồn **Tự nhập**, ngày ghi nhận và mỗi kỳ hạn có lãi suất năm. [Máy tính desktop](../screenshots/savings-may-tinh-desktop.png), [mobile](../screenshots/savings-may-tinh-mobile.png), [Lãi suất desktop](../screenshots/savings-lai-suat-desktop.png), [mobile](../screenshots/savings-lai-suat-mobile.png).
- **So sánh** — Có hai cách định giá, tách KPI tổng cuối và số rút, và có chế độ biểu đồ **Lãi ròng**, **Rút được** cùng nút **Xem bảng số liệu**. Phương án **Gửi một lần** ghi **Mốc tham chiếu** với gốc ¥100.000, nhóm chính cùng gốc ¥400.000. G03 hiện trước G02 và G14. G14 nêu ¥159 thuế và ¥629 lãi ròng, khớp hàng lãi trước thuế ¥788. [Desktop](../screenshots/savings-so-sanh-desktop.png), [mobile](../screenshots/savings-so-sanh-mobile.png).
- **Tính ngược, Đáo hạn và Đã lưu** — Kết quả desktop hiện mức góp, số lần, ngày và nút **Kiểm lại bằng máy tính**. Lịch có tháng, kịch bản, chiến lược, mốc tái tục và nút **Nhắc trước đáo hạn** trong ca đã lưu. Thẻ đã lưu đọc được ngày tính, ngày kết thúc, nguồn lãi nhập trực tiếp, hồ sơ thuế và **Mở kết quả cũ**. [Tính ngược desktop](../screenshots/savings-tinh-nguoc-desktop.png), [mobile](../screenshots/savings-tinh-nguoc-mobile.png), [Đáo hạn desktop](../screenshots/savings-dao-han-desktop.png), [mobile](../screenshots/savings-dao-han-mobile.png), [Đã lưu desktop](../screenshots/savings-da-luu-desktop.png), [mobile](../screenshots/savings-da-luu-mobile.png).

## Chưa có bằng chứng từ ảnh

Bộ ảnh cho thấy G02, G03 và G14 ở trạng thái đóng giải thích. Các luật còn lại và các ca biên cần fixture riêng. Chưa có ảnh của hồ sơ VND, mở bảng số liệu hay biểu đồ mobile, **Cần bao lâu**, kết quả gắn quỹ, xác nhận nhắc hoặc xóa, và bản đã lưu khi bảng lãi nguồn thay đổi. Các ảnh mobile tương ứng dừng trước kết quả Tính ngược và chi tiết mốc Đáo hạn.
