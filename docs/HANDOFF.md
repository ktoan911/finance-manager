# Bàn giao Sổ Tiền

Tổng kết theo [mục 7 của đặc tả](spec/so-tien-spec.md#7-nghiệm-thu-và-bàn-giao), cập nhật đến mốc tích hợp `0355133` trên `develop`. Các số trong báo cáo kiểm định gắn với lần chạy của báo cáo. Kết quả trên bản phát hành cuối nằm ở [cổng kiểm tra cuối](#cổng-kiểm-tra-cuối).

## Đợt 1 · Sổ hằng ngày

### Đã chạy được

| Route | Chức năng |
| --- | --- |
| `/login`, `/chao-mung` | Đăng nhập Google hoặc dev, thiết lập kỳ lương, tài khoản và danh mục |
| `/`, `/dong-tien` | Số dư thanh khoản, còn tiêu được đến kỳ lương, dự báo và điểm thấp nhất |
| `/giao-dich`, `/tai-khoan` | Thu, chi, tách dòng, hoàn tiền, điều chỉnh số dư, chuyển nội bộ, PASMO, quẹt và trả thẻ |
| `/ngan-sach`, `/cai-dat` | Hạn mức, điều chỉnh, chuyển ngân sách, ứng kỳ sau, đảo, chốt và chuyển dư, so sánh số khi chốt với hiện tại, lịch kỳ lương có ngày hiệu lực |

Backend thật vào `0a966bc`, frontend trên backend thật vào `98e92d7`. Hộp thoại ứng và chuyển ngân sách yêu cầu xem lại khi số nguồn thay đổi giữa xem trước và xác nhận (`ec0185d`, `f3f25e5`).

### Đã kiểm thử

- Vitest kiểm ngày Tokyo, cuối tháng và năm nhuận, đổi ngày lương rồi mở kỳ cũ, giao dịch và số dư, sổ cái, tính nguyên tử và gửi lại đồng thời. Ca bắt buộc kiểm Ăn ngoài chi 36.000 trên hạn mức 30.000, bù 2.000 từ danh mục khác và ứng 4.000, kỳ sau còn 26.000. Bộ nghiệm thu độc lập chạy bằng `pnpm test:acceptance` trên DB thử nghiệm, gồm quyền truy cập trang, query, action và API. Mốc vòng 2 đạt 55/56 trước khi sửa `ARCHIVED`. Nhật ký điều phối xác nhận mốc tích hợp `0bcb557` đạt **57/57**. [Kế hoạch nghiệm thu](reviews/w1-acceptance-plan.md) · [Nhật ký điều phối](agents/COORDINATOR-STATE.md)
- Playwright có các luồng thiết lập, Tổng quan, giao dịch, kỳ mở và kỳ đã chốt, dòng tiền, bàn phím, axe và kiểm CSP trên bản build. Ảnh desktop/mobile gồm kỳ thiếu dữ liệu, vượt ngân sách và ứng kỳ sau khi nguồn thiếu. [Báo cáo frontend](reviews/w1-frontend.md) · [Rà ảnh Đợt 1](design/review-w1-screenshots.md)

| Vòng | Phát hiện | Trạng thái trên nhánh bàn giao |
| --- | --- | --- |
| 1 · Bảo mật | 13 mục `SEC-1–13` (4 medium, 9 low) | Đã xử lý cổng dev-login, chặn env dev khi boot production, ràng buộc DB, CSP, Preview, smoke, quét secret và lưu token OAuth. Kết quả canary của vòng này ghi nhận bundle chỉ chứa tên biến từ thư viện, giá trị secret sạch. [Báo cáo](reviews/w1-security.md) |
| 1b · Nền móng | 9 mục `FND-1–9` (2 medium, 7 low) | Đã sửa miền ngày, chia theo trọng số, parse tiền, tạo tài khoản/danh mục idempotent, xác nhận kế hoạch, reset seed và CI (`537d3c8`, `2be988e`). [Báo cáo](reviews/w1-foundation.md) |
| 2 · Backend | 9 mục `BE-1–9` (4 medium, 5 low) | `BE-1–8` đã xử lý tại `a753674`. `BE-9` có snapshot và chênh lệch trong view-model ở `9075169`, với phần so sánh trên UI tại `e68feb2`. [Báo cáo](reviews/w1-backend.md) |
| 3 · Frontend | 9 mục `FE-1–9` (5 medium, 4 low) | Đã tích hợp sửa cả 9 mục, gồm cổng URL quay về, trả focus khi đóng hộp thoại (`1a573e3`), lỗi axe, kỳ thiếu dữ liệu, điều hướng theo kỳ server trả, xử lý lỗi, e2e và lỗi dòng tách (`f01c091`, `f3f25e5`). [Báo cáo](reviews/w1-frontend.md) |
| Ảnh · 4 vòng | 15 mã `UI-1–15` | Vòng 1 ghi 10 mục, vòng 2 xác nhận 7/10 và thêm `UI-11–14`, vòng 3 xác nhận `UI-3/5/11` và thêm `UI-15`. `UI-12/13/15` đã sửa qua `ec0185d` và `f3f25e5`. Vòng 4 kết luận **đạt nghiệm thu giao diện Đợt 1** (`63a4937`). [Báo cáo](design/review-w1-screenshots.md) |

Rà nội dung tiếng Việt ghi 20 mục `CP-1–20` (9 medium, 11 low) xuyên suốt các đợt. Commit `d81bd48` ghi nhận sửa `CP-1–11` và `CP-15–20`. `CP-12–14` cần đối chiếu ở luồng liên quan khi tích hợp. [Báo cáo nội dung](design/review-copy.md)

### Còn lại / giới hạn

- Kết luận vòng ảnh 4 xác nhận giao diện theo phạm vi ảnh và mã. Luồng thao tác, bàn phím và CSP được kiểm lại qua cổng e2e cuối.
- Các phép đo BE-3/4 dùng DB local. Cần đo thời gian chuyển và ứng ngân sách trên Preview trỏ Turso dev ở Tokyo. [Triển khai](deploy.md#vùng-triển-khai-d9a)

## Đợt 2 · Lập kế hoạch

### Đã chạy được

| Route | Chức năng |
| --- | --- |
| `/dong-tien`, `/dong-tien/mo-phong` | Dự báo theo ngày, thêm/sửa lịch định kỳ, sửa hoặc bỏ một lần, khớp với giao dịch thật, mô phỏng khoản chi |
| `/tai-khoan/[id]/the` | Lịch trích nợ, kỳ sao kê và phân bổ khoản trả theo FIFO có thể chỉnh |
| `/quy-muc-tieu`, `/quy-muc-tieu/[id]` | Mục tiêu, gợi ý mức góp, nạp/rút, lịch sử và tiền giữ ảnh hưởng đến số còn tiêu được |
| `/ngan-sach/phuong-phap`, `/ngan-sach/kakeibo` | Mẫu ngân sách có xem trước và ghi chú phản tư theo kỳ |

Định kỳ ảo và nghĩa vụ thẻ được tính khi đọc theo D19, gồm dư nợ đầu. Backend và giao diện dùng các trường này đã tích hợp ở `6c744f3` và `846d7a5`. Mốc `0355133` bổ sung D20. Khi giao dịch nhỏ hơn dự kiến, người dùng chọn giữ phần còn lại trong dự báo hoặc kết thúc kế hoạch.

### Đã kiểm thử

- `pnpm test` bao gồm domain planning và các bộ `wave2-planning`, `wave2-goals-methods`, `wave2-cashflow`. Chúng kiểm lần định kỳ ảo, trả thẻ, tiền giữ quỹ, gửi lại, ghi đồng thời, rollback và cổng auth. `e2e/wave2-planning.spec.ts` và `e2e/wave2-budget.spec.ts` kiểm luồng dự báo, lịch, khớp, mô phỏng, thẻ, quỹ, mẫu và Kakeibo trên fixture thật. [Rà backend](reviews/w2-backend.md)
- Vòng 5 tìm 5 mục `W2-1–5` (4 medium, 1 low). Đã sửa `W2-1–3` qua D19 ở `6c744f3` và `W2-4/5` ở `5d51016` (trả lại tiền giữ khi xóa khoản chi, dùng mốc kỳ đã lưu khi tính số kỳ). [Báo cáo vòng 5](reviews/w2-backend.md)
- Rà ảnh tìm 11 mục `UI2-1–11` (1 high, 7 medium, 3 low), thêm ghi chú fixture mốc trả thẻ. `0355133` đã tích hợp các bản sửa, seed D19, ảnh desktop/mobile mới, bộ tích hợp `match-remainder` và ca e2e yêu cầu chọn xử lý phần còn lại theo D20. [Rà ảnh Đợt 2](design/review-w2-screenshots.md)

### Còn lại / giới hạn

- Luồng khớp D20, dự báo và fixture trả thẻ đã vào nhánh tích hợp và thuộc phạm vi kiểm lại ở cổng cuối.
- Thẻ hỗ trợ trả một lần theo D13. Trả góp và リボ nằm ngoài phạm vi.
- Một số màn Đợt 2 vẫn hiện JPY khi sổ dùng VND. Việc dùng định dạng tiền chung trên các màn này và lối vào tính theo quỹ đang được theo dõi ở điều phối. [Nhật ký điều phối](agents/COORDINATOR-STATE.md)

## Đợt 3 · Nhập liệu, phân tích và sao lưu

### Đã chạy được

| Route | Chức năng |
| --- | --- |
| `/giao-dich/nhap`, `/tai-khoan/[id]/doi-soat` | Chọn mã hóa, ánh xạ cột, xem trước, xử lý nghi trùng, nhập CSV kể cả chuyển nội bộ và đối soát với sao kê |
| `/cai-dat/quy-tac`, `/cai-dat/canh-bao` | Quy tắc gợi ý danh mục và cảnh báo số dư/dòng tiền |
| `/giao-dich`, `/nguoi`, `/bao-cao` | Chia tiền và chi hộ, liên kết khoản nhận lại và hoàn tiền, báo cáo biến động trong ví và phần thực sự chịu |
| `/giao-dich`, `/api/export/transactions.csv` | Xuất CSV theo bộ lọc |
| `/cai-dat/sao-luu`, `/api/backup` | Tải JSON hoặc gzip, xem trước và xác nhận khôi phục toàn bộ dữ liệu nghiệp vụ |

Các mốc chính gồm `9ee8aec` (3A), `1837f29` và `6147e8f` (3B và D16), `c044337` (D17 và quy tắc chuyển nội bộ) và `937b62c` (sửa UI 3A/3B).

### Đã kiểm thử

- Vitest có các bộ `import-backend`, `import-transfers`, `reconciliation-backend`, `rules-alerts-backend`, `wave3-backend`, `backup-gzip` và `seed-wave3`. Chúng kiểm nhập trùng, thứ tự sao kê, chia tiền, tính tiền thực chịu, round-trip backup, khớp hash lúc khôi phục và giới hạn giải nén. Playwright có `wave3-import`, `wave3-reports` và `wave3-data`, gồm các luồng nhập, đối soát, chia tiền, xuất và khôi phục. [Rà backend 3A](reviews/w3-import.md) · [Rà backend 3B](reviews/w3-backend-d18.md)
- Vòng 4 báo 7 mục `IMP-1–7` (1 high, 3 medium, 3 low). Đã sửa tại `0d1cc23`: giới hạn quy tắc regex và tệp, đối soát theo ngày, nhập chuyển nội bộ, dọn lô nháp, kiểm ngày và đầu vào gợi ý. [Báo cáo vòng 4](reviews/w3-import.md)
- Vòng 6 trên 3B và D18 báo 4 mục `R6-1–4` (2 medium, 2 low). Đã sửa cả bốn ở `ec0185d`, gồm stream CSV (`R6-3`) và giới hạn cột được sửa qua cổng sổ cái (`R6-4`). [Báo cáo vòng 6](reviews/w3-backend-d18.md)
- Rà ảnh báo 10 mục `UI3-1–10` (1 high, 8 medium, 1 low). Đã sửa ở `937b62c` và chụp lại ảnh desktop/mobile, gồm đối soát đúng khoảng đang xem, hai chế độ báo cáo, nhập CSV và số đếm lúc khôi phục. [Rà ảnh Đợt 3](design/review-w3-screenshots.md)

### Còn lại / giới hạn

- CSV nhập tối đa 3 MB. Khôi phục có giới hạn 4 MB dữ liệu nén trên đường truyền và 50 MB sau giải nén. Xác nhận thay dữ liệu nghiệp vụ bằng nội dung đã xem trước. [D16–D17](decisions.md#nhật-ký-quyết-định-bổ-sung)
- Chuỗi kiểm định tích hợp cuối theo D22 còn chờ. Nhật ký điều phối còn nêu kiểm bấm đúp `confirmDetach` đồng thời. E2E tại mốc bàn giao đã có ca xác nhận gỡ liên kết sau cảnh báo. [Nhật ký điều phối](agents/COORDINATOR-STATE.md)

## Máy tính lãi tiết kiệm

### Đã chạy được

| Route | Chức năng |
| --- | --- |
| `/tiet-kiem`, `/tiet-kiem/so-sanh` | Tính và so sánh bốn cách gửi, lãi sau thuế, tiền rút được và lịch dòng tiền |
| `/tiet-kiem/tinh-nguoc`, `/tiet-kiem/lai-suat` | Tìm mức góp hoặc thời hạn, cấu hình bảng lãi theo kỳ hạn |
| `/tiet-kiem/dao-han`, `/tiet-kiem/da-luu` | Lịch đáo hạn, nhắc và mở lại kịch bản |

Sáu màn, backend và migration `0012_savings.sql` đã tích hợp ở `08534bb`. `1500c5a` chuyển các ô tiền tiết kiệm sang ô nhập chung của sổ. Kết quả mô phỏng được lưu thành kịch bản riêng.

### Đã kiểm thử

- Unit `engine`, `rate-tax`, `rules`, `solve-compare` kiểm ACT/365, làm tròn và thuế, đáo hạn, so sánh, gợi ý và nghiệm nguyên. `tests/integration/savings-backend.test.ts` kiểm lưu, đọc và vận hành qua backend. `e2e/savings-calculator.spec.ts` bao phủ tính, so sánh, tính ngược, bảng lãi, lưu và nhắc, trạng thái trống và axe. [Quy tắc tiết kiệm](design/savings-rules.md)
- Rà 12 ảnh desktop/mobile báo 5 mục medium `SAV-1–5`: lịch góp, cảnh báo và thanh khoản, nhãn hạn mục tiêu, tiền thực nhận khi tái tục và nhịp trả lãi trên bảng mobile. Báo cáo đã merge ở `63a4937`. Việc sửa theo báo cáo được giao riêng và còn chờ tích hợp tại mốc bàn giao. [Rà ảnh tiết kiệm](design/review-savings-screenshots.md)

### Còn lại / giới hạn

- D15a để lại cho giai đoạn 2 bảng lãi rút sớm theo bậc, số gửi tối thiểu và bước gửi, bảng lãi theo ngày hiệu lực để tái tục, và G11 (cảnh báo bảo hiểm tiền gửi cần dữ liệu theo tổ chức và người gửi). Giai đoạn 1 dùng ngày lịch, giả định lãi suất tái tục giữ nguyên và dùng lãi không kỳ hạn để ước tính rút sớm khi có cấu hình.
- Còn kiểm định full-stack theo D22 và kiểm các trạng thái VND, kết quả tính theo quỹ, nhắc/xóa và bảng lãi thay đổi mà bộ ảnh hiện tại chưa thể hiện. [D15a](decisions.md#nhật-ký-quyết-định-bổ-sung) · [Rà ảnh tiết kiệm](design/review-savings-screenshots.md)

## Đơn vị tiền JPY/VND

### Đã chạy được

- `/chao-mung` cho chọn JPY (mặc định) hoặc VND. `/cai-dat` cho giữ nguyên số khi đổi ký hiệu hoặc xem trước quy đổi theo tỷ giá tự nhập rồi xác nhận. Quy đổi ghi nguyên tử, tạo lịch sử và cờ xem lại kỳ đã chốt. `/api/export/transactions.csv` dùng tiêu đề theo đơn vị hiện tại. `/tiet-kiem/da-luu` giữ đơn vị của từng kịch bản lúc lưu.
- Migration `0010_currency.sql`, giao diện ở `f3f25e5`, chỉnh backend và hợp đồng ví dụ/lịch sử ở `1500c5a`. [Thiết kế JPY/VND](design/currency-spec.md)

### Đã kiểm thử

- `tests/integration/currency-change.test.ts` và `tests/review/currency-review.test.ts` kiểm xem trước, gửi lại, đồng thời, làm tròn theo nhóm và số tiền đang giữ của quỹ. `e2e/currency.spec.ts` kiểm giữ nguyên 36.000, quy đổi với 1 JPY = 180 VND và giữ nhãn đơn vị kịch bản tiết kiệm. Vòng 6 đã sửa `R6-1/2` (2 medium) và `R6-4` (1 low) liên quan đến đổi đơn vị ở `ec0185d`. [Báo cáo vòng 6](reviews/w3-backend-d18.md)
- Rà 12 ảnh báo 6 mục `CUR-1–6` (1 high, 5 medium). `1500c5a` đã đưa dữ liệu lịch sử/số kỳ bị ảnh hưởng và ví dụ vào hợp đồng để UI sử dụng, đồng thời cập nhật CSV và thông báo server. Nhóm sửa UI và ràng buộc xác nhận theo bản xem trước `CUR-1` vẫn thuộc đợt sửa riêng, chờ tích hợp. [Rà ảnh JPY/VND](design/review-currency-screenshots.md)

### Còn lại / giới hạn

- D18 dùng một đơn vị cho toàn bộ sổ và giữ múi giờ Tokyo. Đa tiền tệ theo từng tài khoản và tỷ giá tự động nằm ngoài phạm vi.
- Cần hoàn tất `CUR-1–6` và định dạng tiền trên các màn Đợt 2, sau đó kiểm luồng VND → JPY, tỷ giá sai, làm tròn về 0, tải sao lưu lỗi và trạng thái sau xác nhận theo báo cáo. [Rà ảnh JPY/VND](design/review-currency-screenshots.md) · [Nhật ký điều phối](agents/COORDINATOR-STATE.md)

## Giai đoạn "AI làm trung tâm" (v1.1.0, 2026-12-15)

Thiết kế: `docs/superpowers/specs/2026-12-14-ai-center-design.md` và `2026-12-15-month-plan-loans-design.md`. Đối chiếu từng yêu cầu của chủ dự án với việc đã làm: `docs/agents/BACKLOG-2026-12-15.md`. Báo cáo UX: `docs/reviews/ux-audit-2026-12-14.md`.

### Đã chạy được
- **Trợ lý AI chỉ dùng Cloudflare Workers AI** (`@cf/qwen/qwen3.8-27b`, D24a/D24b). Đã bỏ Groq. Mỗi lượt gửi khoảng 3.300 token cố định. Hóa đơn chỉ cần một lượt gọi, phần chia thuế do code tự tính. Câu trả lời hiển thị Markdown an toàn. Thẻ đề xuất sửa được trước khi Xác nhận. Có nhập bằng giọng nói và AI gán danh mục khi nhập CSV.
- **AI làm được mọi việc người dùng làm** (parity, `tests/ai/parity.test.ts`). Có 21 công cụ, thẻ "Mở form điền sẵn" (`?ai=1&form=…`), và loại trừ có lý do cho sao lưu, khôi phục, mật khẩu, đổi đơn vị.
- **Tư vấn tất định (D25/D25a/D25b)**:
  - Đánh giá tháng, phân bổ mặc định 50/30/20 (nhu cầu ≤ 50%, xô 20% gồm trả nợ được giữ trước).
  - Hỏi đầu kỳ "tháng này cần dùng gì, tối đa bao nhiêu". Khoản đặc biệt lấy từ sở thích, rồi mới tới tiết kiệm.
  - Tự phân bổ và tự bù khi chi lố, kèm nhật ký "AI đã làm" và Hoàn tác. Tiền thừa kỳ này thành tiết kiệm kỳ sau.
  - Không bao giờ làm Chưa phân bổ âm. Áp dụng lại chỉ ghi phần chênh.
- **Giao diện AI làm trung tâm (D26/D30/D31)**:
  - Trang chủ có ô hỏi, số chính kèm "≈ ¥X/ngày", thẻ kế hoạch tháng và dải nhắc hạn.
  - Panel trợ lý mở ở mọi trang (Ctrl/⌘K). Trên mobile, nút AI nằm giữa thanh dưới.
  - Thêm chi nhanh. Thiết lập lần đầu hỏi lương và lịch thẻ.
  - Có quy đổi phụ ≈ ₫ và lối tắt PWA.
  - Đã gộp Tổng quan (chuyển hướng 307). Mẫu ngân sách thành liên kết phụ.
- **Cho vay và đang nợ (D27)**: tài khoản vay gắn người. Đưa và nhận tiền là chuyển nội bộ. Có hạn trả và nhắc hạn. Khoản trả đến hạn đưa vào dự báo dòng tiền và xô 20%. Xóa được nợ khó đòi và khoản nhập nhầm (có Hoàn tác).
- **Chuyển giữa các hũ (D29)**: hạn mức danh mục ↔ Chưa phân bổ/Tiết kiệm ↔ quỹ mục tiêu. Thao tác nguyên tử, không để hũ âm, có Hoàn tác.
- **Sửa theo UX audit**: 4 lỗi P0 đều đã sửa (áp dụng phương án, nạp quỹ hai lần, ¥ trong sổ VND, thẻ gợi ý cũ), cùng các mục P1/P2 theo bảng đối chiếu. Thêm tùy chọn lương về sớm khi trùng cuối tuần hoặc ngày lễ Nhật (D28), mặc định bật.

### Đã kiểm thử
- Kiểm thử sống trên Cloudflare (`LIVE_AI=1 pnpm vitest run tests/live`): 13 câu mẫu, sau các bản sửa đều đạt. Câu kế hoạch tháng ban đầu chọn nhầm công cụ kế hoạch dòng tiền và chọn sai kỳ; đã sửa, kiểm thật lại thì đúng. Gồm hỏi số liệu, ghi giao dịch, chuyển hạn mức, hướng dẫn, tiết kiệm (nêu nguồn và có thẻ áp dụng), phân bổ, mục tiêu, hóa đơn, kế hoạch tháng (đúng kỳ), chuyển hũ, cho vay, nhật ký AI. Mỗi câu mất 4–22 giây, khoảng 250–500 neurons. Gói Free có 10.000 neurons/ngày, khoảng 30 câu.
- Cổng cuối: xem bảng "Cổng kiểm tra cuối v1.1.0" bên dưới.

### Còn lại / giới hạn
- Gói Cloudflare Free khoảng 30 câu/ngày, reset 9:00 sáng giờ Tokyo. Hết lượt thì các số theo luật vẫn chạy.
- Lịch trả góp và đổi bên kia của khoản vay chỉ sửa được qua form. AI dẫn tới form điền sẵn.
- Khoảng trống sở thích cho khoản đặc biệt được tính trên hạn mức cả kỳ, không trừ phần đã tiêu trong kỳ.

### Cổng kiểm tra cuối v1.1.0

| Cổng | Kết quả |
|---|---|
| `pnpm typecheck`, `pnpm lint` | đạt |
| `pnpm test` (Vitest) | 1.680 đạt, 14 bỏ qua (kiểm thử sống chỉ chạy với `LIVE_AI=1`), 0 lỗi; test parity AI đạt |
| `pnpm test:acceptance` | 57/57. Ca lịch lương 31 được cập nhật theo D28 (28/02/2027 là Chủ nhật nên tiền về 26/02; ranh giới kỳ giữ 28/02) |
| `pnpm build` | đạt |
| `pnpm test:e2e` (desktop, mobile, CSP production) | 181 đạt, 0 lỗi |
| `pnpm check:secrets` | sạch |
| Migrate DB trống 0000→0019 + seed | đạt; `drizzle-kit generate` báo không có thay đổi schema |
| Kiểm thử sống Cloudflare | 13 câu mẫu đạt sau các bản sửa |

## Vai trò thực tế

| Vai trò | Người thực hiện |
| --- | --- |
| Điều phối và nghiệm thu | Claude Opus 5.5 trong phiên điều phối Orca, thay Fable theo D0. Phân công, xử lý quyết định nghiệp vụ, merge vào `develop` và ghi kết quả nghiệm thu. |
| Kỹ sư | Worker Claude Opus 5.5 và Sonnet 5.5 làm nền móng, auth/deploy, backend, frontend và máy tính tiết kiệm trong các worktree riêng. Theo D21, dùng tài khoản Claude đang chọn, rồi tài khoản Claude còn lại khi gần hết hạn mức, rồi Codex khi cả hai gần hết. Codex đã làm phần backend D18 còn lại, dùng chung ô nhập tiền tiết kiệm và bàn giao tài liệu. |
| Thiết kế, nội dung và rà ảnh | Worker Codex phụ trách bản thiết kế, nội dung tiếng Việt, ý tưởng và quy tắc tiết kiệm, thiết kế JPY/VND, hướng dẫn sử dụng và rà ảnh các đợt. Worker frontend dựng giao diện và chụp ảnh từ ứng dụng. |
| Kiểm định độc lập | Worker Claude Opus 5.5 riêng rà bảo mật, nền móng, frontend Đợt 1, backend các đợt và viết bộ nghiệm thu. D21 tiếp tục ưu tiên Claude cho vai trò này. |
| Phát hành | Chủ dự án phụ trách tài khoản Google, Turso và Vercel, cùng việc triển khai thực tế. |

Chi tiết phân vai, mốc tích hợp và việc đang theo dõi nằm trong [D0 và D21](decisions.md) và [nhật ký điều phối](agents/COORDINATOR-STATE.md).

## Quyết định chính

| Mã | Tóm tắt |
| --- | --- |
| D1 | Node 24, pnpm, Next App Router trên Node, TypeScript strict, Drizzle/libSQL. Ghim phiên bản dependency. |
| D2 | Frontend gọi query/action qua hợp đồng chung, repository sở hữu truy cập DB và domain giữ logic thuần. |
| D3 | Lưu tiền dạng số nguyên an toàn có giới hạn, định dạng theo đơn vị sổ. D18 bổ sung VND cho mô hình ban đầu dùng JPY. |
| D4 | Ngày Tokyo, khoảng nửa mở, giữ mốc kỳ đã tạo. D4a chọn bộ lọc mặc định, D4b giới hạn ngày nghiệp vụ 2000–2100, D4c lấy đúng kỳ đã lưu hoặc lịch có hiệu lực tại ngày neo. |
| D5 | Ghi giao dịch nguyên tử, có idempotency, xóa mềm và lưu trữ. Trả thẻ và nạp PASMO là chuyển nội bộ. |
| D6 | Sổ cái phân bổ chỉ thêm, đảo bằng movement mới, chốt bằng snapshot và cờ xem lại. D6a tạo hạn mức từ danh mục, D6b chia theo tỷ lệ ngày cho kỳ chuyển tiếp. |
| D7 | Số còn tiêu được dựa trên thanh khoản, thu xác nhận, chi dự kiến và khoản dự phòng đến trước ngày lương. D7a cho chỉnh tầm nhìn dự báo thêm. |
| D8 | Better Auth với Google, chỉ email đã xác minh khớp `OWNER_EMAIL`, kiểm cổng chủ sở hữu ở mọi điểm vào. Dev-login giới hạn ở môi trường dev. |
| D9 | Env và secret phía server. D9a đặt Functions ở `hnd1`, DB gần Tokyo, gom truy vấn ghi và lọc phạm vi ở SQL. |
| D10 | Unit, tích hợp trên DB đã migrate, nghiệm thu độc lập và e2e desktop/mobile. |
| D11 | Fixture hư cấu theo ngày Tokyo, có ca ngân sách bắt buộc. Seed có kiểm tra đích và reset dùng chung quy tắc xóa dữ liệu nghiệp vụ. |
| D12 | Giao diện tiếng Việt, ngày theo ngày/tháng, thêm năm khi cần phân biệt. |
| D13 | Trả thẻ FIFO, mẫu dùng lương thực nhận hoặc kế hoạch có nhãn, hoàn tiền theo ngày hoàn, nhập CSV có khóa chống trùng, backup JSON có phiên bản. |
| D14 | Khoản giữ/rút quỹ vào cột Chuyển vào/ra, đối soát dùng khoảng nửa mở ở contract, tích hợp migration sau nền Đợt 1 và loại bảng guard khỏi backup. |
| D15 / D15a | Máy tính tiết kiệm dùng ACT/365, thuế và làm tròn theo sản phẩm, so sánh trên dòng góp tương đương, tính ngược bằng mô phỏng số nguyên. D15a quy định rút trước hạn, tái tục, lợi suất theo dòng tiền có ngày và phần giai đoạn 2. |
| D16 | Khôi phục yêu cầu nội dung cùng hash của bản xem trước. Giữ ID dòng tách khi sửa và hỏi trước khi gỡ liên kết. Reset và khôi phục dùng chung hàm xóa dữ liệu. |
| D17 | Giới hạn tải lên theo body Vercel. CSV 3 MB, backup gzip tối đa 4 MB trên đường truyền và giải nén tối đa 50 MB. |
| D18 | Chọn một đơn vị JPY/VND cho cả sổ. Giữ số hoặc quy đổi theo tỷ giá tự nhập, làm tròn half-even và phân phần dư lớn nhất cho nhóm. Kịch bản tiết kiệm giữ đơn vị đã lưu. |
| D19 | Lần định kỳ và nghĩa vụ trả thẻ, kể cả dư nợ đầu, được tính khi đọc. Chỉ ghi ngoại lệ hoặc thao tác rõ ràng của người dùng. |
| D20 | Giao dịch đủ tiền khớp toàn bộ. Nếu thiếu tiền, phải chọn giữ phần còn lại trong dự báo hoặc đóng khoản. Cảnh báo khi số tiền lệch trên 20%. Trạng thái tích hợp xem ở Đợt 2. |
| D21 | Ưu tiên hai tài khoản Claude lần lượt cho kỹ sư, dùng Codex khi cả hai gần hết hạn mức. Ưu tiên Claude cho kiểm định độc lập. |
| D22 | Worker kiểm phần sửa trong lúc làm, cuối task chạy Vitest toàn bộ và e2e đúng màn. Điều phối chạy lint/typecheck sau mỗi merge và cổng đầy đủ trước phát hành. Kiểm định còn lại gộp một lượt nhẹ cho lỗi nghiệp vụ hoặc bảo mật high trở lên. |
| D20a | Phần còn lại khi khớp một phần luôn bằng kế hoạch − giao dịch, tính lại khi bỏ khớp, khớp lại, xóa hoặc sửa. Lựa chọn giữ/đóng được lưu (migration 0014). |
| D23 | Phiên bản tiền `money_epoch`: mọi thao tác ghi tiền gửi kèm phiên bản; lệch thì CONFLICT, tránh ghi số theo đơn vị cũ sau khi đổi JPY/VND. |

Nguồn và các quyết định bổ sung được ghi trong [nhật ký quyết định](decisions.md). Công thức và ví dụ cụ thể nằm ở [quy tắc tính toán](calculation-rules.md) và [hợp đồng dữ liệu](contracts.md).

## Cổng kiểm tra cuối

Điều phối điền theo đúng commit đã tích hợp các thay đổi cuối. Mốc lịch sử `0bcb557` có 1.317 test, 57/57 kịch bản nghiệm thu và build đạt theo [nhật ký điều phối](agents/COORDINATOR-STATE.md).

| Kiểm tra | Kết quả bản bàn giao cuối |
| --- | --- |
| Commit và ngày chạy | `a870b6f` trên `develop` (nội dung code giống tag `v1.0.0`), 2026-12-14 khoảng 01:20 JST, máy local Linux, Node 24.24.0, pnpm 12.29.0 |
| `pnpm lint`, `pnpm typecheck` | Đạt, 0 lỗi |
| `pnpm test` | 82 file, **1.347 đạt**, 0 lỗi, 1 bỏ qua (bài đo hiệu năng chỉ chạy khi `REVIEW_PERF=1`). Không còn test `it.fails` nào: mọi lỗi kiểm định đã sửa và giữ làm test hồi quy |
| `pnpm test:acceptance` | **57/57 đạt**, gồm ca bắt buộc ¥30.000/¥36.000, gửi lại và gửi song song |
| `pnpm db:migrate` trên DB thử và `pnpm db:seed` | DB SQLite mới: áp 0000 → **0014** sạch. `db:seed --reset` chạy được. `db:overview` in đúng "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000" |
| `pnpm build`, `pnpm check:secrets` | Build đạt, mọi route động (cần cho CSP nonce). `check:secrets` **sạch** trên cây làm việc, lịch sử git và `.next/static` |
| `pnpm test:e2e` | **132 đạt, 0 lỗi**, 102 bỏ qua (ảnh chụp chỉ chạy khi `SCREENSHOTS=1`, cùng các ca chỉ dành cho một thiết bị). Gồm desktop 1440×900, mobile 390×844 và CSP production (`next start`). Lỗi "digest" trong log dev là nhiễu do Playwright đóng trang khi stream RSC chưa xong (xem `reviews/dev-stream-digest.md`) |
| `pnpm smoke -- --url <url>` và kiểm tay Google trên Preview/Production | **Chưa chạy**: cần chủ dự án cấu hình Turso, Vercel và Google (xem bên dưới). Đã chạy được `pnpm smoke` trên `next start` local |

### Kiểm định cuối (D22) và bản sửa

Lượt kiểm định nhẹ cuối (`reviews/final-light.md`) tìm ra **6 lỗi nghiệp vụ high**, đều đã sửa và có test hồi quy:

- **FIN-1** — D23 phiên bản tiền: form mở trước khi đổi đơn vị không thể ghi số theo đơn vị cũ; server trả CONFLICT `currency_changed`.
- **FIN-2, FIN-3, FIN-6** — D20a vòng đời phần còn lại khi khớp một phần: khớp lại, xóa, sửa giao dịch đều tính lại phần còn lại trong cùng transaction. Migration 0014 lưu lựa chọn giữ/đóng.
- **FIN-4, FIN-5** — máy tính tiết kiệm: áp đúng điều khoản của kỳ hạn được tự chọn; lưu kịch bản phải khớp đơn vị lúc tính.

Khi chạy e2e cuối còn phát hiện thêm một hồi quy: layout dựng lại toàn bộ app khi phiên bản tiền đổi, làm mất kết quả khôi phục. Đã sửa ở `a870b6f`.

## Triển khai do chủ dự án thực hiện

**Cập nhật v1.1.0 (bắt buộc trước khi promote):**
1. Sao lưu Turso, rồi chạy `pnpm db:migrate` lên Turso dev, sau đó production: migration mới **0015_advisor → 0019_loans_deleted** (đánh giá tháng, tự động, lương về sớm, vay nợ).
2. Vercel env (Production + Preview): đặt `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_API_TOKEN` (Secret); **xóa** `GROQ_API_KEY`, `GROQ_MODEL` và các biến `GROQ_*`. Tùy chọn `AI_INPUT_TOKEN_BUDGET`, `AI_MAX_COMPLETION_TOKENS`, `AI_MAX_WAIT_SECONDS`, `AI_REASONING_EFFORT` (mặc định đã hợp gói Free). `maxDuration` trang trợ lý 120 giây cần Vercel Fluid Compute (mặc định bật).
3. **Đổi key Groq và token Cloudflare** đã từng dán vào chat. Tạo token Workers AI mới theo `docs/deploy.md`.


**Blocker triển khai thật.** Nhóm bàn giao chưa có tài khoản hoặc secret của chủ dự án cho Turso, Vercel và Google Cloud. Vì vậy chưa chạy migration và smoke trên Turso thật, deploy Vercel hay kiểm Google OAuth với tài khoản thật trên các domain triển khai.

1. Tạo hai DB Turso ở Tokyo (`nrt` hoặc vùng gần Tokyo nhất có sẵn) và token riêng theo DB cho Production và Preview/dev.
2. Nối repo với project Vercel, gán domain Production và domain Preview cố định, bật Deployment Protection cho Preview. Xác nhận Functions ở `hnd1` theo `vercel.json`.
3. Tạo Google OAuth web client. Đăng ký `/api/auth/callback/google` trên từng domain dùng để đăng nhập, thêm email chủ sở hữu vào Test users nếu dùng Testing.
4. Đặt env theo scope Vercel. Production dùng DB và token prod, Preview dùng DB và token dev, mỗi môi trường có `BETTER_AUTH_SECRET` riêng, URL đúng domain, Google credentials và `OWNER_EMAIL`. Preview và Production tắt `AUTH_DEV_LOGIN` và bỏ `APP_FIXED_NOW`. Development có thể dùng file SQLite/libSQL.
5. Tạo backup Turso trước migration (điểm khôi phục hoặc bản dump mã hóa) và thử khôi phục vào DB riêng. Áp dụng `pnpm db:migrate` thủ công lên Turso dev, chạy smoke và kiểm Google trên Preview. Khi đạt, migrate production trước khi promote.
6. Chạy `pnpm smoke -- --url https://<domain-production>` sau promote. Kiểm bằng trình duyệt rằng chủ sở hữu vào được, tài khoản Google khác bị từ chối, thêm/xóa một giao dịch thử cập nhật số dư đúng. Ghi kết quả và thời gian chuyển/ứng ngân sách trên Turso dev vào runbook.

Lệnh đầy đủ, cách khôi phục khi migration lỗi và quy trình rollback nằm trong [hướng dẫn triển khai](deploy.md). Tệp cấu hình mẫu và các lệnh chạy local nằm ở [README](../README.md).
