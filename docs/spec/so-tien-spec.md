# Đặc tả gốc: Sổ Tiền với Turso

> Bản chép nguyên văn yêu cầu của chủ dự án (2026-12-13). Đây là nguồn sự thật cho mọi agent.
> Các quyết định kỹ thuật bổ sung của điều phối nằm ở `docs/decisions.md`.
> Ghi chú vai trò thực tế: điều phối = Claude Opus 5.5 (thay Fable, chủ dự án đồng ý);
> thiết kế = worker Codex (model GPT của OpenAI) thay ChatGPT (chủ dự án đồng ý).

Bạn là **Claude Fable**, agent điều phối dự án. Hãy biến đặc tả dưới đây thành một web quản lý tài chính cá nhân chạy được. Đọc repo, kiểm tra môi trường, giao việc theo đúng vai trò, tích hợp kết quả và kiểm chứng từng luồng chính. Hoàn thành MVP trước, rồi triển khai các đợt tiếp theo theo thứ tự. Sau mỗi đợt, ghi rõ phần đã chạy được, phần đã kiểm thử và phần còn lại.

## 1. Chia việc giữa các agent

| Vai trò | Model hoặc công cụ | Trách nhiệm |
|---|---|---|
| Điều phối và nghiệm thu | **Claude Fable**, ưu tiên phiên bản Fable có sẵn trên công cụ đang dùng | Đọc repo, làm rõ giả định, chia task, thống nhất luồng dữ liệu, quản lý phụ thuộc, rà diff, xử lý xung đột, nghiệm thu và quyết định khi nào đủ điều kiện để triển khai |
| Kỹ sư triển khai | **Claude** như Sonnet hoặc Opus, chọn model Claude có sẵn | Toàn bộ code: frontend, backend, Turso, migration, auth, business logic, chart, tích hợp asset, test, CI và hướng dẫn triển khai. Có thể tách Claude backend và Claude frontend khi phạm vi tệp rõ ràng |
| Thiết kế và sáng tạo | **ChatGPT** | UI/UX, bố cục, hệ thống màu và chữ, nội dung tiếng Việt, microcopy, trạng thái trống/lỗi, ý tưởng sáng tạo, hình ảnh/icon nếu thật sự cần và đánh giá ảnh chụp giao diện |
| Kiểm định độc lập | **Một agent Claude riêng**, do Fable giao việc | Rà nghiệp vụ, bảo mật và chất lượng code từ diff, chạy test, ghi lỗi theo mức độ. Agent triển khai sửa lỗi. Fable xác nhận lại bằng kết quả chạy |

**Quy trình giao việc**

1. Fable chốt mục tiêu, phạm vi và tiêu chí nghiệm thu cho từng task. Brief cho mỗi agent gồm file/phạm vi được sở hữu, đầu ra, việc phụ thuộc và điều kiện hoàn thành.
2. ChatGPT trả về đặc tả thiết kế gồm sơ đồ các màn hình, bố cục desktop/mobile, design tokens, nội dung từng trạng thái và hướng dẫn asset. Claude dùng tài liệu đó để hiện thực hóa giao diện. ChatGPT rà ảnh chụp desktop/mobile sau khi có giao diện chạy được.
3. Claude xây dựng lớp dữ liệu và logic ngân sách song song với công việc thiết kế. Phối hợp qua hợp đồng dữ liệu và fixture giả lập dùng chung. Nếu có nhiều Claude kỹ sư cùng làm, tách file hoặc worktree rồi để Fable tích hợp tuần tự.
4. Agent kiểm định trả nhận xét kèm file, hành vi quan sát được, kết quả mong đợi và lệnh kiểm tra phù hợp. Fable giao lại lỗi cho Claude, rồi chạy lại bộ kiểm tra trước khi chốt.
5. Kiểm tra model thực tế trên công cụ đang dùng. Nếu công cụ chỉ hỗ trợ model cha hoặc không gọi trực tiếp ChatGPT, Fable xuất brief tương ứng để người dùng chuyển sang ChatGPT/Claude riêng. Tiếp tục việc độc lập trong lúc chờ. Nếu không có Fable trong công cụ hiện tại, xin người dùng chạy phiên điều phối ở nơi có Fable. Chỉ ghi nhận một lượt giao việc đã hoàn thành khi có đầu ra thật từ agent tương ứng.

Các AI trên phục vụ quá trình xây dựng. **Ứng dụng hoàn chỉnh không gọi LLM, không cần khóa OpenAI/Anthropic và không có chatbot.** Phân loại, gợi ý, cảnh báo và dự báo chạy bằng công thức, lịch và quy tắc minh bạch. Chỉ dùng số liệu giả lập trong brief và ảnh chụp gửi cho agent.

## 2. Sản phẩm cần xây

**Sổ Tiền** là web tiếng Việt, ưu tiên dùng JPY và múi giờ **Asia/Tokyo**, dành cho một chủ tài khoản. Giao diện phải dùng được khi ngồi phân tích trên máy tính lẫn khi nhập khoản chi nhanh trên điện thoại.

Trang tổng quan phải trả lời được:

- Tôi đang có bao nhiêu tiền, và còn dùng được bao nhiêu đến kỳ lương?
- Tôi đã tiêu gì, ở đâu, và vì sao chi nhiều hoặc ít hơn kỳ trước?
- Khoản nào cần trả sắp tới, và số dư thấp nhất dự kiến rơi vào ngày nào?
- Nếu tháng này tiêu vượt, tôi lấy tiền từ đâu và ngân sách kỳ sau còn bao nhiêu?

Dùng dữ liệu mẫu hư cấu có tiền thuê nhà, ăn uống, siêu thị, tàu điện, PASMO và thẻ tín dụng. Người dùng thật tự nhập thu nhập thực nhận và ngày lương; ví dụ ngày 25 chỉ là thiết lập mẫu.

## 3. Stack và triển khai

- Nếu repo đã có stack phù hợp, giữ cấu trúc hiện tại. Với repo trống, chọn **Next.js App Router + TypeScript strict + Tailwind CSS + shadcn/ui**, Recharts cho biểu đồ và Zod cho kiểm tra dữ liệu. Dùng Node.js runtime ở phần cần driver.
- **Turso Cloud là cơ sở dữ liệu production.** Dùng SQLite/libSQL với Drizzle ORM và driver `@libsql/client` theo tài liệu Turso. Giữ schema/migration trong Git, pin dependency phù hợp và dùng package manager sẵn có. Local/test dùng SQLite/libSQL riêng hoặc Turso dev riêng. Dữ liệu preview tách khỏi production.
- `TURSO_DATABASE_URL` và `TURSO_AUTH_TOKEN` chỉ nằm phía server. Các truy vấn được tham số hóa. Dùng constraints và transaction nguyên tử cho cập nhật nhiều bản ghi. Tạo `.env.example` bằng placeholder và tài liệu cấu hình.
- URL triển khai có thể mở từ internet, dữ liệu thật chỉ dành cho chủ tài khoản đã xác thực. Dùng giải pháp auth được duy trì, ưu tiên OAuth Google nếu repo chưa có auth. Cho phép duy nhất định danh chủ sở hữu đã cấu hình và được nhà cung cấp xác minh. Kiểm tra quyền trên server ở mọi API, action, export và thao tác file. Tránh cache công khai cho dữ liệu tài chính. Bản demo công khai nếu có chỉ dùng fixture riêng.
- Dùng nền tảng deploy do người dùng chọn. Với repo mới, chuẩn bị hướng dẫn **Vercel + Turso** làm mặc định có thể đổi. Có quy trình migration, backup và smoke test sau deploy. Khi thiếu tài khoản, quyền publish hoặc secret, hoàn tất các bước local có thể thực hiện và ghi đúng bước còn thiếu. Chỉ publish khi người dùng yêu cầu thực hiện deploy.

## 4. Quy tắc dữ liệu và tiền

### Giao dịch, tài khoản và thời gian

- Lưu số tiền JPY bằng **số nguyên**, kiểm tra phạm vi an toàn. Lưu ngày nghiệp vụ theo ngày địa phương ở Nhật. Dùng UTC cho timestamp kỹ thuật. Mốc so sánh theo ngày sử dụng khoảng nửa mở, ví dụ kỳ 25/11–24/12 là từ đầu 25/11 đến trước đầu 25/12. Ngày lương 29–31 được dời về ngày cuối tháng nếu tháng đó ngắn hơn.
- Hỗ trợ tiền mặt, ngân hàng, ví/PASMO và thẻ tín dụng. Các loại giao dịch gồm thu, chi, chuyển, hoàn/điều chỉnh. Có số dư đầu kỳ, danh mục, cửa hàng, ghi chú và giao dịch tách dòng. Tổng các dòng tách phải khớp giao dịch. Các khoản đã có lịch sử dùng lưu trữ hoặc vô hiệu hóa khi phù hợp.
- Chuyển nội bộ giảm một tài khoản và tăng tài khoản kia như một thao tác nguyên tử. Nạp PASMO từ ngân hàng là chuyển nội bộ. Lượt tàu thanh toán bằng PASMO mới là khoản chi. Phí chuyển phát sinh được ghi riêng.
- Quẹt thẻ ghi chi tiêu vào ngày mua và tăng dư nợ. Ngày trích nợ thì tiền rời tài khoản ngân hàng và dư nợ giảm, báo cáo chi tiêu không cộng thêm lần nữa. Dự báo dùng ngày thanh toán, tránh tính lặp khoản mua và khoản trích.
- Tách **giao dịch thực tế**, **kế hoạch tiền vào/ra**, và **lịch sử phân bổ ngân sách**. Khi một kế hoạch đã khớp với giao dịch thật, liên kết hai bản ghi và loại phần dự kiến tương ứng khỏi dự báo. Sửa hoặc hủy giao dịch cập nhật các báo cáo liên quan. Dùng khóa idempotency hoặc unique constraints cho thao tác có thể gửi lại, gồm xác nhận nhập CSV, chuyển ngân sách và sinh kỳ định kỳ.

### Ngân sách hiện tại, chuyển dư và ứng kỳ sau

- Hỗ trợ ngân sách theo tháng dương lịch hoặc theo kỳ lương. Báo cáo có thêm chế độ tuần, quý và năm. Khi đổi cấu hình kỳ lương, giữ mốc của kỳ đã tạo và áp dụng lịch mới cho các kỳ tương lai theo quy tắc rõ ràng.
- Cho phép mỗi danh mục chọn cách xử lý phần dư: giữ sang kỳ kế tiếp, trả về tiền chưa phân bổ hoặc chuyển sang quỹ mục tiêu. Khoản vượt có thể được bù từ danh mục khác hoặc ứng từ một kỳ tương lai.
- Ở từng danh mục, thể hiện **hạn mức cơ bản**, **điều chỉnh hoặc ngoại lệ**, **tiền chuyển vào/ra**, **tiền ứng hoặc phải bù**, **đã chi** và **còn lại**. Dùng một nguồn tính cho cả dashboard và trang chi tiết. Chuyển ngân sách chỉ thay đổi phân bổ, còn bản ghi giao dịch và số dư tài khoản giữ đúng theo thanh toán thực tế.
- Mỗi khoản ứng có danh mục/kỳ hưởng, danh mục/kỳ chịu, số tiền, lý do và trạng thái. Kỳ chi nhận phần cấp thêm, kỳ nguồn bị trừ đúng một lần. Hiện cảnh báo khi làm kỳ nguồn thiếu ngân sách. Cho phép đảo một điều chỉnh với lịch sử rõ ràng, đồng thời ghi nhận thay đổi cần xem lại nếu kỳ đã chốt bị ảnh hưởng.
- Khi chốt kỳ hoặc chạy lại tác vụ chuyển dư, cùng một kỳ không sinh bản ghi trùng. Khoản đã dùng để bù trong kỳ không được chuyển dư lần nữa. Nếu dữ liệu thay đổi sau khi chốt, báo xung đột hoặc ghi điều chỉnh có thể kiểm tra, tránh tự sửa báo cáo đã chốt trong im lặng.

**Ca kiểm thử bắt buộc:** Kỳ A có hạn mức ăn ngoài ¥30.000, đã chi ¥36.000, chuyển ¥2.000 từ mua sắm và ứng ¥4.000 của kỳ B. Kỳ A ghi đã chi ¥36.000, hạn mức sau điều chỉnh ¥36.000, còn ¥0. Kỳ B có hạn mức gốc ¥30.000 và chỉ còn ¥26.000 trước các khoản chi mới. Gửi lại thao tác ứng vẫn chỉ trừ ¥4.000 một lần.

### Dòng tiền và số có thể tiêu

- Định nghĩa rõ phạm vi tài khoản thanh khoản được tính vào dòng tiền. Hiện **số dư hiện tại**, **số dư dự kiến theo ngày** và **tiền còn dùng được đến kỳ lương** thành ba chỉ số riêng.
- Với kỳ hiện tại, mặc định tính tiền có thể dùng từ số dư thanh khoản hiện tại cộng các khoản thu đã xác nhận sẽ đến trước kỳ lương, trừ các khoản phải trả đã biết trước kỳ lương và khoản dự phòng/quỹ cần giữ. Loại các khoản giữ tiền đã được tính như dòng tiền ra. Luôn cho bấm xem các dòng tạo nên con số. Số âm hiển thị là thiếu hụt, kèm ngày và khoản liên quan.
- Đường dự báo có các mốc đến hạn, ngày số dư thấp nhất và ngày lương tiếp theo. Nếu nhiều dòng cùng ngày, quy ước tính số dư cuối ngày. Tính năng **"Nếu mua món này?"** mô phỏng trên một bản kế hoạch tạm, nêu thay đổi về hạn mức và số dư thấp nhất, hỗ trợ chọn tiền mặt/thẻ và chỉ ghi khi người dùng xác nhận.

## 5. UI/UX và nội dung

**Tham khảo Figma:** [Finaity – Personal Finance Dashboard](https://www.figma.com/community/file/1699564495019965862) và [ảnh preview](https://dribbble.com/shots/27854100-Finaity-personal-finance-dashboard). Lấy ý tưởng từ cấu trúc điều hướng, phân cấp thẻ và cách đặt biểu đồ, rồi thiết kế chủ đề và component riêng cho Sổ Tiền.

Brief cho ChatGPT:

- Desktop dùng sidebar gọn với **Tổng quan, Giao dịch, Ngân sách, Dòng tiền, Quỹ mục tiêu, Báo cáo**. Mobile ưu tiên nút **Thêm giao dịch** trong tầm tay, form ngắn và nhập số tiện bằng bàn phím số.
- Tổng quan ưu tiên con số **Còn tiêu được đến kỳ lương**. Cạnh đó là số dư hiện tại và đã chi trong kỳ. Tiếp theo là dòng tiền thực tế/dự báo, ngân sách theo danh mục và dòng nổi bật **Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000**.
- Bộ lọc thời gian dùng cùng vị trí giữa các màn hình, có **Kỳ lương / Tháng / Quý / Năm** nơi phù hợp và hiển thị cả ngày bắt đầu lẫn kết thúc. Cho bấm số liệu để xem giao dịch tạo ra chỉ số và trở về mà vẫn giữ bộ lọc.
- Dùng kiểu chữ hỗ trợ đầy đủ dấu tiếng Việt, căn số theo cột và hỗ trợ keyboard/focus. Biểu đồ có chú giải, tooltip, giá trị truy cập được bằng bảng hoặc danh sách, và phân biệt thực tế/dự báo bằng nét liền/nét đứt. Tình trạng vượt ngân sách phải có chữ và số ngoài màu sắc.
- Thiết kế trạng thái chưa có dữ liệu, đang tải, lỗi, kỳ thiếu dữ liệu, số âm và xác nhận thao tác nhạy cảm. Chỉ dùng ảnh/illustration khi có ích, ví dụ ở màn chào mừng. Dashboard ưu tiên số liệu, icon chức năng và khoảng trắng. Nếu cần hình ảnh, ChatGPT phụ trách đề xuất hoặc tạo asset với dữ liệu giả lập.

## 6. Xây theo các đợt

### Đợt 1 · MVP dùng hằng ngày

1. Đăng nhập chủ sở hữu, thiết lập ngày lương, số dư đầu và danh mục.
2. CRUD tài khoản, thu/chi, chuyển nội bộ và lọc giao dịch theo ngày, tài khoản, danh mục.
3. Ngân sách theo kỳ, chuyển tiền giữa danh mục, chuyển dư và ứng kỳ tương lai, lịch sử phân bổ, ca mẫu ¥30.000 / ¥36.000.
4. Dashboard thực sự đọc từ Turso, gồm số dư, thu chi theo kỳ, ngân sách và tiền còn dùng từ các khoản kế hoạch nhập tay. Responsive, có fixture dev và test nghiệp vụ bắt buộc.

### Đợt 2 · Lập kế hoạch

- Hóa đơn định kỳ, lương thực nhận, quỹ mục tiêu, lịch thẻ và ngày trích nợ, khớp kế hoạch với giao dịch, dự báo theo ngày và mô phỏng mua sắm.
- **Phong bì** dựa trên danh mục có hạn mức. **Zero-based** có chỉ số tiền chưa phân bổ. **Pay yourself first** trích quỹ theo thứ tự ưu tiên đã chọn. **Sinking funds** chia mục tiêu theo số kỳ còn lại, xử lý phần dư do làm tròn vào kỳ cuối. **50/30/20** là mẫu tỷ lệ có thể chỉnh, tính trên thu nhập thực nhận. **Kakeibo** có câu hỏi phản tư và ghi chú cuối kỳ.
- Cho áp dụng mẫu sau khi xem trước. Có thể dùng nhiều phương pháp cùng lúc nếu chúng dùng chung phân bổ hiện có. Một đồng tiền giữ cho quỹ chỉ được tính một lần.

### Đợt 3 · Phân tích, nhập liệu và sao lưu

- So sánh tuần/kỳ/tháng/quý/năm, cùng mốc của kỳ trước và trung bình các kỳ đã hoàn tất. Xem khoản cố định, thiết yếu, linh hoạt và khoản một lần. Phân tích theo cửa hàng/danh mục với số lần mua, mức chi trung bình, tổng chi và giao dịch gốc.
- CSV có xem trước, mapping cột, lỗi từng dòng và chống trùng. Hỗ trợ UTF-8, kể cả BOM, và thêm CP932/Shift-JIS khi hỗ trợ sao kê tiếng Nhật. Dùng mã ngoài nếu có; fingerprint chỉ gợi ý trùng khi hai giao dịch hợp lệ có thể giống hệt nhau. Có đối soát theo tài khoản và ngày.
- Hoàn tiền, chi hộ, chia tiền, liên kết khoản nhận lại với giao dịch gốc. Báo cáo phân biệt biến động tiền trong ví và phần người dùng thực sự chịu. Thêm quy tắc gợi ý danh mục theo tên giao dịch và cảnh báo theo ngưỡng do người dùng đặt.
- Xuất CSV theo bộ lọc, backup JSON có phiên bản schema và restore có xem trước. Xác thực dữ liệu, quyền và thử round-trip trên dữ liệu mẫu; xử lý cả file lỗi và phiên bản không tương thích.

## 7. Nghiệm thu và bàn giao

- Kiểm thử logic kỳ lương qua cuối tháng, năm nhuận và ranh giới ngày Tokyo. Kiểm thử đổi cấu hình ngày lương rồi mở kỳ cũ.
- Kiểm thử chuyển tài khoản, PASMO, quẹt và trả thẻ, hoàn tiền, dữ liệu kỳ rỗng, số âm, sửa giao dịch cũ, chuyển dư và ứng ngân sách khi gửi lại hoặc cập nhật đồng thời.
- Kiểm thử người chưa đăng nhập và tài khoản khác chủ sở hữu với trang, API, action và export. Kiểm tra bundle trình duyệt, log, dữ liệu mẫu và lịch sử Git để bảo đảm không đưa token hoặc dữ liệu tài chính thật vào repo.
- Chạy lint, typecheck, test, build; chạy migration trên DB thử nghiệm và smoke test trên Turso dev nếu có cấu hình. Chạy các luồng chính trên desktop và mobile. Ghi đúng kết quả thực tế. Nếu một tính năng chưa có dữ liệu hoặc chưa triển khai, giao diện dùng trạng thái rõ ràng.
- Bàn giao repo chạy được, README, `.env.example`, schema/migrations, script seed an toàn cho dev, tài liệu quy tắc tính toán và bước deploy. Tổng kết từng đợt kèm lệnh đã chạy và blocker nếu có.
