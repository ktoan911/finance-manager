# Quyết định kiến trúc và nghiệp vụ

Người viết: điều phối (Claude Opus 5.5). Mọi agent phải theo tài liệu này. Muốn đổi một quyết định thì hỏi điều phối trước (`ask`), đừng tự đổi.
Nguồn yêu cầu: `docs/spec/so-tien-spec.md`.

## D0. Vai trò thực tế

| Vai trò trong đặc tả | Thực hiện bởi | Ghi chú |
|---|---|---|
| Điều phối & nghiệm thu (Fable) | Claude Opus 5.5 (phiên điều phối Orca) | Chủ dự án đồng ý thay Fable |
| Kỹ sư | Worker Claude (`claude-opus-5-5`, `claude-sonnet-5-5`) qua Orca, mỗi worker một worktree | |
| Thiết kế (ChatGPT) | Worker Codex (model GPT của OpenAI) | Chủ dự án đồng ý. Không tạo ảnh bitmap; brief cũng được xuất ở `docs/agents/briefs/design.md` để dán vào ChatGPT nếu muốn |
| Kiểm định độc lập | Worker Claude riêng (`claude-opus-5-5`), không viết code tính năng | |

Tích hợp: mỗi worker commit trên nhánh của worktree mình. Worker không merge, không push. Điều phối merge vào nhánh `develop`; `main` để chủ dự án tự merge.

## D1. Stack

- Node.js 24 LTS (`.nvmrc`, `engines`), pnpm (khai báo trường `packageManager`). Pin version chính xác, không dùng `^`/`~`. Tránh bản phát hành mới dưới 7 ngày.
- Next.js bản stable mới nhất, App Router, React, TypeScript `strict` + `noUncheckedIndexedAccess`.
- Tailwind CSS v4 + shadcn/ui, Recharts, Zod, lucide-react cho icon.
- Drizzle ORM + `@libsql/client`, migration bằng `drizzle-kit generate` và commit vào `drizzle/`.
- Vitest cho unit/integration, Playwright cho e2e và ảnh chụp màn hình. ESLint (cấu hình Next), Prettier.
- Mọi route, action hay page chạm DB đều chạy Node.js runtime, không dùng Edge.
- Ứng dụng không gọi LLM, không có SDK OpenAI/Anthropic.

## D2. Cấu trúc thư mục và quyền sở hữu

```
src/
  app/                  route và page (frontend). app/api/auth/** và app/(auth)/** thuộc auth
  components/           UI (frontend). components/ui = shadcn
  contracts/            Zod schema đầu vào, type view-model, kiểu Result: HỢP ĐỒNG CHUNG
  domain/               logic thuần, không IO: money, dates/periods, budget, cashflow, transactions (backend)
  db/                   schema Drizzle, client, migrate (backend)
  server/
    env.ts              đọc env phía server (import 'server-only' + Zod)
    auth/               requireOwner(), session (auth)
    queries/            hàm đọc trả về view-model (backend viết; frontend gọi)
    actions/            server action 'use server' (backend viết; frontend gọi)
    repo/               truy cập dữ liệu (backend)
  fixtures/             bộ dữ liệu hư cấu xác định, dùng chung cho stub, seed, test
drizzle/                migration đã sinh
scripts/                seed, migrate, smoke
tests/                  integration (Vitest)    e2e/  Playwright
docs/
```

Frontend chỉ gọi `src/server/queries/*` và `src/server/actions/*` qua chữ ký trong `src/contracts/*`. Frontend không import `db/`, `repo/`.

## D3. Tiền

- JPY lưu bằng số nguyên yên (cột `INTEGER`). Mọi số tiền phải qua kiểm tra `Number.isSafeInteger(x) && Math.abs(x) <= 1_000_000_000_000`.
- Không dùng số thực cho tiền. Khi chia theo tỷ lệ thì dùng phép nguyên rồi làm tròn xuống; phần dư dồn vào phần tử cuối (sinking fund: dồn vào kỳ cuối).
- Hiển thị: `¥36.000` (nhóm nghìn bằng dấu chấm, giống đặc tả), số âm `−¥4.000` (dấu trừ U+2212), luôn kèm `tabular-nums`.

## D4. Ngày và kỳ

- Ngày nghiệp vụ là ngày địa phương Tokyo, lưu dạng chuỗi `YYYY-MM-DD` (TEXT). Timestamp kỹ thuật lưu UTC (ms epoch, INTEGER).
- "Hôm nay" lấy từ đồng hồ tiêm được (`Clock`) rồi đổi sang ngày Tokyo bằng `Intl` với `Asia/Tokyo`. Không tự cộng +9 giờ. Test phải cố định được thời điểm.
- Mọi khoảng ngày đều là nửa mở `[start, endExclusive)`. Hiển thị "25/11–24/12" nghĩa là `[2026-11-25, 2026-12-25)`.
- Kỳ lương: `[ngàyLương(tháng M), ngàyLương(tháng M+1))`. Ngày lương 29–31 dời về ngày cuối tháng nếu tháng ngắn hơn (xét cả năm nhuận).
- Tháng dương lịch: `[ngày 1, ngày 1 tháng sau)`. Báo cáo tuần bắt đầu thứ Hai.
- Kỳ ngân sách được lưu thành bản ghi (`budget_periods`: start, endExclusive, mode) khi được tạo, với ràng buộc UNIQUE(start). Đổi cấu hình ngày lương/chế độ sẽ ghi lịch sử có `effective_from`, và chỉ áp dụng cho các kỳ bắt đầu từ sau kỳ cuối đã tạo. Kỳ đã tạo giữ nguyên mốc. Nếu lịch mới không khớp ranh giới, kỳ đầu tiên theo lịch mới là "kỳ chuyển tiếp", chạy từ hết kỳ cũ đến mốc đầu tiên của lịch mới. Mở lại kỳ cũ thì kỳ đó hiển thị đúng mốc đã lưu.

## D5. Tài khoản và giao dịch

- Loại tài khoản: `cash`, `bank`, `ewallet` (PASMO), `credit_card`. Cờ `include_in_cashflow` mặc định bật với cash/bank/ewallet và tắt với credit_card. Số dư = số dư đầu (kèm ngày) + tổng tác động.
- Loại giao dịch: `income`, `expense`, `transfer`, `refund`, `adjustment`.
  - income/expense/refund: một tài khoản, `amount > 0`, có ≥1 dòng tách (category, amount) với tổng dòng tách bằng `amount`. Ràng buộc này kiểm ở Zod và ở tầng ghi, trong cùng transaction DB.
  - transfer: `from_account` khác `to_account`, `amount > 0`, ghi nguyên tử. Phí chuyển là một giao dịch `expense` riêng, liên kết tới giao dịch chuyển và được tạo trong cùng transaction DB.
  - adjustment: chỉnh số dư (±), không tính vào báo cáo chi tiêu.
- Tác động lên số dư: income cộng, expense trừ, refund cộng, transfer trừ bên nguồn và cộng bên đích, adjustment theo dấu.
- Thẻ tín dụng: quẹt thẻ là `expense` trên tài khoản thẻ, số dư thẻ âm thể hiện dư nợ, chi tiêu được tính vào ngày mua. Trả thẻ là `transfer` từ bank sang thẻ, không phải chi tiêu. Dự báo dòng tiền tính khoản trả thẻ theo ngày thanh toán (kế hoạch), không tính lại từng lần quẹt.
- PASMO: nạp tiền là `transfer` bank→ewallet, đi tàu là `expense` trên ewallet.
- Báo cáo chi tiêu theo danh mục = Σ dòng tách expense − Σ dòng tách refund trong khoảng ngày. Transfer không bao giờ tính vào chi tiêu.
- Xóa mềm (`deleted_at`) với giao dịch. Tài khoản/danh mục đã có lịch sử thì lưu trữ (`archived_at`) thay vì xóa.
- Thao tác có thể gửi lại phải mang `idempotencyKey` (UUID do client tạo), lưu cột có UNIQUE. Gửi lại trả về kết quả gốc và không tạo bản ghi mới. Dựa vào ràng buộc DB, không dựa vào kiểu "kiểm tra rồi mới chèn".

## D6. Ngân sách = sổ cái (một nguồn tính duy nhất)

- `budget_allocations`: hạn mức cơ bản theo (period, category), UNIQUE.
- `budget_movements`: chỉ thêm, không sửa. `kind ∈ {adjustment, transfer, advance, rollover, reversal}`. Mỗi bản ghi có `from_period_id/from_category_id`, `to_period_id/to_category_id`, `amount > 0`, `reason`, `idempotency_key` UNIQUE, `reverses_movement_id` (UNIQUE khi khác null, nên mỗi khoản chỉ đảo được một lần), `created_at`.
  - Category null nghĩa là quỹ "Chưa phân bổ" của kỳ. Đích quỹ mục tiêu thêm `to_goal_id` (Đợt 2 dùng, schema có sẵn).
  - adjustment: chỉ có một phía (to = tăng, from = giảm), dùng cho điều chỉnh/ngoại lệ.
- Hàm duy nhất `computeBudgetPeriod(period, data)` trong `src/domain/budget/` trả về theo từng danh mục: `base`, `adjustments` (±), `transferIn`, `transferOut`, `advanceIn` (ứng nhận từ kỳ khác), `advanceOut` (bị kỳ khác ứng, tức phải bù), `rolloverIn`, `rolloverOut`, `adjustedLimit`, `spent`, `remaining`. Ở đây `adjustedLimit = base + adjustments + transferIn − transferOut + advanceIn − advanceOut + rolloverIn − rolloverOut` và `remaining = adjustedLimit − spent`. Dashboard và trang chi tiết đều dùng hàm này.
- Chuyển ngân sách chỉ làm thay đổi phân bổ; không bao giờ chạm vào giao dịch hay số dư tài khoản.
- Ứng kỳ sau: kỳ nguồn tương lai được tạo bản ghi nếu chưa có. Nếu làm kỳ nguồn `remaining < 0` thì trả cảnh báo; vẫn cho phép, nhưng UI phải xác nhận lại.
- Đảo: tạo movement `reversal` tham chiếu bản gốc. Nếu bản gốc chạm kỳ đã chốt thì tạo thêm cờ xem lại.
- Chốt kỳ: lưu snapshot các dòng danh mục. Chuyển dư chỉ áp dụng cho `remaining > 0` theo chính sách từng danh mục: `carry` sang cùng danh mục kỳ kế, `return_unassigned` về "Chưa phân bổ" kỳ kế, `to_goal` sang quỹ mục tiêu. UNIQUE(from_period, from_category, kind='rollover') nên chạy lại không sinh bản ghi trùng. `remaining < 0` không tự chuyển: UI liệt kê để người dùng bù bằng transfer/advance. Phần đã dùng để bù thì đã nằm trong `transferOut` nên không bị chuyển dư lần nữa.
- Sau khi chốt, mọi thay đổi giao dịch/movement có ngày thuộc kỳ đã chốt sẽ tạo `period_review_flags` (period, lý do, tham chiếu, created_at, resolved_at). Không âm thầm sửa snapshot hay rollover. Người dùng xử lý bằng movement `adjustment`.
- **Ca bắt buộc (test tích hợp, chạy trên DB thật):** Kỳ A: Ăn ngoài base 30.000, chi 36.000; transfer 2.000 từ Mua sắm (A); advance 4.000 từ (B, Ăn ngoài). Kết quả: A Ăn ngoài `adjustedLimit 36.000`, `spent 36.000`, `remaining 0`. B Ăn ngoài `base 30.000`, `advanceOut 4.000`, `remaining 26.000`. Gửi lại advance cùng key → vẫn đúng một lần 4.000. Hai lần gửi song song → vẫn một lần.

## D7. Dòng tiền và "Còn tiêu được"

- Phạm vi thanh khoản: tài khoản có `include_in_cashflow` và chưa lưu trữ.
- `currentBalance` = Σ số dư thanh khoản, tính giao dịch có ngày ≤ hôm nay.
- `planned_items`: date, direction (`in`/`out`), amount, account, category?, label, `confirmed` (với khoản thu), status (`planned` | `matched` | `cancelled`), `matched_transaction_id` UNIQUE. Khoản matched/cancelled không vào dự báo.
- `availableUntilPayday = currentBalance + Σ khoản thu confirmed trong [hôm nay, ngày lương kế) − Σ khoản chi planned trong [hôm nay, ngày lương kế) − dự phòng (settings.reserve_amount + số tiền đang giữ cho quỹ chưa bị tính là dòng ra)`. Khoản planned quá hạn (date < hôm nay, chưa match) được tính vào và gắn cờ "quá hạn". Ngày lương kế thuộc kỳ mới nên bị loại (nửa mở).
- Trả kèm danh sách dòng cấu thành (nhãn, ngày, số tiền, dấu) để UI cho bấm xem. Kết quả âm là thiếu hụt, kèm ngày và khoản gây ra.
- Dự báo theo ngày: từ hôm nay đến ngày lương kế (+ tầm nhìn cấu hình). Số dư lấy theo **cuối ngày**, tức áp dụng mọi dòng của ngày rồi mới ghi điểm. Trả về điểm thấp nhất (ngày, số tiền), các mốc đến hạn và ngày lương kế.

## D8. Xác thực

- Better Auth (đang được duy trì; Auth.js đã chuyển sang nhóm Better Auth) với Google OAuth, Drizzle adapter, bảng auth nằm cùng DB và cùng migration. Nếu kiểm tra thực tế thấy không phù hợp thì hỏi điều phối.
- Định danh chủ sở hữu lấy từ env `OWNER_EMAIL` (bắt buộc). Chỉ cho đăng nhập khi Google trả `email_verified === true` và email khớp (không phân biệt hoa thường). Chặn ở hook tạo user/session, và kiểm lại trong `requireOwner()` ở mọi page, query, action, route handler và export.
- Middleware/proxy chỉ để chuyển hướng UX, không phải ranh giới bảo mật.
- Đăng nhập dev chỉ bật khi `NODE_ENV !== 'production'` VÀ `AUTH_DEV_LOGIN=1`, và đăng nhập thành `OWNER_EMAIL`. Ứng dụng phải ném lỗi khi khởi động nếu `AUTH_DEV_LOGIN=1` ở production. Có đăng nhập dev thì mới chạy được e2e và chụp màn hình mà không cần Google.
- Trang tài chính dùng `dynamic = 'force-dynamic'`. Phản hồi dữ liệu tài chính có `Cache-Control: private, no-store`.

## D8a. Đăng nhập bằng email + mật khẩu

- Hai cách đăng nhập: Google (D8) và email + mật khẩu (Better Auth `emailAndPassword`). Mật khẩu tối thiểu 12 ký tự, băm scrypt của Better Auth.
- Trang `/dang-ky` cho đăng ký bằng mật khẩu, chỉ nhận đúng `OWNER_EMAIL` (`validateUserInfo` và hook tạo user trong `src/server/auth/gates.ts`). Không có email xác minh, nên hook tạo user ghi `emailVerified = true` cho lần đăng ký này; các cổng session và `requireOwner()` giữ nguyên.
- Chỉ đăng ký được một lần: email đã có user (do đăng ký trước hoặc đăng nhập Google trước) thì Better Auth từ chối, cột `user.email` là UNIQUE. Rủi ro còn lại: trước lần đăng ký/đăng nhập đầu của chủ sở hữu, ai biết `OWNER_EMAIL` có thể đăng ký trước. Chủ sở hữu nên đăng ký hoặc đăng nhập Google ngay sau khi triển khai.
- Đã có tài khoản từ Google thì đặt mật khẩu trong Cài đặt (`setOwnerPassword`, gọi `setPassword`), đổi mật khẩu bằng `changePassword` và thu hồi các phiên khác.
- Giới hạn tần suất của Better Auth (bật ở production, lưu trong bộ nhớ của từng instance): `/sign-in/email` 5 lần/phút, `/sign-up/email` 3 lần/phút.

## D24. Trợ lý AI (Groq)

- Trang `/tro-ly`: hỏi đáp về dữ liệu và cách dùng app, đọc ảnh hóa đơn, làm hộ thao tác. Model Groq qua API tương thích OpenAI (`GROQ_MODEL`, mặc định `qwen/qwen3.8-27b`, có gọi công cụ và đọc ảnh). Thiếu `GROQ_API_KEY` thì trang báo chưa bật; key chỉ ở server.
- Công cụ đọc (`src/server/ai/read-tools.ts`) gọi đúng query có sẵn, nên vẫn qua `requireOwner()` (D8).
- Công cụ ghi (`propose_*`, `src/server/ai/write-tools.ts`) KHÔNG ghi: chúng kiểm đối số bằng đúng schema Zod của action rồi trả đề xuất. Người dùng bấm "Xác nhận" thì `executeAssistantProposal` gọi đúng action có sẵn với `idempotencyKey` tạo theo thẻ (bấm lại không ghi trùng), `moneyEpoch` lúc đề xuất (đổi tiền tệ giữa chừng → CONFLICT), `expectedUpdatedAt` khi sửa giao dịch.
- Ảnh hóa đơn được thu nhỏ ở trình duyệt (JPEG; cỡ ảnh xem D24a) và gửi kèm tin nhắn cuối dưới dạng data URL; server không lưu ảnh. Hướng dẫn sử dụng cho trợ lý là bản sao của `docs/user-guide.md` (`src/server/ai/app-guide.ts`, có test giữ khớp).
- Dữ liệu tài chính của lượt hỏi (kết quả công cụ, ảnh) được gửi tới Groq để xử lý.

## D24a. Trợ lý AI gọn cho Groq miễn phí

- Giới hạn đo thật trên gói miễn phí (model `qwen/qwen3.8-27b`): 7.000 token đầu vào/phút (một request vượt mức này bị 413 ngay), 8.000 token/phút, 1.000 token đầu ra/phút, 100 request/ngày. Bản D24 gửi ~5.250 token cố định mỗi request (31 công cụ ≈ 3.440, lời dặn ≈ 780, khuôn chat ≈ 1.000), nên ảnh hóa đơn hoặc vòng 2 có kết quả công cụ lớn đều bị 413.
- Không lọc công cụ theo câu hỏi: model luôn thấy đủ mọi khả năng, nhưng bộ công cụ gọn lại còn 14 (đo bằng tokenizer Qwen: công cụ 3.437 → 1.600 token, lời dặn 780 → 490 token; với id UUID ở production lời dặn cũ ≈ 1.180 token).
  - Đọc (8): `get_app_guide` (topic theo mục, q), `get_overview`, `list_transactions` (lọc kỳ/tài khoản/danh mục/loại/từ khóa/số tiền tối thiểu, `limit` mặc định 15 tối đa 20, `mode="summary"` trả tổng theo danh mục/tài khoản + 5 khoản lớn nhất, `id` = một giao dịch), `get_budget`, `get_cashflow`, `get_spending_report` (`by` = category|merchant|group), `lookup` (`what` = accounts|goals|goal|recurring|people|settings|alerts|savings), `suggest_category`.
  - Ghi (6, chỉ đề xuất): `propose_transaction` (create|update|delete), `propose_transfer`, `propose_category` (create|update|archive), `propose_budget` (set_limits|transfer), `propose_goal` (create|update|hold), `propose_recurring` (create|pause|end). Mỗi action ánh xạ về đúng một `ProposalKind` và vẫn kiểm bằng schema Zod của action đích; `executeAssistantProposal`, idempotency, `moneyEpoch`, `expectedUpdatedAt` giữ nguyên.
- Lời dặn hệ thống dùng mã ngắn `a1`/`c1`/`g1` cho tài khoản/danh mục/quỹ (`src/server/ai/refs.ts`) thay cho id; công cụ nhận mã, id thật hoặc tên. Quy ước chung (ngày, `period` dạng chuỗi `month|week|quarter|year|payPeriod[@ngày]` hoặc `đầu..cuối`) nằm một lần trong lời dặn thay vì lặp ở từng công cụ.
- Kết quả công cụ đã rút gọn (`src/server/ai/compact.ts`): bỏ trường nội bộ (createdAt/updatedAt, cờ kỹ thuật, điều hướng UI, id tham chiếu thay bằng tên), chỉ giữ id cần cho thao tác tiếp theo (giao dịch, lịch định kỳ, mã quỹ/danh mục). Cắt ở 3.000 ký tự kèm ghi chú bảo lọc hẹp hơn. Hướng dẫn chỉ trả một mục ≤ 1.500 ký tự.
- Ngân sách token trước mỗi request (`src/server/ai/token-budget.ts`): ước tính bảo thủ (văn bản ký tự/2,8, JSON kết quả ký tự/2,2, schema ký tự/3,8, ảnh theo số điểm ảnh, cộng khuôn chat). Vượt `GROQ_INPUT_TOKEN_BUDGET` (mặc định 6.000) thì cắt theo thứ tự: lịch sử cũ nhất (luôn giữ tin người dùng cuối) → rút gọn kết quả công cụ của các vòng trước, rồi vòng mới nhất → báo lỗi thân thiện. Gặp 413 thì cắt với 65% ngân sách và thử lại đúng một lần.
- Hóa đơn một lượt gọi model (`src/server/ai/receipt.ts`, đợt 2): một request gửi ảnh + lời dặn ngắn kèm danh mục chi và tài khoản bằng mã ngắn, KHÔNG kèm công cụ, `reasoning_effort` "none"; model chỉ trả JSON (cửa hàng, ngày, tổng đã trả, thuế, giảm giá, phí, cách trả, tiền khách đưa/thối, từng món với số tiền và mã danh mục). Phần tính toán server làm tất định (`planReceipt`): chênh lệch tổng đã trả − tổng các món phải giải thích được bằng một tổ hợp thuế/giảm giá/phí (tổ hợp rỗng = giá đã gồm thuế; lệch ≤ 1 do làm tròn), tiền đưa − tiền thối phải khớp tổng; gộp món theo danh mục (món chưa rõ danh mục xếp vào dòng lớn nhất và nói rõ), chia tổng đã trả vào các dòng bằng largest-remainder; chọn tài khoản (có tiền mặt/tiền thối → tài khoản tiền mặt; rồi tài khoản người dùng nói; rồi theo cách trả; không rõ thì chọn tiền mặt hoặc tài khoản đầu và nói rõ); dựng đề xuất qua đúng `proposeCreateTransaction` (schema Zod của createTransaction). Câu trả lời theo mẫu: cửa hàng, ngày, tổng, các dòng danh mục, giả định. JSON lỗi hoặc tổng lệch không giải thích được thì quay về vòng trợ lý thường với nội dung hóa đơn dạng chữ, câu trả lời mở đầu bằng "Chưa chắc: …". Ảnh không gửi lại ở vòng sau; server trả `receipt` để trình duyệt ghép vào lịch sử. Trình duyệt thu nhỏ ảnh theo tổng điểm ảnh ≈ 1,23 MP (1.280×960 với ảnh 4:3, cạnh dài tối đa 2.048) vì token ảnh tỷ lệ với số điểm ảnh; hóa đơn dài, hẹp vẫn giữ bề ngang đủ đọc.
- Chịu giới hạn theo phút (`src/server/ai/groq.ts`): đọc `x-ratelimit-limit/remaining/reset-tokens` và `retry-after`. Request kế tiếp chắc chắn vượt phần token còn lại thì chờ trước; gặp 429 thì chờ rồi thử lại (tối đa 3 lần). Tổng thời gian chờ ≤ `GROQ_MAX_WAIT_SECONDS` (mặc định 60) và không vượt hạn chót = `maxDuration` − 10 giây. Trang `/tro-ly` đặt `export const maxDuration = 120` (áp cho server action của trang); hết chờ được thì báo thời gian cần chờ. UI hiện "Đang tra cứu… gói miễn phí có thể mất 20–40 giây" khi chờ lâu.
- Đầu ra: `GROQ_MAX_COMPLETION_TOKENS` mặc định 900 (đầu ra 1.000 token/phút), bước đọc hóa đơn 700; lời dặn yêu cầu trả lời ngắn. Gói trả phí nâng các biến env lên.
- Đợt 2 (đo thật trên Groq miễn phí, 7 câu fixture: không còn 413, mỗi request 2.700–3.400 prompt_tokens; nhưng hóa đơn hai bước tốn 416 + 708 token đầu ra, phần lớn là suy nghĩ, vượt 1.000/phút):
  - `GROQ_REASONING_EFFORT` (none|low|medium|high|default, mặc định low) cho vòng trợ lý; đọc hóa đơn luôn "none" (Groq nhận "none" cho `qwen/qwen3.8-27b`, không sinh token suy nghĩ).
  - Bỏ vòng chốt thừa: vòng mà model chỉ gọi `propose_*` và tất cả thành công thì trả câu trả lời theo mẫu (liệt kê tiêu đề các thẻ, nhắc bấm Xác nhận), không gọi model thêm. Có lỗi hoặc có công cụ đọc trong cùng vòng thì tiếp tục như cũ.
  - Chuẩn hóa tiền trong câu trả lời (`src/server/ai/money-text.ts`): số có nhóm nghìn bằng dấu phẩy ("¥36,000", "1,234,567 ₫") đổi sang dấu chấm; không đụng code block, ngày tháng, số thập phân ("2,5%", "1,234.5").
- Đợt 3 (tư vấn phân bổ, dùng bộ tính D25): câu hỏi phân bổ ngân sách, tiết kiệm, nên cắt gì, cần bao nhiêu mỗi kỳ cho mục tiêu được trả lời bằng số của bộ tính tất định, không để model tự tính (lời dặn hệ thống nói rõ).
  - Công cụ đọc `get_advice` (`src/server/ai/advice.ts`): `mode` = `review` (đánh giá đã lưu gần nhất qua `getLatestMonthlyReview`, chưa có thì tính tươi bằng `getSpendingAssessment`, chỉ đọc, không gọi AI) | `plan` (`planAllocation`; `variant`, `savings` = muốn tiết kiệm/kỳ, `goalIds` = quỹ ưu tiên, có `savings`/`goalIds` mà không nêu `variant` thì dùng `target`; `anchor` = ngày trong kỳ đích) | `goal` (`goalWhatIf`: `target`, `periods`, `goalId`). Kết quả rút gọn: tổng xô, tối đa 8 dòng danh mục đổi nhiều nhất (hiện tại → đề xuất, trung vị), quỹ, dự phòng, khả thi, tiết kiệm tối đa, tối đa 6 mục cắt, ghi chú; không trả `planHash`.
  - Áp dụng: `propose_budget action="apply_plan"` (cùng tham số) → `ProposalKind` mới `applyAllocationPlan`. Lúc đề xuất server lập lại đúng phương án để lấy `planHash` (kèm `moneyEpoch`, gắn `reviewPeriodStart` khi đánh giá đang chờ có cùng biến thể và kỳ đích); thẻ liệt kê thu nhập, tiết kiệm, tối đa 6 hạn mức đổi nhiều nhất và các khoản nạp quỹ. Xác nhận gọi `applyAllocationPlan` với `idempotencyKey` của thẻ; CONFLICT (dữ liệu đổi nên `planHash` lệch, hoặc đổi tiền tệ) → báo người dùng hỏi lại trợ lý để lập phương án mới.
  - Token (tokenizer Qwen): tools 1.600 → 1.816, system 490 → 534, tổng ≈ 2.350.
  - Sau kiểm thật (câu "tiết kiệm thêm ¥30.000 thì cắt gì" trả lời mơ hồ): kết quả `plan` có thêm `savingsSources` tính thuần từ số của bộ tính: `unallocatedIncome` (thu nhập dự kiến − tổng hạn mức hiện tại, tức tiết kiệm của hiện trạng nếu chi đúng hạn mức), `fromCuts` và `cutsByCategory` (cắt so với hạn mức hiện tại), `raisedLimits`, `keptAsLeftover`, `otherCommitments`, `extraVsCurrentBudget` (tiết kiệm thêm so với hiện tại) và `incomeVsLastPeriod` (thu nhập dự kiến − thu nhập kỳ đã qua). Đẳng thức `achieved = unallocatedIncome + fromCuts − raisedLimits − keptAsLeftover − otherCommitments` luôn đúng (có test). Lời dặn thêm một dòng: câu tiết kiệm phải nêu nguồn theo `savingsSources`, không chung chung. System ≈ 576 token, tổng tools + system ≈ 2.392.

## D24b. Nhà cung cấp AI: Cloudflare Workers AI hoặc Groq

- Lớp nhà cung cấp (`src/server/ai/provider.ts`): trợ lý, hóa đơn một lượt và diễn giải đánh giá tháng chỉ dùng `ChatCompletionFn`; `createProviderChat` tạo client Groq (`groq.ts`) hoặc Cloudflare Workers AI (`cloudflare.ts`). Chọn bằng `AI_PROVIDER=groq|cloudflare`; bỏ trống thì Cloudflare nếu có đủ `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_API_TOKEN` (chỉ ở server), không thì Groq nếu có `GROQ_API_KEY`, không thì trợ lý tắt. Model Cloudflare `CLOUDFLARE_AI_MODEL`, mặc định `@cf/qwen/qwen3.8-27b`.
- Cấu hình chung `AI_INPUT_TOKEN_BUDGET`, `AI_MAX_COMPLETION_TOKENS`, `AI_MAX_WAIT_SECONDS`, `AI_REASONING_EFFORT`; bỏ trống thì dùng biến `GROQ_*` cùng tên (giữ tương thích D24a) rồi mặc định gói miễn phí (6.000 / 900 / 60 / low). Lỗi chung là `AiProviderError` (tên cũ `GroqError` vẫn dùng được) có `provider`, `code`, `dailyQuota`.
- Workers AI theo tài liệu chính thức (developers.cloudflare.com/workers-ai, đọc ngày 2026-12-14):
  - Endpoint tương thích OpenAI `POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1/chat/completions`, `Authorization: Bearer <token>`; `tools`, `tool_choice`, `parallel_tool_calls`, `max_completion_tokens`, `response_format` (`json_object`), ảnh là phần `image_url` của tin nhắn người dùng, `usage.prompt_tokens_details.cached_tokens` và `usage.completion_tokens_details.reasoning_tokens`.
  - Suy nghĩ: `reasoning_effort` chỉ nhận `low | medium | xhigh` (mặc định `xhigh`, không có `none`); tắt hẳn bằng `chat_template_kwargs: { enable_thinking: false }`. App đổi mức chung: none → `enable_thinking: false`, low/medium giữ nguyên, high → `xhigh`, default → `low`; không bao giờ để model dùng mặc định `xhigh` (đo thật: câu ngắn tốn ~115 token ra, còn tắt suy nghĩ thì 0 token suy nghĩ, ~2,7 neurons; gửi `"none"` bị 400 mã 8007). Không gửi `reasoning_format` (riêng Groq). Hóa đơn và diễn giải đánh giá tháng luôn tắt suy nghĩ.
  - Prefix caching bật sẵn; gửi header `x-session-affinity` cố định (`so-tien-assistant`) để các request cùng phần đầu prompt (lời dặn + công cụ, đổi theo ngày) về cùng máy. Token đã cache tính $0,05/M thay vì $0,45/M.
  - Giới hạn: Text Generation 300 request/phút, không có giới hạn token theo phút như Groq, nên không chờ trước khi gửi; vẫn giữ ngân sách đầu vào 6.000 vì neurons tính theo token. Gói Free 10.000 neurons/ngày, reset 00:00 UTC (9:00 sáng giờ Tokyo); `qwen3.8-27b` tốn 40.909 neurons/M token vào và 290.909/M token ra (một request 2.800 vào + 250 ra ≈ 188 neurons).
  - Lỗi: HTTP 429 mã 3036 = hết neurons trong ngày → không thử lại, báo "Đã hết lượt AI miễn phí hôm nay (Cloudflare Workers AI). Lượt mới có lúc 9:00 sáng giờ Tokyo. Các số theo luật trong app vẫn dùng được."; diễn giải đánh giá tháng dùng văn bản theo luật kèm lý do tương tự. HTTP 429 mã 3040 = tạm hết chỗ → chờ 2 rồi 5 giây và thử lại trong trần chờ. HTTP 413 (3006) dùng cơ chế cắt mạnh hơn và thử lại một lần như D24a. Thân lỗi đọc cả dạng API v4 (`errors[].code`) lẫn kiểu OpenAI (`error.code`).
- Diễn giải đánh giá tháng (`advisor-narrative.ts`) dùng `narrativeChat` bọc client của nhà cung cấp: `max_completion_tokens` 700, `response_format: json_object`, temperature 0,3, không công cụ, không suy nghĩ.
- Mọi thông báo cho người dùng trung lập hoặc theo nhà cung cấp đang dùng (không còn nhắc `GROQ_API_KEY`): chưa cấu hình thì "Trợ lý AI chưa được bật…", giới hạn/lỗi key thì nêu tên nhà cung cấp.
- Điều phối đã kiểm bằng request thật (2026-12-14): endpoint /v1 theo đúng khuôn OpenAI; `chat_template_kwargs.enable_thinking=false` có tác dụng; `tool_calls` chuẩn, có thể kèm câu dẫn trong `content`; ảnh data URL chạy được (hóa đơn 960×1280 ≈ 1.239 prompt tokens); `response_format: json_object` được chấp nhận; lỗi theo khuôn Cloudflare `{ errors: [{ message, code }], success: false }`, hết lượt ngày là HTTP 429 mã 3036; `usage.neurons` (số thực) và header `cf-ai-neurons` cho số neurons thật, app ghi log mỗi request và test sống in ra; `cached_tokens` có trường nhưng các lần thử đều 0. Độ trễ 9–15 giây mỗi request nên timeout mỗi request 60 giây, `maxDuration` giữ 120.
- Còn chưa rõ: header giới hạn/`retry-after` khi 429 mã 3040; prefix cache có thật sự trúng khi phần đầu prompt đủ dài không (cần theo dõi `cached_tokens`); giá neurons của token đã cache.

## D9. Môi trường

- `src/server/env.ts` dùng `import 'server-only'` + Zod. Các biến `TURSO_DATABASE_URL` (local mặc định `file:./.data/dev.db`), `TURSO_AUTH_TOKEN` (để trống khi local), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_EMAIL`, `AUTH_DEV_LOGIN`.
- `.env.example` chỉ chứa placeholder. `.env*` (trừ `.env.example`) và `.data/` nằm trong `.gitignore`.
- Không biến nào chứa secret được mang tiền tố `NEXT_PUBLIC_`.

## D10. Kiểm thử

- Unit: hàm thuần trong `src/domain` (kỳ lương qua cuối tháng, năm nhuận, ranh giới ngày Tokyo, tiền, ngân sách, dòng tiền).
- Integration: DB libsql mới cho mỗi bộ test (file tạm hoặc `:memory:`) đã chạy migration; kiểm idempotency, gửi song song, transaction nguyên tử.
- E2E Playwright: đăng nhập dev + seed fixture; chụp ảnh desktop 1440×900 và mobile 390×844 vào `docs/screenshots/`.
- Lệnh chuẩn: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:e2e`, `pnpm db:migrate`, `pnpm db:seed`.

## D11. Fixture

- Chỉ dữ liệu hư cấu: ngày lương mẫu 25; tài khoản "Tiền mặt", "Ngân hàng chính", "PASMO", "Thẻ tín dụng". Danh mục gồm Tiền nhà, Ăn ngoài, Siêu thị, Tàu điện, Mua sắm, Tiện ích, Thu nhập. Không dùng tên ngân hàng hay cửa hàng có thật. Cửa hàng dùng tên chung chung như "Siêu thị gần nhà", "Quán cơm A".
- Bộ fixture sinh theo "hôm nay" (tham số), xoay quanh kỳ hiện tại, và có sẵn ca bắt buộc (kỳ hiện tại = A, kỳ kế = B) để dashboard hiện "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000".

## D12. Ngôn ngữ

- UI tiếng Việt; tên định danh trong code tiếng Anh. Ngày hiển thị `dd/MM`, kèm năm khi khác năm hiện tại.

## Nhật ký quyết định bổ sung

(Điều phối ghi thêm ở đây khi trả lời câu hỏi của worker.)

- 2026-12-13 · Môi trường: máy không có Node, nên điều phối cài Node 24.24.0 (kiểm SHA-256 với SHASUMS chính thức) vào `~/.local/opt/node`, rồi bật pnpm qua corepack vào `~/.local/bin`. Codex CLI 0.177.4 thiếu `codex-code-mode-host`, khiến worker Codex không chạy được lệnh nào. Điều phối đã cài bản đúng phiên bản từ release chính thức `openai/codex` (khớp digest) vào `~/.local/bin`.
- 2026-12-13 · **D6a – Hạn mức mặc định và tạo kỳ** (rút ra từ rà soát thiết kế, phát hiện F03/F4):
  - `categories.default_limit` INTEGER NULL (≥ 0): hạn mức mặc định cho danh mục chi.
  - Khi một bản ghi kỳ ngân sách được tạo vì bất kỳ lý do nào (hoàn tất thiết lập ban đầu, "Thiết lập ngân sách", ứng từ kỳ tương lai, chốt kỳ cần kỳ kế để chuyển dư), thì trong **cùng transaction DB** sẽ sinh `budget_allocations` từ `default_limit` của các danh mục chi đang hoạt động (bỏ qua danh mục có giá trị null). Thao tác này idempotent nhờ UNIQUE(period, category) cùng với insert-on-conflict-do-nothing. Vì vậy kỳ B được tạo khi ứng sẽ có base 30.000 và còn 26.000.
  - Query đọc dữ liệu **không** tự tạo kỳ. Nếu kỳ chưa có, VM trả trạng thái "chưa có ngân sách" kèm bản xem trước hạn mức lấy từ mặc định. Hành động "Thiết lập ngân sách" tạo kỳ sau khi người dùng xác nhận, idempotent theo ngày bắt đầu kỳ. Hộp thoại ứng vào kỳ chưa tạo hiện "Còn lại trước" theo hạn mức mặc định, có nhãn "Dự kiến theo hạn mức mặc định".
  - **Kỳ đang mở** có hai thao tác riêng: "Sửa hạn mức cơ bản" (ghi đè `budget_allocations`) và "Điều chỉnh hạn mức" (movement `adjustment` có lý do, hiện ở cột Điều chỉnh/ngoại lệ). **Kỳ đã chốt** không cho sửa hạn mức cơ bản, chỉ cho điều chỉnh. Điều chỉnh trên kỳ đã chốt sẽ tạo cờ xem lại.
- 2026-12-13 · **D4a – Đơn vị thời gian mặc định**: chế độ `pay_period` thì mặc định "Kỳ lương", chế độ `calendar_month` thì mặc định "Tháng". Khối ngân sách và dòng "Bù kỳ sau" ở Tổng quan luôn dùng kỳ ngân sách đã lưu chứa ngày neo, bất kể đơn vị bộ lọc đang chọn.
- 2026-12-13 · **D7a – Tầm nhìn dự báo**: `settings.forecast_extra_days` (mặc định 14, khoảng 0–366) chỉnh được ở Cài đặt, nhãn "Dự báo thêm sau ngày lương (ngày)".
- 2026-12-13 · **D13 – Quyết định Đợt 2/3** (trả lời câu hỏi mở của thiết kế):
  1. *Trả thẻ liên kỳ*: mỗi kỳ sao kê là `[ngày chốt trước + 1, ngày chốt + 1)`; nghĩa vụ của kỳ = Σ chi − Σ hoàn trên thẻ có ngày mua trong kỳ, trừ đi các khoản trả đã phân vào kỳ đó. Khoản trả (transfer → thẻ) được phân cho kỳ sao kê cũ nhất còn nợ (FIFO), có thể chỉnh tay. Chỉ hỗ trợ trả một lần (一括払い); trả góp/リボ nằm ngoài phạm vi. Trả thẻ không bao giờ chạm vào ngân sách hay báo cáo chi tiêu.
  2. *Lương thực nhận*: người dùng nhập khoản thu định kỳ (số thực nhận). Khi giao dịch lương thật được khớp thì dùng số thực tế. 50/30/20 và các mẫu khác tính trên lương thực tế đã khớp của kỳ, nếu chưa có thì dùng lương kế hoạch, và ghi rõ đang dùng nguồn nào.
  3. *Đổi lịch thẻ*: chỉ sinh lại các khoản kế hoạch trả thẻ **chưa khớp**, có ngày ≥ ngày hiệu lực. Khoản đã khớp và khoản đã qua giữ nguyên. Idempotent theo UNIQUE(card_account_id, statement_close_date).
  4. *Hoàn tiền và kỳ gốc*: ngân sách và báo cáo chi tiêu dùng **ngày hoàn** (không sửa kỳ đã chốt). Báo cáo "phần tôi thực sự chịu" (Đợt 3) cho phép xem chi phí ròng theo giao dịch gốc khi có liên kết.
  5. *Định danh nguồn CSV*: mỗi tài khoản có hồ sơ nhập (mapping cột đã lưu). Có mã ngoài thì UNIQUE(account_id, external_id) chặn trùng chắc chắn; không có thì fingerprint (tài khoản, ngày, số tiền, mô tả chuẩn hóa) chỉ để gợi ý trùng. Mỗi lần xác nhận nhập có khóa idempotency = sha256(nội dung file) + account_id + mapping, nên xác nhận lại cùng file không nhập hai lần.
  6. *Phiên bản backup JSON*: `{ format: "so-tien-backup", schemaVersion, exportedAt, appVersion, data }`. Bắt đầu với `schemaVersion = 1`. Khôi phục nhận phiên bản bằng hoặc thấp hơn phiên bản hiện tại nếu có migrator khai báo; cao hơn thì từ chối kèm thông báo. Khôi phục chạy trong một transaction, có xem trước số bản ghi theo bảng, và ghi đè toàn bộ (không trộn) sau khi người dùng xác nhận.
- 2026-12-13 · **D4b – Khoảng năm nghiệp vụ**: ngày nghiệp vụ hợp lệ từ 2000-01-01 tới 2100-12-31 (Zod + URL). Hàm ngày kỹ thuật nhận 1900–2200 để tính biên. Ngày ngoài khoảng trong URL rơi về bộ lọc mặc định; hàm thuần ném `InvalidLocalDateError`. Điều phối duyệt cách đọc lại 3 test FND-1/FND-2: lỗi thật (trang 500 do URL) được kiểm ở mức URL và đã xanh.
- 2026-12-13 · **D14 – Tích hợp Đợt 2/3** (trả lời câu hỏi mở của data model):
  1. `goal_hold` và `goal_release` (giữ hoặc nhả tiền cho quỹ) hiển thị trong cột **Chuyển vào/ra** của dòng danh mục, có nhãn tên quỹ. Không thêm cột mới, nên 6 nhóm cột của đặc tả giữ nguyên.
  2. Đối soát: contract dùng khoảng nửa mở `[start, endExclusive)`; khi gọi `reconcile()` của domain, backend truyền `to = endExclusive − 1 ngày`.
  3. Đánh số migration: Đợt 2/3 nối tiếp sau 0005 bằng **một** migration sinh tự động, giữ nguyên file custom `0004_ledger_triggers.sql`. Trigger mới viết thành migration custom riêng.
  4. Bảng kỹ thuật `ledger_reset_guard` không nằm trong bản sao lưu.
- 2026-12-13 · **D4c – Bộ lọc "Kỳ lương" dùng mốc đã lưu** (BE-1): với một ngày neo, nếu có `budget_periods` chứa ngày đó thì dùng đúng mốc đã lưu; nếu không, tính theo `pay_schedule_history` có hiệu lực tại ngày neo (mốc tương lai dùng lịch mới nhất và quy tắc kỳ chuyển tiếp D4). Không bao giờ chỉ dùng `settings.payDay` hiện tại. Áp dụng cho Tổng quan, Giao dịch, Dòng tiền và Ngân sách.
- 2026-12-13 · **D6b – Hạn mức kỳ chuyển tiếp** (BE-2): khi tạo kỳ chuyển tiếp, allocation mặc định = `floor(default_limit × số ngày kỳ chuyển tiếp / số ngày của kỳ đầy đủ đầu tiên theo lịch mới)`. Áp dụng cho danh mục chi; danh mục cố định (`group = fixed`, ví dụ tiền nhà) cũng theo tỷ lệ, người dùng sửa được. UI ghi rõ "Kỳ chuyển tiếp N ngày · hạn mức theo tỷ lệ".
- 2026-12-13 · **D9a – Vùng triển khai** (BE-4): Vercel Functions đặt ở `hnd1` (Tokyo), Turso DB ở `nrt`/Tokyo (hoặc region gần nhất mà Turso đang cung cấp), cấu hình trong `vercel.json` và `docs/deploy.md`. Transaction ghi phải gom câu lệnh (batch) để giảm số round-trip. Query đọc phải lọc ở SQL theo khoảng ngày/kỳ cần thiết thay vì nạp toàn bộ DB (BE-3).
- 2026-12-13 · Kiểm thử: chạy `pnpm test` toàn bộ khi máy tải rất cao (load ~50 do nhiều worker) làm vài test vét cạn/AST bị timeout; chạy riêng thì xanh. CI chạy một job nên không bị ảnh hưởng. Tăng `testTimeout` cho các bộ vét cạn nếu cần.
- 2026-12-13 · **D15 – Máy tính lãi tiết kiệm** (yêu cầu mới của chủ dự án): nhập lãi suất năm của sổ tiết kiệm, tính tổng tiền sau một khoảng thời gian tùy chọn, so sánh cách gửi, gợi ý, và tính ngược số phải gửi mỗi tháng. Quy ước tính:
  - **Lãi suất** lưu bằng số nguyên theo đơn vị 0,001 %/năm (ví dụ 0,300 % → `300`), không dùng số thực. Mỗi kỳ hạn (1, 3, 6 tháng, 1, 2, 3, 5 năm…) có lãi suất riêng, do người dùng nhập. Có thêm lãi suất không kỳ hạn (普通預金) cho tiền rút trước hạn hoặc tiền chờ.
  - **Cách tính lãi**: tính theo ngày thực tế/365, dùng lịch Tokyo. Mỗi lần trả lãi đều làm tròn xuống tới yên. Mỗi sản phẩm chọn một kiểu: lãi đơn đến đáo hạn, lãi nhập gốc định kỳ (tháng, nửa năm, năm), hoặc **tái tục khi đáo hạn** (gốc + lãi sau thuế, hoặc chỉ gốc).
  - **Thuế**: mặc định hồ sơ Nhật 20,315 % = 15,315 % quốc gia + 5 % địa phương, mỗi phần làm tròn xuống riêng trên từng lần trả lãi. Có thể chọn "Không chịu thuế" hoặc tự nhập tỷ lệ (đơn vị 0,001 %).
  - **Chiến lược so sánh** (cùng dòng tiền vào: số gửi ban đầu + số gửi mỗi tháng, cùng tầm nhìn):
    (a) **Mở từng sổ**: mỗi tháng mở một sổ có kỳ hạn mới. Kỳ hạn chọn sao cho đáo hạn không vượt tầm nhìn; nếu không vượt được thì áp lãi rút trước hạn (lãi không kỳ hạn). Đáo hạn thì tái tục theo cấu hình.
    (b) **Gửi góp vào một sổ**: mỗi lần góp tính lãi từ ngày góp tới cuối tầm nhìn theo cấu hình của sổ.
    (c) **Gửi một lần** toàn bộ số ban đầu (để đối chiếu).
    (d) **Để không kỳ hạn** (đường cơ sở).
  - **Kết quả** cho mỗi chiến lược: tổng gốc, lãi trước thuế, thuế, lãi ròng, tổng cuối, lợi suất hiệu dụng năm, lịch theo tháng, ngày đáo hạn từng sổ, mức thanh khoản (số tiền rút được không mất lãi theo từng tháng).
  - **Tính ngược**: số phải gửi mỗi tháng để đạt mục tiêu T sau H tháng, theo từng chiến lược. Dùng nghiệm tuyến tính rồi kiểm lại bằng mô phỏng số nguyên, tăng dần tới khi đạt (vì có làm tròn). Tính thêm: số tháng cần để đạt T với số gửi P.
  - **Gợi ý**: luật minh bạch, không dùng AI. Ví dụ: chọn chiến lược có tổng cuối ròng cao nhất; nêu chênh lệch bằng yên. Nếu chênh lệch nhỏ hơn ngưỡng thì ưu tiên chiến lược thanh khoản tốt hơn. Cảnh báo khi kỳ hạn vượt tầm nhìn. Codex đề xuất bộ luật chi tiết; điều phối duyệt.
  - Máy tính là công cụ mô phỏng: không tự ghi giao dịch. Có thể lưu kịch bản và liên kết với Quỹ mục tiêu (dùng mục tiêu làm T).
- 2026-12-13 · **D16 – Khôi phục và sửa giao dịch** (từ báo cáo backend 3B):
  1. `confirmRestore` **bắt buộc** client gửi lại nội dung tệp, kèm `previewHash` (sha256 của tệp lúc xem trước). Server so hash rồi mới ghi. Bỏ bộ nhớ đệm 15 phút trong RAM vì không tin được trên serverless. `bodySizeLimit` 12 MB được chấp nhận.
  2. `updateTransaction` **giữ id dòng tách**: dòng có id thì cập nhật tại chỗ, dòng mới thì chèn, dòng bị bỏ thì xóa. Nếu dòng bị bỏ có `cost_shares` hoặc liên kết hoàn tiền, trả `CONFLICT` kèm danh sách. UI hỏi lại người dùng; sau khi xác nhận (`confirmDetach: true`) mới gỡ liên kết. Không bao giờ âm thầm làm mất dữ liệu chia tiền/hoàn tiền.
  3. `seed --reset` và khôi phục dùng chung một hàm xóa dữ liệu nghiệp vụ (`wipeBusinessData`), biết mọi bảng Đợt 1/2/3, theo thứ tự FK.
- 2026-12-13 · **D15a – Duyệt đề xuất D15 của Codex** (`docs/design/savings-rules.md`):
  - **A (nhận):** giữ mặc định D15. Hồ sơ sản phẩm có thêm *đơn vị gốc tính lãi* (mặc định ¥1, tùy chọn ¥100…) và *phạm vi làm tròn* (theo từng lần trả). Thuế tính và làm tròn riêng từng thành phần. Ca kiểm: lãi ¥19 → thuế ¥2 + ¥0. Không suy luận miễn thuế từ NISA.
  - **B (nhận):** lãi tính theo khoảng `[bắt đầu, kết thúc)`, lịch Tokyo, mẫu số 365 kể cả năm nhuận. Ngày góp hằng tháng neo theo ngày gốc (31/01 → 28/02 → 31/03). Tiền đáo hạn tính vào tổng của ngày kết thúc nhưng ngày đó không sinh lãi cho kỳ cũ. Dùng ngày lịch (không lịch nghỉ) và ghi rõ giả định.
  - **C (nhận một phần):** rút trước hạn dùng lãi không kỳ hạn làm giá trị thay thế, có nhãn; không có thì "Chưa tính được". Tách hai cách định giá: *giữ đến đáo hạn* và *rút hết vào ngày xem*. Chiến lược (a) dùng kỳ hạn người dùng chọn; kỳ vượt tầm nhìn thì báo khoản còn khóa. Chỉ tự rút ngắn kỳ khi người dùng bật "tự tìm kỳ phù hợp". Bảng lãi rút sớm theo bậc thời gian để **giai đoạn 2**.
  - **D (nhận):** tách *nhịp tính kép* (không, tháng, nửa năm, năm) khỏi *sự kiện trả lãi/khấu trừ thuế* (đáo hạn hoặc giữa kỳ). Thuế chỉ tính tại sự kiện trả lãi. Có sẵn mẫu sản phẩm cho người dùng chọn.
  - **E (nhận):** mặc định "Gửi góp vào một sổ · chung ngày kết thúc". Thêm tùy chọn "mỗi lần góp là một khoản có kỳ riêng". Mức gửi tối thiểu và bước gửi để giai đoạn 2.
  - **F (nhận giai đoạn 1):** giả định lãi giữ nguyên qua các kỳ tái tục (có nhãn). Khi chỉ tái tục gốc thì lãi về không kỳ hạn trong mô phỏng và vẫn tính vào tổng cuối. Bảng lãi theo ngày hiệu lực để giai đoạn 2.
  - **G (nhận):** "Gửi một lần" là *mốc tham chiếu*, không xếp hạng khi dòng góp khác nhau. Lợi suất năm là lợi suất theo dòng tiền có ngày (kiểu XIRR, ACT/365), tính bằng phép lặp số thực rồi làm tròn về đơn vị RatePpm. Tiền vẫn là số nguyên. Không hội tụ thì "Chưa tính được".
  - **H (nhận):** tìm mức góp tối thiểu bằng tìm kiếm số nguyên có chặn trên, rồi kiểm mức ngay dưới không đạt. Nếu không bảo đảm đơn điệu thì quét đủ miền khả thi hoặc báo không chứng minh được.
  - **Luật G01–G14:** duyệt đúng ngưỡng đề xuất. G11 (bảo hiểm tiền gửi theo tổ chức) cần dữ liệu tổ chức nên để giai đoạn 2. G10 (lạm phát) dùng giả định người dùng nhập.
- 2026-12-13 · **D17 – Giới hạn body 4,5 MB của Vercel**: mọi upload (CSV, backup) phải nằm dưới 4 MB **trên đường truyền**.
  - CSV nhập: tối đa 3 MB (đã áp dụng, 3A).
  - Backup/khôi phục: tải về dạng `.json.gz`, vẫn cho tải `.json` thường. Khi khôi phục, client nén gzip bằng `CompressionStream` trước khi gửi; server giải nén với giới hạn chống bom nén (tối đa 50 MB sau giải nén) và kiểm `previewHash` tính trên nội dung đã giải nén (D16.1). Payload nén > 4 MB thì báo rõ bằng tiếng Việt, kèm gợi ý.
  - Chuyển nội bộ tiền vào khi nhập CSV không gắn mã ngoài, vì UNIQUE(account_id, external_id) áp trên tài khoản nguồn.
- 2026-12-13 · **D18 – Đơn vị tiền JPY/VND** (yêu cầu mới của chủ dự án): cả ứng dụng dùng **một** đơn vị tiền, đổi được trong Cài đặt. Đây không phải đa tiền tệ theo từng tài khoản; nếu chủ dự án cần thì làm thành quyết định riêng sau.
  - `settings.currency ∈ {'JPY','VND'}`, mặc định JPY, chọn được ngay ở màn Chào mừng. Cả hai đơn vị đều không có phần lẻ, nên vẫn lưu số nguyên với giới hạn D3 như cũ.
  - Hiển thị: JPY `¥36.000`, `−¥4.000`; VND `36.000 ₫`, `−4.000 ₫` (khoảng trắng không ngắt trước ₫). Ô nhập nhận "36.000", "36000", "36.000 ₫", "36.000đ" và chữ số full-width. Mọi định dạng tiền đi qua `formatMoney(amount, currency)`; `formatYen` chỉ còn là wrapper cho JPY. UI lấy currency từ settings (server) và `CurrencyProvider`/`useMoney()` (client).
  - **Đổi đơn vị khi đã có dữ liệu**: hiện màn xem trước, cho chọn một trong hai cách:
    (1) **Chỉ đổi ký hiệu**: giữ nguyên các con số, dùng khi trước đó nhập nhầm đơn vị;
    (2) **Quy đổi theo tỷ giá do người dùng nhập**: tỷ giá lưu dạng phân số nguyên `rateNum/rateDen`, mỗi số tiền làm tròn gần nhất (half-even); tổng dòng tách và tổng phân bổ được giữ bất biến bằng phương pháp phần dư lớn nhất (largest remainder / Hamilton): mọi phần tử ≥ 0, tổng nhóm bằng quy đổi của tổng cũ. Nhóm không thể quy đổi được thì trả VALIDATION (R6-1). Số giữ của mỗi quỹ được cân lại = quy đổi của số giữ cũ (R6-2).
    Cả hai chạy trong **một** transaction, idempotent theo khóa, có số bản ghi bị ảnh hưởng. Khuyên tải backup trước; kỳ đã chốt nhận cờ xem lại. Ghi lịch sử `currency_changes` (thời điểm, kiểu, tỷ giá).
  - Mặc định gắn theo đơn vị (chỉ là gợi ý, người dùng sửa được):
    - hồ sơ thuế lãi tiết kiệm: JPY → Nhật 20,315 %; VND → "Không chịu thuế" (lãi tiền gửi ở Việt Nam hiện không chịu thuế TNCN), kèm nhãn giải thích;
    - ví dụ và placeholder dùng số hợp với đơn vị (VND: "50.000 ₫" thay vì "¥500").
  - Múi giờ nghiệp vụ vẫn là Asia/Tokyo theo đặc tả; không đổi theo đơn vị tiền.
  - Kịch bản tiết kiệm đã lưu (`savings_scenarios`) **không quy đổi** khi đổi đơn vị: mỗi kịch bản giữ cột `currency` lúc lưu và luôn hiển thị theo đơn vị đó. Nếu khác đơn vị hiện tại, UI hiện nhãn "Lưu theo ¥ / ₫" và cho tính lại theo đơn vị hiện tại thành kịch bản mới (không ghi đè). Bảng lãi và nhắc đáo hạn không có cột tiền cần đổi.
- 2026-12-13 · **D19 – Dữ liệu suy ra được tính khi đọc** (W2-1/2/3): không dùng cron, không cần "đồng bộ".
  - **Occurrence định kỳ** được tính *ảo* từ luật cho mọi tầm nhìn khi đọc (dự báo, danh sách kế hoạch, Còn tiêu được). Chỉ ghi thành `planned_items` khi người dùng thao tác trên một lần cụ thể (sửa, bỏ qua, khớp, xác nhận). Lần đã ghi thay thế lần ảo cùng `occurrenceKey`.
  - **Nghĩa vụ trả thẻ** theo kỳ sao kê (D13.1) được tính khi đọc từ giao dịch thật của thẻ, gồm cả **dư nợ đầu** (đưa vào kỳ sao kê đầu tiên). Chỉ ghi khi người dùng ghi đè ngày trích, phân bổ tay, hoặc liên kết kế hoạch nhập tay.
  - Nguyên tắc chung giữ nguyên: query không ghi DB.
- 2026-12-13 · **D20 – Khớp kế hoạch khác số tiền** (UI2 high). Đặc tả: "loại phần dự kiến **tương ứng** khỏi dự báo".
  - Số thực tế ≥ số dự kiến: kế hoạch được khớp đủ và rời dự báo. Phần vượt hiển thị như chênh lệch thông tin.
  - Số thực tế < số dự kiến: UI bắt buộc người dùng chọn (không có mặc định ngầm):
    (a) **"Còn lại {chênh} vẫn dự kiến"**: kế hoạch khớp một phần; phần còn lại vẫn ở dự báo cùng ngày, hoặc ngày người dùng chọn.
    (b) **"Đã xong, bỏ phần còn lại"**: kế hoạch đóng.
    Backend: input `matchPlannedItem` thêm `remainder?: 'keep' | 'close'`. Khi số tiền lệch mà thiếu trường này thì trả `VALIDATION`. `keep` tạo khoản kế hoạch còn lại (liên kết với kế hoạch gốc) trong cùng transaction, idempotent theo khóa.
  - Gợi ý khớp xếp theo độ lệch số tiền và ngày. Lệch số tiền > 20% thì hiện cảnh báo trước khi khớp.
- 2026-12-13 · **Giữ chỗ số migration**: 0011 = ledger guard columns (2B, đã merge). 0012 dành cho máy tính tiết kiệm. 0013 dành cho D20 (khớp một phần) nếu cần. Nhánh nào cần thêm thì hỏi điều phối.
- 2026-12-14 · **D21 – Thứ tự dùng tài khoản cho việc kỹ sư** (chủ dự án): (1) tài khoản Claude đang chọn → (2) khi gần hết hạn mức, chuyển sang tài khoản Claude còn lại (`orca account select --agent claude --account <system|email>`; chỉ áp dụng cho worker khởi động sau, worker cũ cần mở lại phiên) → (3) **chỉ khi cả hai tài khoản Claude đều gần hết** mới giao việc kỹ sư cho Codex. Khi Claude đặt lại hạn mức thì quay về Claude. Kiểm định độc lập ưu tiên Claude. Báo cáo ghi rõ model đã dùng.
- 2026-12-14 · **D22 – Giảm kiểm thử để đẩy nhanh** (chủ dự án): worker chỉ chạy typecheck + lint + test của file mình sửa trong lúc làm; cuối task chạy `pnpm test` một lần và e2e của đúng màn hình đã đụng; không chụp lại ảnh trừ khi giao diện đổi lớn. Điều phối sau mỗi merge chỉ chạy typecheck + lint; test toàn bộ, nghiệm thu, build và e2e đầy đủ chỉ chạy trước khi đưa `main` lên và lúc bàn giao. Gộp các lượt kiểm định còn lại thành một lượt nhẹ (chỉ lỗi nghiệp vụ hoặc bảo mật mức high trở lên); bỏ vòng rà ảnh cuối.
- 2026-12-14 · **D23 – Phiên bản tiền chống ghi sai đơn vị** (FIN-1, FIN-5): `settings.money_epoch` (số nguyên, tăng mỗi lần `changeCurrency` ghi thật, cả relabel lẫn convert) được trả trong `AppStatusVM`. Mọi action ghi số tiền phải nhận `moneyEpoch` **bắt buộc** (schema chung `moneyWriteBase` gộp vào các input có tiền). Client gắn trường này tự động qua `useActionForm`/CurrencyProvider. Server so với giá trị trong DB **bên trong transaction ghi**; lệch thì trả `CONFLICT` với `details.reason = 'currency_changed'` và thông điệp "Đơn vị tiền của sổ vừa thay đổi. Tải lại trang để nhập theo {đơn vị}." Không ghi gì. Lưu kịch bản tiết kiệm gửi thêm `computedCurrency`; khác đơn vị hiện tại thì CONFLICT.
- 2026-12-14 · **D20a – Vòng đời phần còn lại** (FIN-2, FIN-3, FIN-6): phần còn lại luôn = kế hoạch − giao dịch khớp (nếu dương), tính lại trong cùng transaction ở mọi thao tác làm thay đổi một trong hai phía.
  - Bỏ khớp rồi khớp lại: kích hoạt lại hoặc cập nhật bản ghi phần còn lại có sẵn (khóa `remainder:<id>`), không tạo mới cũng không để mất.
  - Xóa giao dịch đã khớp: kế hoạch gốc trở lại `planned`, phần còn lại bị hủy.
  - Sửa số tiền giao dịch đã khớp: tính lại phần còn lại. Nếu giao dịch ≥ kế hoạch thì đóng phần còn lại. Nếu lựa chọn trước đó là `close` thì giữ nguyên `close`.
- 2026-12-13 · Chạy song song: điều phối merge phần nền móng đã commit (e69e7ec) vào `develop`, rồi khởi động backend/auth/frontend trước khi hợp đồng xong. Mỗi worker làm phần không phụ thuộc trước, rồi `git merge develop` khi được báo.
- 2026-12-13 · Migration: trước khi có DB production, điều phối được phép xóa và sinh lại `drizzle/` từ schema đã gộp khi tích hợp các nhánh song song, để tránh xung đột số thứ tự/snapshot.
- 2026-12-14 · **D25 – Tư vấn phân bổ và đánh giá tháng** (đặc tả `docs/superpowers/specs/2026-12-14-ai-center-design.md` §4–§5; quy tắc số ở `docs/calculation-rules.md` §9):
  1. **Bộ tính tất định** `src/domain/advisor/` (hàm thuần, tiền số nguyên): đánh giá chi tiêu theo danh mục qua tối đa 6 kỳ đã qua và phương án phân bổ thu nhập kỳ đích theo xô cố định → thiết yếu → linh hoạt → tiết kiệm/dự phòng → quỹ mục tiêu, ba biến thể `balanced`/`aggressive`/`target` (Tiết kiệm mạnh luôn hạ danh mục linh hoạt về sàn 60 %, phần chênh vào tiết kiệm). Cùng dữ liệu cho cùng kết quả, không phụ thuộc thứ tự đầu vào. Khi thu nhập > 0: Σ hạn mức + Σ nạp quỹ + tiết kiệm ≤ thu nhập.
  2. **AI chỉ diễn giải** (`src/server/ai/advisor-narrative.ts`): một request Groq không công cụ, bản tóm tắt ≤ 5.000 ký tự, `max_completion_tokens` 700, `response_format: json_object` (ghi đè qua `fetchImpl` của `createGroqChat`, không sửa groq.ts). Câu nào chứa số không có trong bản tóm tắt (trừ số ≤ 12) bị thay bằng câu theo luật; `refId` lạ → null. Lỗi/thiếu key/JSON hỏng → văn bản theo luật, trang vẫn đủ số.
  3. **Lưu trữ** (migration 0015): `advisor_reviews` UNIQUE(`period_start`), `result`/`narrative` JSON, `status ∈ {pending, applied, dismissed}`, `money_epoch` lúc tính; `advisor_applications` UNIQUE(`idempotency_key`). Cả hai nằm trong sao lưu (tùy chọn khi khôi phục tệp cũ) và `wipeBusinessData`. Cột `money_epoch` không sao lưu: sau khôi phục hoặc đổi đơn vị (D18/D23) đánh giá bị coi là cũ và được tính lại ở lần `ensureMonthlyReview` kế. `advisor_applications.result` là lịch sử, không quy đổi khi đổi đơn vị.
  4. **Tạo lười, không cron**: `ensureMonthlyReview()` tạo đánh giá cho kỳ ngay trước kỳ chứa hôm nay nếu kỳ đó có dữ liệu (`INSERT … ON CONFLICT DO NOTHING`). Chỉ tiến trình vừa chèn mới gọi AI, nên gửi song song vẫn một hàng và một request. Query đọc không ghi.
  5. **Đánh giá lại**: tối đa một lần mỗi 10 phút cho mỗi đánh giá (`ADVISOR_REGENERATE_COOLDOWN_MS`), giành lượt bằng một câu UPDATE có điều kiện; sớm hơn trả CONFLICT `details.reason = "rate_limited"`, `retryAfterMs`. Đánh giá lại đưa `dismissed` về `pending`, giữ `applied`.
  6. **Áp dụng** (`applyAllocationPlan`, người dùng đã xác nhận): một transaction có `moneyEpoch`; tính lại phương án theo cùng tham số và so `planHash` (lệch → CONFLICT `plan_changed`, UI gọi lại `planAllocation`); kỳ đích chưa có thì tạo theo D6a; ghi hạn mức cơ bản bằng `allocationsRepo.setAllocation` và nạp quỹ bằng `goal_hold` từ Chưa phân bổ (khóa `advisor:<key>:<goalId>`); kỳ đã chốt → PERIOD_CLOSED. Gửi lại cùng `idempotencyKey` trả bản gốc, không ghi trùng. Tiết kiệm tự do và dự phòng không ghi movement (tiền ở lại Chưa phân bổ).
  7. Khoản kế hoạch/định kỳ **không gắn danh mục** (trả thẻ, chuyển khoản) không trừ khỏi thu nhập, vì chi thật luôn có danh mục và đã nằm trong lịch sử chi; khoản có danh mục làm sàn cho danh mục đó.
  8. **D25a – Giới hạn ổn định** (2026-12-14, sau ảnh trang chủ đề xuất Tàu điện ¥8.000 → ¥2.500 khi mới có 1 kỳ dữ liệu): dưới 2 kỳ đầy đủ thì không hạ hạn mức cố định/thiết yếu dưới hạn mức hiện tại, chỉ điều chỉnh nhóm linh hoạt; đủ dữ liệu thì mỗi kỳ hạ cố định/thiết yếu tối đa `ESSENTIAL_MAX_DROP_PCT` = 15 % so với hạn mức hiện tại. Ngoại lệ: người dùng tự nhập số tiết kiệm ở Theo mục tiêu/Tiết kiệm mạnh mà không đạt nếu không cắt thêm. Dòng phương án và mục cắt có `reason`; phần không hạ được ở lại phần dư/tiết kiệm, ghi chú nói rõ khi mục tiêu không đạt. Chi tiết: `docs/calculation-rules.md` §9.3 bước 2a.
- 2026-12-15 · **D25b – Kế hoạch tháng 50/30/20, tự phân bổ, tự bù, tiền thừa là tiết kiệm** (đặc tả `docs/superpowers/specs/2026-12-15-month-plan-loans-design.md` §2–§4, UX audit #1 #2 #4 #11 #27; quy tắc số ở `docs/calculation-rules.md` §9.4–§9.8):
  1. **Nạp quỹ chỉ từ Chưa phân bổ đang có (UX #1).** Trong sổ cái (D6/D14), thu nhập không bao giờ chảy vào "Chưa phân bổ"; dòng này chỉ có tiền khi movement chuyển vào (chuyển dư khi chốt kỳ, tiền thừa kỳ trước ở mục 6, nhả quỹ, điều chỉnh). Chọn hướng (b) của báo cáo, nhất quán với sổ cái: áp dụng phương án chỉ ghi `goal_hold` trong phạm vi Chưa phân bổ còn lại của kỳ đích, không bao giờ làm âm; phần thiếu lưu ở `advisor_goal_targets` và được nạp lười ("nạp khi có tiền") khi Chưa phân bổ có tiền (mở app hoặc `runAdvisorAutomation`). Hướng (a) (ghi thu nhập vào Chưa phân bổ) bị loại vì Chưa phân bổ trong engine không trừ hạn mức cơ bản nên sẽ hiện số dư ảo.
  2. **Áp dụng lại chỉ ghi phần chênh (UX #2).** Số tư vấn đã nạp cho (kỳ, quỹ) đọc từ sổ cái: movement có khóa `advisor:…` và các movement đảo chúng. Mục tiêu mới lớn hơn ⇒ nạp thêm phần chênh; nhỏ hơn ⇒ `goal_release` phần thừa. Hạn mức cơ bản vốn là ghi đè. Số cần nạp/kỳ tính theo số quỹ giữ ở **đầu** kỳ đích nên áp dụng lại không tự đổi mục tiêu. Xem trước (`applyPreview`) và lúc ghi dùng chung một hàm.
  3. **Thẻ gợi ý theo trang (UX #4)** dùng `getAdvisorHint()`: phương án tính trực tiếp từ số hiện tại cho kỳ chứa hôm nay + lần áp dụng gần nhất ("Đã áp dụng ngày dd/MM · Xem"), không dùng ảnh chụp trong đánh giá đã lưu.
  4. **Kỳ đang chạy (UX #11 #27).** Không đề xuất hạn mức thấp hơn số đã chi trong kỳ đích (làm tròn lên theo bước); không chỉ định kỳ đích mà kỳ hiện tại đã qua quá nửa ⇒ nhắm kỳ kế (cả đánh giá tháng). Chênh với hạn mức hiện tại nhỏ hơn một bước làm tròn ⇒ giữ nguyên (`unchanged`).
  5. **50/30/20 là phương án mặc định** (`rule_50_30_20`, `ADVISOR_DEFAULT_VARIANT`): xô tiết kiệm 20 % thu nhập giữ trước (nạp quỹ + dự phòng + tự do; trả nợ khi module nợ có), nhu cầu (cố định + thiết yếu theo trung vị và giới hạn D25a) không bao giờ bị cắt, sở thích được cắt để vừa; nhu cầu + sở thích < 80 % thì phần dư vào tiết kiệm. Phương án ghi rõ tỷ lệ thực tế. Cân bằng / Tiết kiệm mạnh / Theo mục tiêu giữ làm lựa chọn phụ; đánh giá tháng lưu cả ba, 50/30/20 đứng đầu.
  6. **Tiền thừa kỳ này là tiết kiệm kỳ sau** (chủ dự án, 2026-12-15). Khi tự động bật, lúc chốt kỳ: danh mục chính sách `carry` (trừ danh mục trong `keepCarryCategoryIds` người dùng chủ động giữ) chuyển dư về Chưa phân bổ kỳ kế thay vì về chính danh mục; `return_unassigned` và `to_goal` giữ nguyên. Thêm một movement `adjustment` vào Chưa phân bổ kỳ kế = max(0, thu nhập thực nhận − Σ hạn mức cơ bản − Σ chi vượt), khóa `advisor:carryover:<kỳ>` (chốt lại không ghi trùng). Phương án kỳ kế hiện `carryoverSavings` (đứng ngoài tỷ lệ 20 %, không vào `achievedSavings`, không bao giờ thành hạn mức tiêu); kỳ trước đã hết mà chưa chốt ⇒ số dự kiến. Vì cờ "đã chủ động chọn carry" không có trong dữ liệu cũ, mọi `carry` đều được coi là mặc định cho tới khi người dùng thêm danh mục vào danh sách giữ.
  7. **Kế hoạch tháng (§3).** `advisor_period_plans` (UNIQUE kỳ) + `advisor_special_items`. Khoản đặc biệt có hạn mức riêng: gắn danh mục thì cộng vào hạn mức danh mục đó, không gắn thì vào danh mục "Khoản đặc biệt tháng này" (nhóm `one_off`, chuyển dư `return_unassigned`, tạo khi áp dụng với khóa cố định). Nguồn: sở thích trước, rồi tiết kiệm (cảnh báo + % tiết kiệm còn lại), không bao giờ nhu cầu.
  8. **Tự động (§4), mặc định BẬT** (`advisor_settings`, không có dòng = bật). Là ngoại lệ có chủ đích của D24, chỉ cho hạn mức cơ bản, movement ngân sách và giữ/nhả quỹ, không bao giờ cho giao dịch tiền thật. Tự phân bổ: khi lưu kế hoạch tháng (kỳ hiện tại), hoặc lười khi mở app sau 3 ngày đầu kỳ chưa trả lời (ghi `auto_skipped`) nếu kỳ chưa qua quá nửa (mở app muộn thì không đổi hạn mức kỳ gần hết, giống #11); mỗi kỳ một lần trừ khi người dùng sửa kế hoạch. Nghiệm thu Đợt 1 (`tests/acceptance/support/app.ts`) tắt tự động sau onboarding vì kiểm cơ chế thủ công của D6. Dùng biến thể đã áp dụng thủ công cho kỳ nếu có, không thì 50/30/20. Tự bù: chạy sau `createTransaction`/`updateTransaction` khoản chi (transaction riêng sau khi giao dịch đã ghi, lỗi không làm hỏng việc ghi), chỉ xét danh mục của khoản chi; luật ở calculation-rules §9.7; không bao giờ lấy từ Chưa phân bổ (gồm tiền thừa kỳ trước) hay quỹ. Mỗi việc ghi `advisor_actions` (nhật ký "AI đã làm") kèm dữ liệu hoàn tác; hoàn tác một chạm đảo movement (reversal D6), khôi phục hạn mức cơ bản/số muốn nạp cũ nếu chưa bị sửa tiếp; đổi `money_epoch` (đổi đơn vị, khôi phục) ⇒ không hoàn tác được. Tắt ⇒ quay về đề xuất kèm Xác nhận.
  9. **Migration 0016**: 5 bảng mới, tất cả trong sao lưu (tùy chọn khi khôi phục tệp cũ) và `wipeBusinessData`; `advisor_special_items.max_amount`, `advisor_goal_targets.target_amount` được quy đổi khi đổi đơn vị (D18). Dựng lại `advisor_reviews`/`advisor_applications` để CHECK nhận biến thể mới; migration giữ nguyên liên kết `advisor_applications.review_id` (khóa ngoại bật trong transaction migrate sẽ SET NULL nếu không giữ).
- 2026-12-14 · **D26 – Giao diện AI làm trung tâm** (đặc tả `docs/superpowers/specs/2026-12-14-ai-center-design.md` §6):
  1. **URL**: `/` là **Trang chủ = trung tâm AI** (ô hỏi lớn + gợi ý nhanh, đánh giá tháng + phân bổ đề xuất, cột số chính: còn tiêu được đến kỳ lương, ngân sách còn, sắp tới, cảnh báo). Tổng quan chi tiết cũ giữ nguyên nội dung ở **`/tong-quan`**. URL cũ của Tổng quan có bộ lọc thời gian (`/?range=…&anchor=…`, `from`/`to`) chuyển hướng 307 sang `/tong-quan` giữ nguyên tham số; `back=/?range=…` vẫn ghi "Về Tổng quan". `/tro-ly` (trợ lý toàn trang) giữ nguyên.
  2. **Điều hướng**: sidebar desktop có nút "Hỏi Sổ Tiền… Ctrl/⌘ K" dưới logo, danh sách bắt đầu bằng **Trợ lý AI**, rồi Trang chủ, Tổng quan, các mục cũ giữ thứ tự. Thanh dưới mobile 5 ô: Trang chủ · Giao dịch · **[Trợ lý, nút tròn nổi ở giữa]** · Ngân sách · Thêm (Dòng tiền, Quỹ, Tiết kiệm, Báo cáo, Tổng quan, Trợ lý AI, Tài khoản, Cài đặt nằm trong "Thêm"). Dải "Thêm giao dịch" trên mobile giữ nguyên.
  3. **Panel trợ lý mọi trang**: một khung chat duy nhất (`AssistantChat` bọc trong `AssistantProvider`), mở bằng nút, Ctrl/⌘+K, ô hỏi trang chủ, gợi ý nhanh, thẻ gợi ý theo trang. Panel **luôn mount, ẩn khi đóng** để câu trả lời đang chờ không mất khi người dùng đóng panel; vì Radix Dialog `forceMount` gắn `aria-hidden` cho cả app ngay khi mount, panel tự làm phần hộp thoại: `role="dialog"`/`aria-modal` chỉ khi mở, nền `inert`, Tab xoay vòng trong panel, Esc đóng, trả focus về nút đã mở, khóa cuộn trang nền. Desktop là cột phải 28 rem có lớp phủ; dưới 1024 px toàn màn hình. Ở `/tro-ly` không mount panel, phím tắt chỉ focus ô chat của trang. Gợi ý câu hỏi theo trang (`src/lib/ui/assistant-suggestions.ts`), số ví dụ theo đơn vị sổ. Lối tắt chụp/tải hóa đơn (camera ở ô hỏi và đầu panel) thu nhỏ ảnh rồi gắn sẵn vào ô nhập. Sửa trong `assistant-chat.tsx` chỉ là props bố cục: `suggestions`, `inbox` (tin từ ngoài, xử lý sau khi khôi phục phiên), `layout: "page" | "panel"`.
  4. **Thẻ đánh giá tháng + phân bổ** theo contract D25: server vẽ sẵn đánh giá mới nhất; khi mở trang chủ thẻ gọi `ensureMonthlyReview` (tạo lười). Biến thể dạng radio (Cân bằng / Tiết kiệm mạnh / Theo mục tiêu + ô số tiết kiệm mỗi kỳ và quỹ ưu tiên), thanh xô có chú giải kèm số, bảng hạn mức theo xô (hiện tại → đề xuất → thay đổi), nạp từng quỹ, tiết kiệm, ghi chú/không khả thi. "Áp dụng" mở hộp xác nhận liệt kê hạn mức đổi và tiền nạp quỹ; một `idempotencyKey` cho mỗi lần xác nhận; CONFLICT → gọi lại `planAllocation` với **đúng tham số đã lập** rồi bắt xác nhận lại. "Đánh giá lại" tôn trọng `canRegenerate`/`retryAfterMs`. Groq lỗi: nhãn "Theo luật" + lý do, số vẫn đầy đủ. Giao diện không tự tính số tiền mới.
  5. **Thẻ gợi ý theo trang** (phương án Cân bằng của đánh giá mới nhất): Ngân sách (hạn mức đề xuất kỳ đích), Quỹ mục tiêu (cần nạp mỗi kỳ để kịp hạn), Tiết kiệm (số tiết kiệm của phương án + "muốn có T sau H kỳ" qua `goalWhatIf`, liên kết máy tính lãi). Không có đánh giá thì Ngân sách/Quỹ không hiện thẻ.
  6. **Biểu đồ dự báo**: tick hai trục tự tính theo bề rộng đo được (`src/lib/ui/chart-axis.ts`), trục tiền một dòng có 0, trục ngày neo nhãn đầu trái/cuối phải, mobile bỏ năm trên trục; nhãn "Ngày lương" ở dải lề trên; e2e kiểm không nhãn SVG nào chồng hay tràn mép.
- 2026-12-15 · **D28 – Sửa số liệu theo kiểm định UX** (`docs/reviews/ux-audit-2026-12-14.md` #3, #30, #31, #33):
  1. **#3 – Tiền trong câu chữ theo đơn vị sổ** (bổ sung D18): mọi câu hiển thị dựng ở server/domain có số tiền (cảnh báo âm ở Ngân sách, cảnh báo của action ngân sách, giới hạn nạp/rút/dùng quỹ, lưu trữ quỹ còn tiền, khớp kế hoạch, thông điệp phương pháp ngân sách, chia tiền/hoàn tiền) định dạng bằng `formatMoney(amount, currency)` với `currency` đọc từ `settings` (`settingsRepo.readCurrency`, `ds.settings.currency`). Hàm domain nhận đơn vị qua tham số (`assertWithinHeld(…, currency)`, `planSplit(…, currency)`) hoặc trường tùy chọn của đầu vào (`PlanningBudgetState.currency`, `SharedExpenseInput.currency`, mặc định JPY để code cũ không đổi). Domain tiết kiệm giữ `formatYen` rồi đổi ký hiệu ở `localizeMoneyText` (đã có), nay áp cả cho mô tả điều kiện gợi ý. `formatYen` chỉ còn ở domain tiết kiệm và script nội bộ. Câu kiểm tra trung tính bỏ chữ "yên" ("Số tiền phải là số nguyên…"). Test VND: `tests/integration/vnd-messages.test.ts`.
  2. **#31 – Ba con số "Đã chi"**: nguyên nhân là ba định nghĩa khác nhau, không phải lỗi tính. Tổng quan = Σ chi − Σ hoàn theo ngày giao dịch, mọi tài khoản, **đến hết hôm nay**. Báo cáo mặc định "Phần tôi thực sự chịu" = trừ phần người khác chịu trong chia tiền, hoàn tiền đã liên kết tính vào ngày mua gốc. Giao dịch = Σ chi − Σ hoàn trên **cả khoảng lọc**, gồm khoản ghi trước cho ngày sau hôm nay. (Chênh ¥1.200 trong ảnh audit là khoản thêm thử giữa hai lần đo.) Không đổi định nghĩa; thêm số đối chiếu: `ReportComparisonVM.spendingGap = { spending, difference }` (chỉ `my_cost`, khi khác) và `TransactionListVM.totals.spendingAfterToday`. UI ghi rõ "Tổng chi trừ hoàn tiền … là X (con số Đã chi ở Tổng quan). Chênh Y là phần người khác chịu và hoàn tiền tính vào ngày mua gốc" và "(gồm X ghi cho ngày sau hôm nay)".
  3. **#30 – Tiền mặt âm**: `negativeBalanceWarnings` (domain/cashflow) xét tài khoản `cash`/`ewallet` chưa lưu trữ có số dư (đến hết hôm nay) < 0; ngân hàng (thấu chi) và thẻ (dư nợ) không xét. Trả trong `AccountsVM.warnings` và `OverviewVM.accountWarnings` (câu theo đơn vị sổ). UI hiện thông báo ở trang chủ và Tài khoản, nút "Điều chỉnh số dư" dẫn tới Đối soát.
  4. **#33 – Lương trả sớm khi rơi vào cuối tuần/ngày lễ**: cột `settings.payday_early` (migration **0016_payday_early** — đánh số lại khi merge vì merge trước advisor/loans; mặc định bật), sửa qua `updateSettings({ paydayEarly })`, công tắc ở Cài đặt › Kỳ lương. Bật thì:
     - "Ngày lương kế" của D7 (`nextPayday` trong Tổng quan/Dòng tiền/mô phỏng, cửa sổ "Còn tiêu được", mốc "Ngày lương" của biểu đồ) là **ngày tiền về** = ngày làm việc ngân hàng Nhật liền trước mốc kỳ nếu mốc là thứ Bảy/Chủ nhật/ngày lễ/31-12, 2-1, 3-1. Hôm nay đã tới/qua ngày tiền về đó (lương đã về, kỳ chưa đổi) thì lấy ngày tiền về của mốc kỳ sau. Chỉ áp dụng ở chế độ kỳ lương (ở chế độ tháng dương lịch mốc kỳ không phải ngày lương). VM trả thêm `paydayShiftedFrom` để UI ghi "(lương về sớm vì 25/10 là ngày nghỉ)".
     - Lịch định kỳ "theo ngày lương" sinh lần ở ngày tiền về (`RecurrenceFrequency.monthly.businessDayShift = "previous_jp"`); khóa lần vẫn theo ngày gốc nên ngoại lệ/khớp cũ giữ nguyên; lần đã ghi thành kế hoạch giữ ngày đã ghi.
     - Thu nhập của kỳ (`loadIncomeBasis`, D13.2, dùng cho phương pháp ngân sách và tư vấn) lấy cửa sổ [ngày tiền về của mốc đầu, ngày tiền về của mốc cuối) để lương về sớm vẫn thuộc kỳ mới.
     - **Không** đổi ranh giới kỳ ngân sách (D4), `budget_periods`, báo cáo theo kỳ.
     - Ngày lễ: bảng tĩnh 2026–2028 trong `src/domain/dates/jp-business-days.ts` (nguồn: Nội các phủ, CSV `syukujitsu.csv`; xuân/thu phân 2028 là ngày tính trước, cần kiểm lại khi công bố 2/2027). Ngoài bảng chỉ xét cuối tuần và nghỉ cuối/đầu năm. Thêm năm thì cập nhật bảng.
  5. Chồng lấn với worker song song: `loadIncomeBasis` (tư vấn `advisor` gọi) đổi cửa sổ khi lương về sớm; trang chủ (`ui-ai`) thêm một dòng `BalanceWarnings` và ghi chú ngày lương. Trợ lý AI chưa có công cụ sửa cài đặt nào (kể cả `paydayEarly`), để việc riêng.
