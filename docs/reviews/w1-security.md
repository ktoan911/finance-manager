# Kiểm định độc lập vòng 1: bảo mật, auth, cấu hình deploy, schema dữ liệu

- Người kiểm: worker kiểm định độc lập (Claude Opus 5.5), task `task_fa6fe035c7bc`.
- Ngày: 2026-12-13. Mã nguồn: `develop` tại `783a971` (đã gồm CSP nonce trong `src/proxy.ts` + `src/lib/csp.ts`).
- Phạm vi: auth (`src/server/auth/**`, `src/db/auth-schema.ts`, `src/app/api/auth/**`, `src/app/(auth)/**`, `src/proxy.ts`, `src/lib/auth-client.ts`, `src/lib/csp.ts`, `tests/auth/**`), cấu hình (`src/server/env*.ts`, `next.config.ts`, `.env.example`, `.gitignore`), vận hành (`docs/deploy.md`, `scripts/smoke.ts`, `scripts/check-secrets.sh`, `scripts/migrate.ts`), dữ liệu (`src/db/**`, `drizzle/**`). Không rà UI và logic backend.

## Tóm tắt

Không tìm thấy đường nào để người không phải chủ sở hữu đăng nhập hoặc đọc dữ liệu trên bản build production. Luồng Google OAuth thật của Better Auth đã được chạy trọn (chỉ giả lập token endpoint của Google) với người lạ, email chưa xác minh, email gần giống và tài khoản Google khác mang email chủ sở hữu: tất cả bị chặn, không tạo user và không tạo session. Các lỗi còn lại nằm ở đăng nhập dev (môi trường dev), kiểm env lúc khởi động, ràng buộc kiểu dữ liệu tiền/ngày ở DB và một số lỗ hổng tài liệu/công cụ.

| Mức      | Số lỗi | Mã                         |
| -------- | ------ | -------------------------- |
| critical | 0      |                            |
| high     | 0      |                            |
| medium   | 4      | SEC-1, SEC-2, SEC-3, SEC-4 |
| low      | 9      | SEC-5 … SEC-13             |

## Lệnh đã chạy (kết quả)

| Lệnh                                                                    | Kết quả                                                                                                                    |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                                        | đạt                                                                                                                        |
| `pnpm lint`, `pnpm typecheck`                                           | đạt (kể cả `tests/review/**`)                                                                                              |
| `pnpm test`                                                             | 13 file, 154 đạt, 12 "expected fail" (= 12 test tái hiện lỗi, xem dưới)                                                    |
| `pnpm build` (với `BETTER_AUTH_SECRET`/`GOOGLE_CLIENT_SECRET` canary)   | đạt; `/` và `/login` động, `/_not-found` tĩnh                                                                              |
| `pnpm start` (production) + `pnpm smoke -- --url http://localhost:3101` | 6/6 đạt                                                                                                                    |
| `pnpm start` (production) + `AUTH_DEV_LOGIN=1`                          | server **vẫn khởi động**, lỗi 500 theo từng request (SEC-2)                                                                |
| `next dev` + `AUTH_DEV_LOGIN=1`                                         | dev-login trả session chủ sở hữu cho request từ IP LAN (SEC-1)                                                             |
| `pnpm check:secrets` (sau build, có và không có biến canary)            | "sạch"                                                                                                                     |
| `grep` canary trong `.next/static`                                      | không có giá trị secret; chỉ có **tên** `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL`/`BETTER_AUTH_TELEMETRY*` do thư viện bundle |

### Test tái hiện (`tests/review/**`)

- `tests/review/oauth-owner-gate.test.ts`: luồng OAuth thật `sign-in/social → callback/google` trên DB libSQL đã migrate; 7 ca, **tất cả đạt** (cổng chủ sở hữu đúng).
- `tests/review/dev-login-and-startup.test.ts`: SEC-1, SEC-2.
- `tests/review/schema-constraints.test.ts`: 8 ràng buộc đạt (giữ làm hồi quy) và SEC-3 … SEC-7.

Quy ước: test tái hiện lỗi dùng `it.fails(...)`, thân test viết theo **hành vi mong đợi**. Hiện test fail nên Vitest báo xanh ("expected fail"). Khi kỹ sư sửa xong, test sẽ pass ngoài dự kiến và Vitest báo đỏ: lúc đó đổi `it.fails` thành `it` để giữ làm test hồi quy. Mỗi test `it.fails` đã được chạy thử ở dạng `it` để chắc nó fail đúng lý do (assert sai giá trị, không phải lỗi cú pháp/SQL).

---

## Lỗi

### SEC-1 · medium · Đăng nhập dev cấp session chủ sở hữu cho mọi máy gọi tới (LAN, DNS rebinding), không kiểm Origin

- File: `src/server/auth/dev-login-plugin.ts:22` (endpoint không kiểm Host/Origin/địa chỉ nguồn); `README.md` mục "Đăng nhập dev".
- Hành vi quan sát được: `next dev` lắng nghe trên mọi interface (`LISTEN *:3103`, log in `Network: http://192.168.0.41:3103`). Với `AUTH_DEV_LOGIN=1`:
  - `curl -X POST http://192.168.0.41:3103/api/auth/dev-login` → `200`, `set-cookie: better-auth.session_token=…`, body `{"ok":true,"email":"owner@example.com"}`. Dùng cookie đó `GET http://192.168.0.41:3103/` hiện trang của chủ sở hữu. Ai cùng mạng Wi-Fi đều đọc/ghi được DB dev, và theo `docs/deploy.md` DB dev có thể là Turso `so-tien-dev` (dùng chung với Preview).
  - Request có `Origin: https://evil.example`, `Sec-Fetch-Site: cross-site`, không cookie → `200` và cấp cookie. Origin check toàn cục của Better Auth chỉ chạy khi request **có** cookie; endpoint không gắn `formCsrfMiddleware`. Một trang độc dùng DNS rebinding (tên miền trỏ về 127.0.0.1) có thể POST cùng origin với chính nó, nhận cookie rồi đọc `/` và lấy dữ liệu đi.
  - (Login CSRF kiểu form HTML thuần bị chặn ngẫu nhiên vì form không gửi được JSON: `application/x-www-form-urlencoded`/`text/plain` → 415.)
- Kết quả mong đợi: dev-login chỉ chấp nhận request mà Host khớp `BETTER_AUTH_URL` (mặc định `localhost`), có `Origin` tin cậy hoặc `Sec-Fetch-Site: same-origin`, và tốt nhất là đến từ loopback.
- Tái hiện: `pnpm vitest run tests/review/dev-login-and-startup.test.ts` (3 ca `SEC-1`), hoặc chạy `next dev` với `AUTH_DEV_LOGIN=1` rồi `curl -X POST http://<IP-LAN>:3000/api/auth/dev-login`.
- Đề xuất sửa:
  1. Trong handler: so `new URL(ctx.request.url).host` (và header `host`) với `new URL(env.BETTER_AUTH_URL).host`; khác thì `403`.
  2. Gọi `validateOrigin` bắt buộc: thêm `use: [formCsrfMiddleware]` (export từ `better-auth/api`) hoặc tự yêu cầu `Origin` nằm trong `trustedOrigins` / `Sec-Fetch-Site: same-origin`.
  3. Script dev chạy `next dev -H 127.0.0.1` (hoặc ghi rõ trong README), để dev server không mở ra LAN khi bật dev-login.

### SEC-2 · medium · `AUTH_DEV_LOGIN=1` (hoặc `APP_FIXED_NOW`) ở production không chặn khởi động; app chạy rồi lỗi 500 từng request

- File: `src/server/env.ts:13` (`getServerEnv()` lười), `src/server/auth/auth.ts:80`; không có `src/instrumentation.ts`. Tài liệu `docs/deploy.md:55` và `README.md` ghi "Ứng dụng **từ chối khởi động**".
- Hành vi quan sát được: `pnpm build` rồi `NODE_ENV=production AUTH_DEV_LOGIN=1 next start` → process vẫn sống, `/login` 500, `/api/auth/get-session` 500, `POST /api/auth/dev-login` 500. Trong khi đó `/` trả 307 về `/login` (proxy chạy trước env), nên health check đơn giản vẫn tưởng app ổn. Hệ quả an toàn (fail closed: dev-login không bao giờ chạy ở production) là đúng, nhưng D8 yêu cầu "ném lỗi khi khởi động". Trên Vercel, deploy/promote sẽ thành công rồi production chết. Test hiện có `tests/auth/auth-integration.test.ts` "refuses to start dev login in production" chỉ kiểm `getAuth()` ném lỗi, không kiểm việc khởi động.
- Kết quả mong đợi: cấu hình env sai làm server không khởi động được (hoặc build lỗi), đúng như tài liệu.
- Tái hiện: `pnpm build && NODE_ENV=production AUTH_DEV_LOGIN=1 OWNER_EMAIL=… (đủ biến) pnpm start` rồi `curl -i localhost:3000/login`. Test: `tests/review/dev-login-and-startup.test.ts` ca `SEC-2`.
- Đề xuất sửa: thêm `src/instrumentation.ts`:
  ```ts
  export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") {
      const { getServerEnv } = await import("@/server/env");
      getServerEnv(); // ném lỗi → next start thoát; Vercel: cold start lỗi ngay
    }
  }
  ```
  Thêm vào `scripts/smoke.ts` một kiểm tra `/login` phải 200 (đã có) và ghi trong `docs/deploy.md` rằng sai env sẽ làm smoke đỏ trước khi promote. Nếu đổi cách sửa (ví dụ kiểm trong `next.config.ts` lúc build) thì sửa lại test SEC-2 cho khớp.

### SEC-3 · medium · Cột tiền nhận số thực và chuỗi; `CHECK` hiện tại không bảo đảm "số nguyên yên" (D3)

- File: `src/db/schema.ts:51-52` (`yenRangeCheck`), các cột tiền `:135`, `:222`, `:281`, `:302`, `:372`, `:411`, `:479-489`; `drizzle/0000_init.sql`.
- Hành vi quan sát được: SQLite cho cột `integer` có affinity, không bắt buộc kiểu. Các câu sau đều **được ghi**:
  - `transactions.amount = 1.5` (type `expense`).
  - `transactions.amount = '100abc'`: trong SQLite mọi TEXT lớn hơn mọi số nên `'100abc' > 0` đúng, và `abs('100abc') = 100.0 ≤ 1e12`, nên qua cả hai CHECK.
  - `transaction_splits.amount = 99.5`.
    Một giá trị lọt qua (bug ở tầng ghi, import CSV, sửa tay qua `turso db shell`) sẽ làm `SUM()` ra số thực, so sánh "tổng dòng tách = amount" sai, hoặc làm số dư sai lặng lẽ.
- Kết quả mong đợi: DB từ chối mọi giá trị tiền không phải INTEGER.
- Tái hiện: `pnpm vitest run tests/review/schema-constraints.test.ts` (3 ca `SEC-3`).
- Đề xuất sửa: thêm `typeof(col) = 'integer'` vào `yenRangeCheck` và mọi CHECK tiền (gồm `opening_balance`, `reserve_amount`, `target_amount`, các cột `period_snapshots`), rồi sinh migration mới. Ví dụ: ``sql`typeof(${column}) = 'integer' AND abs(${column}) <= …` ``. Cũng nên thêm cho các cột "đếm" như `pay_day`, `forecast_extra_days`.

### SEC-4 · medium · Thiếu cột `categories.default_limit` theo D6a

- File: `src/db/schema.ts:175-204`, `drizzle/0000_init.sql` (bảng `categories`).
- Hành vi quan sát được: `PRAGMA table_info(categories)` không có `default_limit`. D6a (2026-12-13) yêu cầu `INTEGER NULL (≥ 0)` để sinh `budget_allocations` khi tạo kỳ, và để có "B Ăn ngoài base 30.000 → còn 26.000" trong ca bắt buộc D6.
- Kết quả mong đợi: cột `default_limit INTEGER NULL CHECK (default_limit IS NULL OR (typeof(default_limit)='integer' AND default_limit BETWEEN 0 AND 1e12))`.
- Tái hiện: `tests/review/schema-constraints.test.ts` ca `SEC-4`.
- Đề xuất sửa: thêm cột vào schema rồi sinh migration (nếu nhánh backend đang thêm thì chỉ cần kiểm lại có CHECK). Ghi chú: lỗi này là lệch giữa schema và quyết định, không phải lỗ hổng bảo mật, nhưng làm ca bắt buộc D6 không đạt được.

### SEC-5 · low · Kiểm ngày chỉ bằng GLOB, nhận ngày không tồn tại

- File: `src/db/schema.ts:48-49` (`isoDateCheck`).
- Hành vi quan sát được: `transactions.date = '2026-19-39'` và `'2026-02-30'` được ghi. Các khoảng nửa mở `[start, endExclusive)` so chuỗi nên những ngày này rơi vào kỳ "gần đúng" hoặc không kỳ nào, gây chênh tổng chi tiêu/dự báo.
- Kết quả mong đợi: DB từ chối ngày không có thật.
- Tái hiện: `tests/review/schema-constraints.test.ts` ca `SEC-5`.
- Đề xuất sửa: `` sql`${column} IS date(${column})` `` (`date('2026-02-30')` trả `'2026-03-02'` nên bị loại; `date('2026-19-39')` trả NULL). Giữ GLOB cũng được, nhưng phải thêm điều kiện này.

### SEC-6 · low · Sổ cái `budget_movements` "chỉ thêm" mới chỉ là quy ước ứng dụng

- File: `src/db/schema.ts:395-468`.
- Hành vi quan sát được: `UPDATE budget_movements SET amount = 999999` chạy được. D6 nói movement "chỉ thêm, không sửa" và mọi chỉnh sửa phải qua `reversal`; snapshot đã chốt (`period_snapshots`) cũng sửa được.
- Kết quả mong đợi: DB từ chối UPDATE/DELETE trên `budget_movements` (và `period_snapshots`).
- Tái hiện: `tests/review/schema-constraints.test.ts` ca `SEC-6`.
- Đề xuất sửa: thêm vào migration (SQL tay sau phần drizzle sinh):
  ```sql
  CREATE TRIGGER budget_movements_no_update BEFORE UPDATE ON budget_movements
  BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;
  CREATE TRIGGER budget_movements_no_delete BEFORE DELETE ON budget_movements
  BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;
  ```
  Tương tự cho `period_snapshots`.

### SEC-7 · low · Bất biến D5/D6 chỉ nằm ở tầng ghi, DB không chặn

- File: `src/db/schema.ts:216-290` (`transactions`, `transaction_splits`), `:362-380`, `:395-468`.
- Hành vi quan sát được (đều ghi được):
  - Dòng tách trên giao dịch `transfer` (sẽ bị tính vào chi tiêu theo công thức D5 nếu truy vấn chỉ lọc theo `type` của split) hoặc `adjustment`.
  - Phí chuyển (`fee_of_transaction_id`) trỏ vào một `expense` thay vì `transfer`.
  - Không chặn: tổng dòng tách ≠ `amount`; dòng tách dùng danh mục `income` cho giao dịch `expense`; `budget_allocations` cho danh mục thu; `advance` mà kỳ nguồn sớm hơn kỳ hưởng; `reversal` khác số tiền bản gốc; `transactions.idempotency_key` để NULL được (D5 yêu cầu thao tác gửi lại được phải có key).
- Kết quả mong đợi: D5 cho phép kiểm "ở Zod và ở tầng ghi, trong cùng transaction DB", nên đây không trái quyết định. Tuy vậy, vòng 2 phải có test tích hợp cho từng bất biến ở tầng ghi. Hai bất biến rẻ nhất nên được đưa xuống DB bằng trigger: không có split cho transfer/adjustment, và phí chỉ trỏ tới transfer.
- Tái hiện: `tests/review/schema-constraints.test.ts` hai ca `SEC-7`.
- Đề xuất sửa: trigger `BEFORE INSERT ON transaction_splits WHEN (SELECT type FROM transactions WHERE id = NEW.transaction_id) NOT IN ('income','expense','refund') BEGIN SELECT RAISE(ABORT,…); END;` và trigger tương tự cho `fee_of_transaction_id`. Ghi danh sách bất biến còn lại vào brief rà soát vòng 2.

### SEC-8 · low · Matcher của proxy bỏ qua mọi đường dẫn có dấu chấm nên response không có CSP

- File: `src/proxy.ts:46`, matcher `"/((?!_next/static|_next/image|favicon\\.ico|.*\\..*).*)"`.
- Hành vi quan sát được: `curl -I http://localhost:3101/foo.bar` → 404 **không có** `Content-Security-Policy`. Mọi route sau này có dấu chấm trong path (ví dụ `/api/export.csv`, `/reports/2026.12`, id có dấu chấm) sẽ mất CSP, và mất luôn chuyển hướng UX. Route vẫn tự gọi `requireOwner*` nên chưa lộ dữ liệu; CSP là lớp chặn XSS.
- Kết quả mong đợi: mọi response HTML/route của app đều có CSP.
- Tái hiện: build + start production, `curl -sI http://localhost:3000/foo.bar | grep -i content-security` (rỗng).
- Đề xuất sửa: chỉ loại đuôi asset cụ thể, ví dụ `"/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml|woff2?)$).*)"`. Thêm test trong `tests/auth/csp.test.ts` cho regex matcher (`/api/export.csv` phải khớp).

### SEC-9 · low · Trang 404 tĩnh không có nonce nên script bị CSP chặn

- File: `/_not-found` (prerender tĩnh, thấy trong output `pnpm build`), `src/proxy.ts:38-41`.
- Hành vi quan sát được: `GET /nope` (có cookie) → 404, header CSP có `nonce-…`, nhưng thẻ `<script src="/_next/static/chunks/…">` trong HTML **không** có `nonce`. Trình duyệt sẽ chặn toàn bộ script của trang 404 (không hydrate, link client-side hỏng). `docs/deploy.md` mục 9 đã nêu rủi ro "trang tĩnh không có nonce", nhưng chưa có gì bắt được.
- Kết quả mong đợi: không có trang HTML tĩnh nào được phục vụ kèm CSP nonce, hoặc trang đó không cần JS.
- Tái hiện: build + start, `curl -s -H 'Cookie: better-auth.session_token=x' localhost:3000/nope | grep -o '<script[^>]*>' | head`.
- Đề xuất sửa: thêm `src/app/not-found.tsx` gọi `await connection()` (hoặc `headers()`) để render động. Thêm bước kiểm build: output `pnpm build` không được có route `○` nào ngoài danh sách cho phép.

### SEC-10 · low · `docs/deploy.md`: hướng dẫn Preview mâu thuẫn với env schema, thiếu bảo vệ Preview

- File: `docs/deploy.md:55-56`, `:78`; `src/server/env-schema.ts` (superRefine bắt buộc `GOOGLE_CLIENT_ID/SECRET`, `BETTER_AUTH_URL` khi `NODE_ENV=production`).
- Hành vi quan sát được: tài liệu gợi ý "Cách đơn giản: bỏ Google ở Preview". Nhưng tài liệu cũng nói Vercel đặt `NODE_ENV=production` cho Preview, nên thiếu `GOOGLE_*` thì `parseServerEnv` ném lỗi và mọi request tới `/login`, `/api/auth/*` của Preview trả 500. Bước 4 ("chạy `pnpm smoke` vào Preview") vì vậy luôn đỏ. Chủ dự án sẽ phải tự đoán cách sửa (dễ đặt tạm `BETTER_AUTH_URL`/Google client của production lên Preview). Tài liệu cũng không nhắc bật **Vercel Deployment Protection** cho Preview, và không nói Preview dùng `BETTER_AUTH_SECRET` khác nên cookie production không dùng được ở Preview (đúng, nhưng nên ghi rõ).
- Kết quả mong đợi: hướng dẫn Preview chạy được đúng như viết.
- Đề xuất sửa: chọn một trong hai. (a) Preview bắt buộc có Google client riêng (hoặc cùng client) và domain preview cố định, ghi đủ biến. (b) Cho phép thiếu Google ở Preview: thêm biến rõ ràng như `AUTH_GOOGLE_DISABLED=1`, chỉ hợp lệ khi `VERCEL_ENV=preview`, và trang `/login` báo "Preview không đăng nhập được". Thêm dòng: bật Deployment Protection (Vercel Authentication) cho Preview.

### SEC-11 · low · Smoke test và test auth hiện có chỉ chạm proxy hoặc lỗi phụ, không chạm cổng thật

- File: `scripts/smoke.ts:49` (`/api/smoke-probe`, `/api/export` không cookie), `tests/auth/auth-integration.test.ts:45`.
- Hành vi quan sát được:
  - Smoke chỉ gửi request **không cookie**, mà proxy trả 401/redirect cho mọi request không cookie. Vì vậy smoke xanh kể cả khi một route handler quên `requireOwnerForRoute()`. Với cookie giả, proxy cho đi qua, và chỉ khi đó cổng thật mới được thử.
  - Test "fails closed when a user is created outside an endpoint context" đạt nhờ lỗi `validation_context_missing` của Better Auth, không nhờ cổng chủ sở hữu. Nếu `gates.validateUserInfo` bị xoá, test này vẫn xanh.
- Kết quả mong đợi: smoke và test thử đúng ranh giới bảo mật.
- Đề xuất sửa: thêm vào smoke: `GET /` với `Cookie: better-auth.session_token=forged` (và `__Secure-…` khi https) phải 307 về `/login`; `GET /api/<route thật>` với cookie giả phải 401 **có body từ `requireOwnerForRoute`** (khi đã có route API thật). Dùng `tests/review/oauth-owner-gate.test.ts` (luồng OAuth thật) làm test chính cho cổng chủ sở hữu, hoặc chuyển nó vào `tests/auth/`.

### SEC-12 · low · `check-secrets.sh` bỏ sót khi dòng hoặc đường dẫn chứa từ "placeholder"

- File: `scripts/check-secrets.sh:21`, `:33`, `:38`.
- Hành vi quan sát được: bộ lọc `PLACEHOLDER` (`example|your-|changeme|<|canary|process\.env|…`) chạy trên **cả dòng kèm tên file**. Các mẫu sau với secret thật bị bỏ sót:
  - `BETTER_AUTH_SECRET=<32 ký tự ngẫu nhiên> # changeme`
  - `docs/example-setup.md:3:BETTER_AUTH_SECRET=<32 ký tự ngẫu nhiên>` (mọi file có "example" trong đường dẫn)
  - `BETTER_AUTH_SECRET: <giá trị>` (YAML không ngoặc) và `secret: "<giá trị>"` không có tên biến.
    Mẫu JWT/GOCSPX/`KEY=value` thông thường vẫn bắt được. Đã thử 12 mẫu với regex lấy từ script.
- Kết quả mong đợi: bộ lọc placeholder chỉ áp vào **giá trị**, không áp vào cả dòng hay đường dẫn.
- Đề xuất sửa: tách giá trị bằng `sed -E` rồi mới so với danh sách placeholder; thêm `[:=][[:space:]]*` không ngoặc cho dạng YAML. Khi có CI, chạy thêm `gitleaks detect` (hoặc `trufflehog git file://. --only-verified`) để có bộ luật đầy đủ.

### SEC-13 · low · Token OAuth của Google lưu dạng rõ trong bảng `account`

- File: `src/server/auth/auth.ts:33-43` (không đặt `account.encryptOAuthTokens`), `src/db/auth-schema.ts:53-55`.
- Hành vi quan sát được: Better Auth 1.7.29 hỗ trợ `account: { encryptOAuthTokens: true }` (thấy ở `better-auth/dist/oauth2/utils.mjs`). Hiện không bật, nên `access_token`/`refresh_token`/`id_token` nằm rõ trong DB, file `.dump` và backup. Scope chỉ là `openid email profile`, nên tác hại nhỏ, nhưng dump DB (docs/deploy.md mục 5) sẽ mang theo token đăng nhập Google.
- Đề xuất sửa: bật `account: { encryptOAuthTokens: true }`. Hoặc, vì app không gọi API Google sau khi đăng nhập, dùng `databaseHooks.account.create.before` để bỏ `accessToken`/`refreshToken`.

---

## Đã kiểm và đạt

Auth và phiên (D8):

- Luồng Google OAuth thật (`tests/review/oauth-owner-gate.test.ts`, 7 ca):
  - Người lạ có email đã xác minh → `/login?error=…`, 0 user, 0 session.
  - Email chủ sở hữu, `email_verified=false` hoặc `"false"` (chuỗi) → chặn.
  - Email gần giống: `owner@example.com.evil.test`, `xowner@example.com`, `owner@example.co` → chặn.
  - Chủ sở hữu viết khác hoa thường (`Owner@Example.COM`) → vào được, email lưu chữ thường.
  - Tài khoản Google khác mang email chủ sở hữu nhưng chưa xác minh → không được liên kết vào user chủ.
  - Cookie giả chữ ký → `getSession` null; session hết hạn → null; xoá user → session bị cascade, null. Đối chứng: cookie tự ký hợp lệ thì được chấp nhận.
- Endpoint mặc định của Better Auth trên bản production (`curl`): `sign-up/email` 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED`; `sign-in/email` 400; `request-password-reset` 400; `sign-in/social` provider `github` 404; `sign-in/anonymous` 404; `sign-in/social` với `idToken` giả (alg none) 401 `INVALID_TOKEN`; `callbackURL=https://evil.example/x` 403 `INVALID_CALLBACK_URL`; `list-accounts` không cookie 401.
- `requireOwner` trên production với session hợp lệ của **user lạ** (chèn thẳng vào DB, cookie ký đúng) → `307 /login?error=forbidden`; session chủ sở hữu → 200. Cookie tên không `__Secure-` trên production bị bỏ qua (`useSecureCookies`).
- Endpoint Better Auth (`get-session`, `list-accounts`, …) chấp nhận session của bất kỳ user nào. Đây chỉ là ghi chú phòng thủ nhiều lớp: không đường nào tạo được user/session lạ (hook tạo user + hook tạo session đã thử ở trên), và các endpoint đó không chạm dữ liệu tài chính.
- Session không cache trong cookie (`cookieCache` tắt): thu hồi/xoá có hiệu lực ngay. Cookie `HttpOnly; SameSite=Lax`, `Secure` + tiền tố `__Secure-` ở production.
- Dev-login khi không bật (`AUTH_DEV_LOGIN` không đặt hoặc `0`): `POST /api/auth/dev-login` → 404 (production và test). Khi production + `AUTH_DEV_LOGIN=1`: 500, không cấp session (fail closed; xem SEC-2 về thời điểm).
- Proxy không phải ranh giới duy nhất: cookie giả đi qua proxy nhưng `/` vẫn chuyển về `/login` nhờ `requireOwner()`; `tests/auth/static-guards.test.ts` quét page/route/action/query thiếu cổng.
- `src/lib/auth-client.ts` không chứa secret, chỉ `createAuthClient()`.

Header và cache:

- `/login` (production): CSP `script-src 'self' 'nonce-…' 'strict-dynamic'` (không `unsafe-inline`/`unsafe-eval`), nonce đổi theo request (`btoa(randomUUID)`, 122 bit ngẫu nhiên), mọi `<script>` inline/ngoài của Next có `nonce`. `frame-ancestors 'none'` + `X-Frame-Options: DENY`, `base-uri 'self'`, `form-action 'self'`, `object-src 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP same-origin`, HSTS `max-age=63072000; includeSubDomains` (chỉ build production), không có `X-Powered-By`.
- Proxy ghi đè `x-nonce`/CSP của request nên client không tiêm được nonce.
- Trang động (`/`, `/login`): `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`. 401 của proxy: `private, no-store`. `get-session`: `no-store`.
- `style-src 'unsafe-inline'` được giữ, đã có lý do và ghi nhận ở `docs/deploy.md` mục 9; chấp nhận được.

Secret và cấu hình (D9):

- Không có biến `NEXT_PUBLIC_` nào trong `src/`, `scripts/`, `next.config.ts`.
- Build với `BETTER_AUTH_SECRET`/`GOOGLE_CLIENT_SECRET` canary: `.next/static` không chứa giá trị nào, không chứa `TURSO_*`/`GOOGLE_CLIENT_SECRET`.
- `pnpm check:secrets` sạch trên cây làm việc, lịch sử git (mọi nhánh) và bundle.
- `.gitignore` chặn `.env*` (trừ `.env.example`), `.data/`, `.vercel`. `.env.example` chỉ có placeholder.
- Lỗi env không in giá trị secret (có test); `scripts/migrate.ts` che phần credential của URL khi in.
- `OWNER_EMAIL` bắt buộc, được chuẩn hoá trim + chữ thường; so khớp tuyệt đối, không so tiền tố/hậu tố.
- Gói `cn@0.5.2` (thay `clsx`+`tailwind-merge`) có repository `shadcn-ui/cn`, không phải gói giả tên.

Dữ liệu (D3/D5/D6), xem `tests/review/schema-constraints.test.ts` khối "ràng buộc đã đúng":

- `amount ≤ 0` bị chặn với income/expense/transfer/refund; adjustment `≠ 0` và cho phép âm; `|amount| ≤ 1e12`.
- Transfer: đích bắt buộc, khác nguồn; non-transfer không có đích.
- `idempotency_key` UNIQUE ở DB (transactions, planned_items, budget_movements; NOT NULL ở budget_movements).
- Rollover một lần cho (kỳ, danh mục) và (kỳ, Chưa phân bổ) bằng hai unique index một phần; `reverses_movement_id` UNIQUE; `budget_allocations` UNIQUE(period, category) và `amount ≥ 0`; `budget_periods.start` UNIQUE; `planned_items.matched_transaction_id` UNIQUE.
- FK được kiểm. `createDb` bật `PRAGMA foreign_keys = ON`, và libsql mặc định đã là 1, nên kết nối mới mở sau `db.transaction()` vẫn kiểm FK (đã thử: lúc đầu nghi ngờ điểm này, kết quả không có lỗi).
- Ngày nghiệp vụ là TEXT, timestamp là INTEGER ms; CHECK hình dạng movement (adjustment một phía, transfer cùng kỳ khác danh mục, advance khác kỳ, rollover có đích); snapshot có CHECK công thức `adjustedLimit`/`remaining`.

Vận hành:

- `scripts/migrate.ts` mặc định trỏ DB local khi không đặt `TURSO_DATABASE_URL`; production bắt buộc URL.
- `docs/deploy.md`: DB và token tách cho production/dev, token theo DB có hạn, backup trước migration, khôi phục thử vào DB tạm, rollback code/schema/secret. Thiếu sót ghi ở SEC-10.
- Rate limit của Better Auth bật mặc định ở production (bộ nhớ trong process, nên trên serverless chỉ có tác dụng một phần). Chấp nhận được vì không có đăng nhập bằng mật khẩu.
