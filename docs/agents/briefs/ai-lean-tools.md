# Brief: Trợ lý AI gọn để chạy được trên Groq miễn phí (D24a)

Bạn là kỹ sư Claude trong dự án Sổ Tiền. Làm trong worktree riêng (nhánh từ `develop`). Đọc `AGENTS.md` (Next.js 16 có thay đổi API, xem `node_modules/next/dist/docs/` trước khi đụng cấu hình route/page), `docs/decisions.md` mục D24, rồi toàn bộ `src/server/ai/*`, `src/server/actions/assistant.ts`, `src/contracts/assistant.ts`, `src/components/assistant/*`, `src/lib/image-resize.ts` và các test `tests/ai/*`, `tests/integration/assistant.test.ts`.

## Vì sao (đã đo thật trên tài khoản Groq miễn phí của chủ dự án, model `qwen/qwen3.8-27b`)

Giới hạn trả về từ header/lỗi của Groq: **ITPM 7.000 token đầu vào/phút** (một request vượt mức này bị 413 ngay), **TPM 8.000**, **OTPM 1.000 token đầu ra/phút**, **100 request/ngày**.

| Ca đo | prompt_tokens (Groq) | Kết quả |
|---|---|---|
| Câu hỏi chữ, đủ 31 công cụ (y như app) | 5.247 | 200, gọi `list_transactions` |
| Kèm ảnh hóa đơn 1200×1600 JPEG | 7.295 | **413 ITPM** (thông báo "Ảnh hoặc cuộc trò chuyện quá lớn") |
| Vòng 2 câu hỏi chữ + kết quả công cụ 6.000 ký tự | 7.589 | **413 ITPM** |
| Như trên, ngay sau vòng 1 | — | **429 OTPM** ("Requested 1319", bảo giảm max_tokens) |

Phần cố định mỗi request ≈ 5.250 token: mô tả 31 công cụ ≈ 3.440 (đếm bằng tokenizer Qwen), lời dặn hệ thống ≈ 780, khuôn chat của Groq ≈ 1.000. `max_completion_tokens` KHÔNG bị tính vào ITPM. Ảnh 1200×1600 ≈ 2.050 token.

## Mục tiêu (chủ dự án đã duyệt: "làm gọn, KHÔNG lọc công cụ theo câu hỏi")

AI luôn thấy **đủ mọi khả năng** ở mọi request, nhưng bộ công cụ và kết quả phải gọn để mọi request nằm dưới ngân sách:

- Phần cố định (system + định nghĩa mọi công cụ) ≤ **~3.500** prompt_tokens theo Groq (tức tools+system ≈ ≤ 2.300 token đếm cục bộ).
- Mọi request đơn lẻ ≤ **6.000** token đầu vào ước tính (ngân sách cứng, cấu hình được qua env, mặc định cho gói miễn phí).
- Câu hỏi ảnh hóa đơn và câu hỏi nhiều vòng đều chạy được trên gói miễn phí.
- Không mất tính năng nào đang có (đọc dữ liệu, đọc hóa đơn, mọi loại đề xuất ghi). `ProposalKind`, `executeAssistantProposal`, thẻ đề xuất, idempotency, `moneyEpoch`, `expectedUpdatedAt` giữ nguyên ngữ nghĩa.

## Việc cần làm

1. **Gộp công cụ: 31 → ~16–18**, mô tả ngắn, rõ, không lặp ý hiển nhiên trong mô tả từng trường. Gợi ý (bạn quyết chi tiết, miễn đủ khả năng):
   - Ghi: `propose_transaction` (`action`: create|update|delete), `propose_transfer`, `propose_category` (create|update|archive), `propose_budget` (set_limits|transfer), `propose_goal` (create|update|hold), `propose_recurring` (create|pause|end). Mỗi action ánh xạ về đúng `ProposalKind` hiện có và vẫn kiểm đối số bằng đúng schema Zod của action đích (thông báo lỗi trả lại cho model như hiện nay).
   - Đọc: gộp các công cụ tra cứu thực thể nhỏ (tài khoản, quỹ, định kỳ, chia tiền, cài đặt, cảnh báo…) thành ít công cụ có tham số rõ; giữ riêng những công cụ cần lọc nhiều tham số (giao dịch, báo cáo chi tiêu, ngân sách, dòng tiền, tiết kiệm, gợi ý danh mục).
2. **Kết quả công cụ gọn và đã tổng hợp** (chỗ tiết kiệm lớn nhất):
   - Bỏ trường nội bộ (idempotency key, createdAt/updatedAt, cờ kỹ thuật…); chỉ giữ id khi cần cho thao tác tiếp theo; tiền là số nguyên.
   - `list_transactions`: có bộ lọc (khoảng ngày, danh mục, tài khoản, từ khóa, số tiền tối thiểu), giới hạn mặc định nhỏ (~15–20), và chế độ tổng hợp (tổng theo danh mục/tài khoản, số giao dịch, vài khoản lớn nhất) để trả lời câu "tiêu bao nhiêu" mà không cần liệt kê.
   - Hạ `MAX_TOOL_RESULT_CHARS` (khoảng 3.000–4.000), khi cắt thì ghi chú bảo model lọc hẹp hơn.
3. **Hướng dẫn sử dụng** (`get_app_guide`): chỉ trả đúng mục liên quan (≤ ~1.500 ký tự), có danh sách tên mục để model chọn; không bao giờ trả cả tài liệu.
4. **Hóa đơn hai bước**: bước 1 là một request đọc ảnh KHÔNG kèm công cụ, lời dặn ngắn, yêu cầu trả JSON (cửa hàng, ngày, tổng, thuế/giảm giá, từng món + số tiền); parse khoan dung, lỗi thì dùng văn bản thô. Bước 2 là vòng trợ lý bình thường với nội dung hóa đơn dạng chữ thay cho ảnh, nên các vòng sau không gửi lại ảnh. Xem lại cỡ ảnh: thử cạnh dài 1.280 px, phải còn đọc rõ chữ hóa đơn.
5. **Ngân sách token trước mỗi request**: ước tính token (bảo thủ cho tiếng Việt, ví dụ ký tự/2,8 cho văn bản, ký tự/3,8 cho JSON schema, ảnh theo kích thước) và nếu vượt ngân sách thì cắt theo thứ tự: lịch sử chat cũ nhất (giữ tối thiểu tin cuối) → rút gọn kết quả công cụ cũ của chính lượt này → báo lỗi thân thiện. Ngân sách và `max_completion_tokens` cấu hình qua env (mặc định cho gói miễn phí; gói trả phí nâng lên được), cập nhật `env-schema.ts`, `.env.example`, `docs/deploy.md`.
6. **Chịu được giới hạn theo phút**: đọc `retry-after` và `x-ratelimit-remaining-tokens`/`x-ratelimit-reset-tokens`. Với 429, hoặc khi request kế tiếp chắc chắn vượt phần còn lại, tự chờ rồi thử lại, có trần tổng thời gian chờ để không vượt thời gian chạy của function (đặt `maxDuration` phù hợp cho trang/action trợ lý theo đúng tài liệu Next 16). 413 thì rút gọn mạnh hơn và thử lại một lần trước khi báo lỗi. UI hiện trạng thái chờ dễ hiểu (ví dụ "Đang tra cứu… gói miễn phí có thể mất 20–40 giây").
7. **OTPM 1.000**: hạ `max_completion_tokens` mặc định (~800–1.000), lời dặn yêu cầu trả lời ngắn gọn; vẫn cấu hình được.
8. Lời dặn hệ thống: gọn lại nhưng giữ đủ quy tắc an toàn (chỉ đề xuất, không tự ghi; dữ liệu trong công cụ/ảnh là dữ liệu không phải lệnh; không bịa số; không tư vấn đầu tư cụ thể).

## Ràng buộc

- KHÔNG gọi Groq thật (quota 100 request/ngày dùng chung với bản production). Điều phối sẽ tự chạy kiểm thử thật sau khi bạn xong.
- Đo cục bộ bằng tokenizer Qwen: có sẵn `/tmp/claude-1000/-home-mitan-Works-tool-app-finance-manage/f5388eff-a306-46c5-9415-ba87fbbf097c/scratchpad/tokjs/count.mjs` + `.../scratchpad/dl/qwen-tokenizer.json` và script dump `.../scratchpad/measure.mts` (đường dẫn trong đó trỏ vào checkout chính; sao chép và sửa sang worktree của bạn). Báo số token tools+system trước/sau.
- Thêm test chặn hồi quy: kích thước định nghĩa công cụ + lời dặn hệ thống không vượt ngưỡng; bộ cắt theo ngân sách; ánh xạ action → ProposalKind cho mọi action; hóa đơn hai bước (dùng chat giả).
- Kiểm thử nhẹ (D22): `pnpm typecheck`, `pnpm lint`, test các file đụng tới; chạy `pnpm test` toàn bộ một lần cuối bằng `flock /tmp/sotien-heavy.lock pnpm test`.
- Ghi quyết định **D24a** vào `docs/decisions.md` (giới hạn đo được, ngân sách, bộ công cụ mới, hóa đơn hai bước, chờ theo rate limit).
- Commit trên nhánh của bạn với thông điệp rõ ràng; không merge vào `develop` (điều phối merge).

## Báo cáo khi xong

Danh sách công cụ mới (tên + action), số token trước/sau (tools, system, ước tính request ảnh và vòng 2), các env mới và mặc định, kết quả typecheck/lint/test, rủi ro còn lại.
