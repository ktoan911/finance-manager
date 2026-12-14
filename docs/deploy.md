# Triển khai: Vercel + Turso

Tài liệu này chỉ **chuẩn bị**. Người triển khai là chủ dự án; các bước cần tài khoản của chủ dự án được đánh dấu **[CẦN TÀI KHOẢN]**. Không bước nào trong repo tự deploy hay tạo tài nguyên cloud.

Quy tắc chung: không dán secret vào chat, issue, commit hay log. Secret chỉ nằm ở Vercel Environment Variables và trình quản lý mật khẩu của chủ dự án.

## 1. Cơ sở dữ liệu Turso

Cần hai DB tách biệt để dữ liệu preview/dev không bao giờ chạm production.

**[CẦN TÀI KHOẢN]** Cài CLI và đăng nhập: `curl -sSfL https://get.tur.so/install.sh | bash` rồi `turso auth login`.

```bash
# DB production (chọn vùng gần Tokyo, ví dụ nrt)
turso db create so-tien-prod --location nrt
# DB riêng cho Preview + Development
turso db create so-tien-dev --location nrt

turso db show so-tien-prod --url     # libsql://so-tien-prod-<org>.turso.io
turso db show so-tien-dev --url
```

### Token (quyền tối thiểu, có hạn)

Dùng **token theo DB**, mỗi DB một token riêng, không dùng token cấp nhóm hay token toàn tổ chức:

```bash
turso db tokens create so-tien-prod --expiration 90d          # đọc/ghi, hết hạn sau 90 ngày
turso db tokens create so-tien-dev  --expiration 90d
# Chỉ để xem dữ liệu (ví dụ công cụ đọc/backup đọc): thêm --read-only
turso db tokens create so-tien-prod --read-only --expiration 30d
```

- Ghi lịch gia hạn token (trước ngày hết hạn tạo token mới, cập nhật Vercel, redeploy, rồi `turso db tokens invalidate <db>` để thu hồi token cũ).
- Nghi lộ token: tạo token mới ngay, cập nhật Vercel, redeploy, rồi `turso db tokens invalidate so-tien-prod`.
- Token production chỉ được đặt ở scope **Production** trên Vercel (mục 2).

### Vùng triển khai (D9a)

- Turso: tạo DB ở `nrt` (Tokyo) như trên; nếu Turso không còn cung cấp `nrt` thì chọn vùng gần Tokyo nhất mà Turso đang có và ghi lại ở đây.
- Vercel Functions chạy ở **`hnd1` (Tokyo)**, cấu hình sẵn trong `vercel.json` (`"regions": ["hnd1"]`). Mặc định của Vercel là `iad1` (Washington): mỗi round-trip tới Turso `nrt` khi đó khoảng 150 ms, còn `hnd1` ↔ `nrt` chỉ vài ms.
- **[CẦN TÀI KHOẢN]** Sau deploy đầu tiên, kiểm ở Vercel → Project → Settings → Functions → Function Region là `hnd1` (gói Hobby chỉ chọn được một vùng, `vercel.json` vẫn áp dụng).
- Số câu lệnh SQL mỗi thao tác (đo bằng `REVIEW_PERF=1 pnpm vitest run tests/review/backend-perf.test.ts`, 20.000 giao dịch): trang đọc 13–16 câu (chạy song song, phần lớn gom trong cùng lượt gửi), `createTransaction` 10, `transferBudget` 9, `advanceBudget` 10 (đã gồm BEGIN/COMMIT). Ở cùng vùng, một lần chuyển/ứng ngân sách giữ khóa ghi cỡ vài chục ms.
- Khi đã có Turso dev: đo lại thời gian thật của `transferBudget`/`advanceBudget` trên Preview trỏ `so-tien-dev` và ghi kết quả vào mục này.

## 2. Biến môi trường trên Vercel

**[CẦN TÀI KHOẢN]** Vercel → Project → Settings → Environment Variables. Đặt từng biến cho đúng môi trường. Đánh dấu **Sensitive** cho biến bí mật. Không biến nào có tiền tố `NEXT_PUBLIC_`.

| Biến                                        | Production                                           | Preview                        | Development                                |
| ------------------------------------------- | ---------------------------------------------------- | ------------------------------ | ------------------------------------------ |
| `TURSO_DATABASE_URL`                        | URL `so-tien-prod`                                   | URL `so-tien-dev`              | `file:./.data/dev.db` (hoặc `so-tien-dev`) |
| `TURSO_AUTH_TOKEN`                          | token `so-tien-prod`                                 | token `so-tien-dev`            | để trống nếu dùng file                     |
| `BETTER_AUTH_SECRET`                        | chuỗi riêng ≥ 32 ký tự (`openssl rand -base64 32`)   | chuỗi **khác**                 | tuỳ ý                                      |
| `BETTER_AUTH_URL`                           | `https://<domain-production>`                        | domain Preview cố định (mục 2) | `http://localhost:3000`                    |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | OAuth client production                              | cùng client hoặc client riêng  | client dev                                 |
| `OWNER_EMAIL`                               | email Google của chủ sở hữu                          | cùng email                     | cùng email                                 |
| `AUTH_DEV_LOGIN`                            | **không đặt** (hoặc `0`)                             | không đặt                      | `1` nếu cần                                |
| `APP_FIXED_NOW`                             | **không đặt** (bị cấm ở production)                  | không đặt                      | tuỳ ý                                      |
| `AI_PROVIDER`                               | bỏ trống (tự chọn) hoặc `cloudflare` / `groq` (D24b) | bỏ trống                       | bỏ trống                                   |
| `CLOUDFLARE_ACCOUNT_ID`                     | Account ID Cloudflare (D24b)                         | tuỳ chọn                       | tuỳ chọn                                   |
| `CLOUDFLARE_AI_API_TOKEN`                   | API token Workers AI (Secret, D24b)                  | tuỳ chọn                       | tuỳ chọn                                   |
| `CLOUDFLARE_AI_MODEL`                       | bỏ trống = `@cf/qwen/qwen3.8-27b`                    | bỏ trống                       | bỏ trống                                   |
| `AI_INPUT_TOKEN_BUDGET`                     | bỏ trống = theo `GROQ_*` cùng tên (D24b)             | bỏ trống                       | bỏ trống                                   |
| `AI_MAX_COMPLETION_TOKENS`                  | bỏ trống = theo `GROQ_*` cùng tên (D24b)             | bỏ trống                       | bỏ trống                                   |
| `AI_MAX_WAIT_SECONDS`                       | bỏ trống = theo `GROQ_*` cùng tên (D24b)             | bỏ trống                       | bỏ trống                                   |
| `AI_REASONING_EFFORT`                       | bỏ trống = theo `GROQ_*` cùng tên (D24b)             | bỏ trống                       | bỏ trống                                   |
| `GROQ_API_KEY`                              | key Groq (Secret) để bật trợ lý AI (D24)             | tuỳ chọn                       | tuỳ chọn                                   |
| `GROQ_MODEL`                                | bỏ trống = `qwen/qwen3.8-27b`                        | bỏ trống                       | bỏ trống                                   |
| `GROQ_INPUT_TOKEN_BUDGET`                   | bỏ trống = `6000` (gói miễn phí, D24a)               | bỏ trống                       | bỏ trống                                   |
| `GROQ_MAX_COMPLETION_TOKENS`                | bỏ trống = `900` (gói miễn phí, D24a)                | bỏ trống                       | bỏ trống                                   |
| `GROQ_MAX_WAIT_SECONDS`                     | bỏ trống = `60` (0–90, D24a)                         | bỏ trống                       | bỏ trống                                   |
| `GROQ_REASONING_EFFORT`                     | bỏ trống = `low` (none/low/medium/high/default)      | bỏ trống                       | bỏ trống                                   |

Lưu ý:

- Trợ lý AI chọn nhà cung cấp (D24b): đặt `AI_PROVIDER` hoặc để trống; có đủ hai biến Cloudflare thì dùng Workers AI, không thì Groq. Cách lấy biến Cloudflare:
  1. Đăng nhập dash.cloudflare.com, mở **AI → Workers AI**, chọn **Use REST API**.
  2. Chọn **Create a Workers AI API Token**, xem thông tin điền sẵn, **Create API Token**, rồi **Copy API Token** → đặt vào `CLOUDFLARE_AI_API_TOKEN` (Secret, chỉ server). Nếu tự tạo token ở My Profile → API Tokens thì cấp đủ hai quyền **Workers AI - Read** và **Workers AI - Edit** cho đúng account.
  3. Cũng ở trang đó, copy **Account ID** → `CLOUDFLARE_ACCOUNT_ID`.
  4. Gói Free: 10.000 neurons/ngày, reset 00:00 UTC (9:00 sáng giờ Tokyo). Với `qwen3.8-27b` một câu hỏi thường tốn khoảng 190–400 neurons (25–50 câu/ngày); hết thì trợ lý báo "hết lượt AI miễn phí hôm nay", các số theo luật vẫn dùng được. Theo dõi neurons ở trang Workers AI của dashboard.
- Trợ lý AI (D24a): trang `/tro-ly` đặt `maxDuration = 120` giây vì có thể phải chờ giới hạn theo phút của Groq gói miễn phí. Cần Vercel Fluid Compute (mặc định cho project mới; gói Hobby cho tối đa 300 giây). Nếu project tắt Fluid Compute, gói Hobby chỉ cho 60 giây: đặt `GROQ_MAX_WAIT_SECONDS` ≤ 30.
- Ứng dụng **từ chối khởi động** nếu `AUTH_DEV_LOGIN=1` hoặc `APP_FIXED_NOW` có mặt khi `NODE_ENV=production`. Vercel đặt `NODE_ENV=production` cho cả Production lẫn Preview, nên **không đặt `AUTH_DEV_LOGIN=1` ở Preview**.
- **Preview (SEC-10)**: Vercel đặt `NODE_ENV=production` cho Preview nên env schema bắt buộc đủ `TURSO_DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` và `OWNER_EMAIL` cho Preview; thiếu một biến thì server **không khởi động** (kiểm lúc boot qua `src/instrumentation.ts`) và smoke đỏ. Không có chế độ "bỏ Google ở Preview". Cách làm:
  1. Gán **một domain Preview cố định** cho nhánh (Vercel → Domains → Git Branch), ví dụ `https://preview.<domain>`; đặt `BETTER_AUTH_URL` (scope Preview, theo nhánh đó) bằng domain này.
  2. Thêm `https://preview.<domain>/api/auth/callback/google` vào OAuth client (nên dùng **OAuth client Google riêng** cho Preview) và đặt `GOOGLE_CLIENT_ID/SECRET` của client đó ở scope Preview.
  3. `BETTER_AUTH_SECRET` của Preview **khác** Production (cookie/session của production không dùng được ở Preview, và ngược lại). `OWNER_EMAIL` có thể cùng email.
  4. Preview luôn dùng DB `so-tien-dev` và token riêng, không bao giờ dùng DB hay token production.
  5. **Bật Deployment Protection** cho Preview (Vercel → Settings → Deployment Protection → Vercel Authentication, áp cho Preview). Preview không được mở công khai; truy cập cần đăng nhập Vercel của chủ dự án. Với các URL deployment tự sinh (không có domain cố định) đăng nhập Google sẽ không hoạt động; chỉ dùng chúng để xem build, và smoke chạy trên domain Preview cố định (kèm bypass token của Vercel nếu bật Protection).
     Sai env ở Preview sẽ làm `pnpm smoke` đỏ trước khi promote.
- Sau khi đổi biến, phải redeploy mới có hiệu lực.

## 3. Google OAuth cho production

**[CẦN TÀI KHOẢN]** Google Cloud Console → APIs & Services → Credentials → OAuth client (Web application). Xem thêm mục "Xác thực" trong `README.md`.

- Authorized redirect URI production: `https://<domain-production>/api/auth/callback/google`
- Local: `http://localhost:3000/api/auth/callback/google`
- Nếu dùng domain preview cố định, thêm `https://<domain-preview>/api/auth/callback/google`.
- Authorized JavaScript origins: `https://<domain-production>`.
- OAuth consent screen: để Testing và thêm email chủ sở hữu vào Test users, hoặc Publish. Dù cấu hình thế nào, ứng dụng vẫn chỉ cho đúng `OWNER_EMAIL` đã xác minh vào.

## 4. Migration

Migration nằm ở `drizzle/` và được commit. Áp dụng **thủ công từ máy chủ dự án, trước khi promote** bản mới lên production (Vercel không tự chạy migration).

Thứ tự an toàn cho mỗi lần phát hành:

1. Nhánh đã qua `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
2. **Backup trước** (mục 5): tạo branch/điểm khôi phục hoặc `.dump`.
3. Thử migration trên DB dev: `TURSO_DATABASE_URL=<url so-tien-dev> TURSO_AUTH_TOKEN=<token dev> pnpm db:migrate`.
4. Deploy bản mới ở dạng **không promote** (Vercel: tắt auto-assign production domain hoặc dùng Preview deployment trỏ DB dev, domain Preview cố định theo mục 2). Chạy `pnpm smoke` vào URL đó; sai env sẽ làm smoke đỏ ở bước này.
5. Chạy migration production: `TURSO_DATABASE_URL=<url so-tien-prod> TURSO_AUTH_TOKEN=<token prod> pnpm db:migrate` (đặt biến ngay trong lệnh hoặc `export` tạm, không ghi vào file).
6. Promote deployment lên Production (Vercel → Deployments → Promote to Production).
7. Chạy smoke test (mục 6).

Nguyên tắc: migration phải **tương thích ngược một bản** (bản code cũ vẫn chạy được trên schema mới) để rollback code không cần rollback schema. Thêm cột/bảng thì an toàn; xoá/đổi tên cột phải làm qua hai bản phát hành (thêm mới + chuyển dữ liệu, rồi mới xoá).

### Migration lỗi

- Không promote. Production vẫn chạy bản cũ trên schema cũ hoặc đã migrate một phần.
- Đọc lỗi (`pnpm db:migrate` in tên bảng, không in giá trị). Kiểm tra trạng thái: `turso db shell so-tien-prod "SELECT * FROM __drizzle_migrations"` và `.schema`.
- Lỗi **trước** khi có thay đổi nào áp dụng: sửa file migration (nhánh mới), thử lại trên dev rồi chạy lại.
- Lỗi **giữa chừng** (một số câu lệnh đã chạy): không chạy lại mù quáng. Khôi phục từ điểm backup bước 2 (mục 5) vào DB mới, kiểm tra, rồi chuyển `TURSO_DATABASE_URL` sang DB đã khôi phục, hoặc viết migration sửa tay đã thử trên bản khôi phục dev.
- Ghi lại sự cố và nguyên nhân vào `docs/` hoặc issue.

## 5. Backup và khôi phục

**[CẦN TÀI KHOẢN]** Mọi lệnh `turso` cần đăng nhập tài khoản chủ dự án.

### Mức 1: Point-in-time recovery (PITR) của Turso

Turso giữ lịch sử để khôi phục DB về một thời điểm (thời gian lưu phụ thuộc gói, kiểm tra trong bảng giá/tài liệu Turso hiện hành). Khôi phục bằng cách tạo DB mới từ một thời điểm, không ghi đè DB cũ:

```bash
turso db create so-tien-restore-$(date +%Y%m%d) --from-db so-tien-prod --timestamp 2026-12-13T03:00:00Z
```

Trước mỗi lần migration production: tạo bản sao ngay lúc đó để có điểm quay lại đã đặt tên (`--from-db so-tien-prod` không kèm `--timestamp` lấy trạng thái hiện tại), xoá sau khi phát hành ổn định.

### Mức 2: `.dump` định kỳ ra file

Lịch gợi ý: hàng tuần và trước mỗi migration production. Lưu file ở nơi **mã hoá**, ngoài repo (file dump chứa dữ liệu tài chính thật; `.gitignore` đã chặn `.data/` và `*.db`, và `pnpm check:secrets` sẽ báo nếu bị commit).

```bash
umask 077
turso db shell so-tien-prod .dump > so-tien-prod-$(date +%Y%m%d-%H%M).sql
sha256sum so-tien-prod-*.sql > SHA256SUMS      # lưu cùng nơi để kiểm tra toàn vẹn
```

### Khôi phục thử (làm ít nhất mỗi quý, và trước lần dùng đầu tiên)

Luôn thử vào DB tạm, không bao giờ vào production:

```bash
turso db create so-tien-restore-test --location nrt
turso db shell so-tien-restore-test < so-tien-prod-YYYYMMDD-HHMM.sql
turso db shell so-tien-restore-test "SELECT count(*) FROM transactions"     # so với số liệu gốc
turso db shell so-tien-restore-test "PRAGMA integrity_check"
turso db destroy so-tien-restore-test
```

Khôi phục thật: tạo DB mới từ dump (hoặc PITR), kiểm tra như trên, rồi đổi `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` production sang DB mới và redeploy. Giữ DB cũ đến khi chắc chắn rồi mới xoá.

## 6. Smoke test sau deploy

Chạy từ máy bất kỳ, không cần cookie, chỉ đọc:

```bash
pnpm smoke -- --url https://<domain-production>
```

Kiểm tra: `/` chuyển về `/login`; `/login` 200; `/api/*` (trừ auth) 401 kèm `Cache-Control: ...no-store`; header bảo mật (CSP có nonce, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, HSTS); `/api/auth/dev-login` 404; `get-session` không cookie không trả session. Thoát mã 1 nếu có kiểm tra hỏng.

Kiểm tra tay (một lần mỗi phát hành, cần trình duyệt):

1. Mở domain production ở cửa sổ ẩn danh → thấy `/login`.
2. Đăng nhập bằng Google của `OWNER_EMAIL` → vào dashboard, có dữ liệu.
3. Đăng nhập bằng một tài khoản Google khác → thấy "Tài khoản này không có quyền truy cập Sổ Tiền." và không có dữ liệu.
4. Thêm rồi xoá một giao dịch thử (ngày hôm nay), số dư cập nhật đúng.

Trước khi phát hành, ở máy dev: `pnpm build && pnpm check:secrets` (quét repo, lịch sử git, `.next/static`).

## 7. Checklist rollback

1. **Code**: Vercel → Deployments → chọn deployment ổn định gần nhất → _Promote to Production_ (hoặc _Instant Rollback_). Chạy lại smoke test.
2. **Schema**: nếu migration tương thích ngược (mục 4) thì không cần làm gì. Nếu không: khôi phục DB từ điểm backup bước 2 (mục 5) sang DB mới, đổi biến env, redeploy.
3. **Secret nghi lộ**: xoay `BETTER_AUTH_SECRET` (mọi session hiện có mất hiệu lực, chấp nhận được), `GOOGLE_CLIENT_SECRET`, và token Turso; redeploy.
4. **Dữ liệu sai do lỗi code**: khôi phục PITR vào DB mới, so sánh, sửa dữ liệu có chọn lọc, không ghi đè mù.
5. Ghi lại: thời điểm, nguyên nhân, người thực hiện, bài học.

## 8. Bước cần tài khoản của chủ dự án (tóm tắt)

- Tạo/đăng nhập Turso, tạo hai DB và token (mục 1, 5).
- Tạo project Vercel, nối repo, đặt biến môi trường, gán domain (mục 2).
- Tạo OAuth client trong Google Cloud, đặt redirect URI (mục 3).
- Chạy migration production và promote (mục 4).

## 9. Rủi ro còn lại

- CSP dùng nonce theo request (`src/proxy.ts`, dựng ở `src/lib/csp.ts`): `script-src 'self' 'nonce-…' 'strict-dynamic'`, không có `'unsafe-inline'`/`'unsafe-eval'` ở production. `style-src` vẫn giữ `'unsafe-inline'` vì Recharts, Radix và Sonner đặt thuộc tính `style` inline (nonce không áp dụng cho thuộc tính); rủi ro thấp hơn script vì không chạy mã. CSP chỉ nằm ở proxy, không lặp trong `next.config.ts` (tránh hai CSP chồng nhau). Mọi trang phải render động (đã `force-dynamic`); một trang tĩnh/prerender sẽ không có nonce và script bị chặn.
- Chưa có CI trong repo: khi thêm `.github/workflows/ci.yml`, thêm bước `pnpm check:secrets` sau `pnpm build` (cần `fetch-depth: 0` ở `actions/checkout` để quét đủ lịch sử git).

## 10. Kiểm tra CSP bằng tay

```bash
pnpm build && NODE_ENV=production pnpm start
curl -sI http://localhost:3000/login | grep -i content-security   # nonce đổi sau mỗi lần gọi
```

Mở `/login` trong trình duyệt, DevTools → Console: không được có lỗi "Refused to execute/load … Content Security Policy". Nếu thêm script bên thứ ba, phải được nhúng qua code có nonce (hoặc thêm nguồn vào `src/lib/csp.ts` kèm lý do và test).
