# Sổ Tiền

Quản lý tài chính cá nhân (JPY, Asia/Tokyo) cho một chủ tài khoản. Xem `docs/spec/so-tien-spec.md` (đặc tả),
`docs/decisions.md` (quyết định kiến trúc D1–D12) và `docs/contracts.md` (hợp đồng dữ liệu giữa các phần).

## Yêu cầu

- Node.js **24** (`.nvmrc`; `engines` chặn bản khác)
- pnpm **12** (khai báo ở `packageManager`; `corepack enable` sẽ chọn đúng bản)
- Không cần dịch vụ ngoài khi chạy local: DB là file SQLite/libSQL ở `.data/dev.db`

Stack: Next.js 16 (App Router, Node.js runtime) · TypeScript strict · Tailwind CSS v4 + shadcn/ui ·
Drizzle ORM + `@libsql/client` (Turso ở production) · Zod · Recharts · Vitest. Mọi dependency được pin
chính xác; `pnpm-workspace.yaml` chặn bản phát hành mới dưới 7 ngày (`minimumReleaseAge`).

## Cài đặt local

```bash
pnpm install
cp .env.example .env.local      # sửa OWNER_EMAIL, BETTER_AUTH_SECRET; bật AUTH_DEV_LOGIN=1 để đăng nhập dev
pnpm db:migrate                 # tạo .data/dev.db và chạy migration trong drizzle/
pnpm db:seed                    # nạp dữ liệu HƯ CẤU (buildFixture theo hôm nay); --reset để nạp lại
pnpm dev                        # http://localhost:3000
```

## Lệnh

| Lệnh                           | Việc                                                                        |
| ------------------------------ | --------------------------------------------------------------------------- |
| `pnpm dev` / `build` / `start` | Next.js                                                                     |
| `pnpm lint`                    | ESLint (cấu hình Next + ranh giới import D2)                                |
| `pnpm typecheck`               | `tsc --noEmit` (strict + `noUncheckedIndexedAccess`)                        |
| `pnpm test` / `test:watch`     | Vitest: unit (`src/**/*.test.ts`) + integration (`tests/**`, DB libSQL tạm) |
| `pnpm test:e2e`                | Playwright (worker frontend cài sau)                                        |
| `pnpm db:generate`             | `drizzle-kit generate` từ `src/db/*schema.ts` vào `drizzle/`                |
| `pnpm db:migrate`              | Chạy migration lên `TURSO_DATABASE_URL` (mặc định `file:./.data/dev.db`)    |
| `pnpm db:seed`                 | Nạp fixture hư cấu (chỉ DB file local; từ chối ở production)                |
| `pnpm format` / `format:check` | Prettier                                                                    |

CI (`.github/workflows/ci.yml`): install `--frozen-lockfile` → lint → typecheck → test → migrate (DB tạm) → build, với env giả.

## Cấu trúc

```
src/
  app/           route & page (frontend); app/(auth), app/api/auth thuộc auth
  components/ui/ shadcn/ui
  contracts/     HỢP ĐỒNG CHUNG: Result, enum, Zod input, view-model, TimeFilter
  domain/        logic thuần: money.ts, dates/ (backend thêm budget/, cashflow/)
  db/            schema.ts, auth-schema.ts, create-client.ts, client.ts (server-only)
  server/        env.ts, clock.ts, auth/, queries/, actions/, (repo/ của backend)
  fixtures/      buildFixture(today) + view-model stub + insertFixture
drizzle/         migration đã sinh (commit vào Git)
scripts/         migrate.ts, seed.ts
tests/           integration (Vitest), auth, support/test-db.ts
```

## Xác thực (D8)

Ứng dụng có URL công khai nhưng chỉ **một chủ sở hữu** xem được dữ liệu.

- **Better Auth 1.7.29** + Google OAuth + Drizzle adapter (bảng `user`, `session`, `account`, `verification` trong `src/db/auth-schema.ts`, cùng DB và migration).
- Chỉ cho vào khi Google trả `email_verified === true` và email trùng `OWNER_EMAIL` (không phân biệt hoa thường, sau trim, khớp chính xác). Chặn ở `validateUserInfo`, hook tạo user, hook tạo session, rồi kiểm lại ở `requireOwner()`.
- Session: cookie `httpOnly`, `sameSite=lax`, `secure` ở production, sống 7 ngày, không cache trong cookie.
- `src/proxy.ts` chỉ chuyển hướng UX (chưa có cookie → `/login`, hoặc 401 JSON với `/api/*`). **Không phải ranh giới bảo mật**: mọi điểm vào tự gọi cổng chủ sở hữu.

### Quy tắc cho code mới

| Nơi                                          | Gọi                                                                     | Khi bị từ chối                                                           |
| -------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| page / layout, query, action (kiểu redirect) | `await requireOwner()`                                                  | redirect `/login`                                                        |
| server action trả `Result`                   | `const a = await requireOwnerForAction(); if (!a.ok) return a;`         | `{ ok: false, error: { code: "UNAUTHORIZED" \| "FORBIDDEN", message } }` |
| route handler `src/app/api/**`               | `const a = await requireOwnerForRoute(); if (!a.ok) return a.response;` | 401 / 403 JSON, `Cache-Control: private, no-store`                       |

Lời gọi phải là `await` **đầu tiên** của hàm, trước mọi truy cập dữ liệu. `tests/auth/static-guards.test.ts` quét `src/server/actions/**`, `src/server/queries/**`, `src/app/api/**/route.ts` và mọi page ngoài `(auth)`; test đỏ nếu quên. Hàm cố ý công khai phải có comment `// auth-exempt: <lý do>` ngay trên khai báo. Dùng `privateJson()` / `privateNoStoreHeaders()` (`src/server/auth/http.ts`) cho phản hồi dữ liệu tài chính.

### Tạo OAuth client Google

1. Vào <https://console.cloud.google.com/> → chọn/tạo project → **APIs & Services → OAuth consent screen** (loại External, để chế độ Testing và thêm email chủ sở hữu vào Test users, hoặc Publish).
2. **Credentials → Create credentials → OAuth client ID** → Application type **Web application**.
3. **Authorized redirect URIs** (thêm cả hai):
   - Local: `http://localhost:3000/api/auth/callback/google`
   - Production: `https://<tên-miền-của-bạn>/api/auth/callback/google`
4. Copy Client ID / Client secret vào `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.

### Biến môi trường (xem `.env.example`)

| Biến                                       | Ghi chú                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `BETTER_AUTH_SECRET`                       | Chuỗi ngẫu nhiên ≥ 32 ký tự (`openssl rand -base64 32`). Bắt buộc ở production.            |
| `BETTER_AUTH_URL`                          | URL gốc của app (`http://localhost:3000`; production: `https://…`). Bắt buộc ở production. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Từ bước trên. Bắt buộc ở production.                                                       |
| `OWNER_EMAIL`                              | Email Google duy nhất được vào. Bắt buộc.                                                  |
| `AUTH_DEV_LOGIN`                           | `1` để bật đăng nhập dev. Ứng dụng **từ chối khởi động** nếu `=1` ở production.            |

Không biến nào có tiền tố `NEXT_PUBLIC_`; secret chỉ nằm phía server.

### Đăng nhập dev (không cần Google)

Chỉ khi `NODE_ENV !== 'production'` **và** `AUTH_DEV_LOGIN=1` (đặt trong `.env.local`). `pnpm dev` chạy `next dev -H 127.0.0.1` (chỉ loopback, không mở ra LAN); đừng bỏ `-H` khi bật dev-login. Endpoint còn tự kiểm: Host phải là localhost/127.0.0.1/[::1] (hoặc host của `BETTER_AUTH_URL`), `Origin` (nếu có) phải cùng host và `Sec-Fetch-Site` phải là same-origin; request từ IP LAN, DNS rebinding hoặc trang khác origin nhận 403. Chạy e2e qua `localhost:3000` / `127.0.0.1`. Nút "Đăng nhập dev" hiện ở `/login`, và có endpoint cho e2e/script:

```bash
# Lấy cookie session của OWNER_EMAIL
curl -i -X POST http://localhost:3000/api/auth/dev-login -c cookies.txt
curl -b cookies.txt http://localhost:3000/        # vào được
```

Playwright (lưu `storageState` rồi dùng lại):

```ts
const res = await request.post("/api/auth/dev-login"); // APIRequestContext
expect(res.ok()).toBeTruthy();
await request.storageState({ path: "tests/e2e/.auth/owner.json" });
```

Khi tắt (mặc định), endpoint không tồn tại (404).

### Kiểm tra rò rỉ bundle

```bash
pnpm build
grep -rE "TURSO_|BETTER_AUTH_SECRET|GOOGLE_CLIENT_SECRET" .next/static   # phải không có kết quả
# và grep giá trị thật của các secret đang dùng trong .env.local
```

Kết quả lần kiểm gần nhất (build với secret "canary"): không có giá trị secret nào trong `.next/static`; chỉ có chuỗi **tên** biến `BETTER_AUTH_SECRET` do mã env của thư viện Better Auth được client bundle kèm (tên, không phải giá trị; không có `TURSO_*`, `GOOGLE_CLIENT_SECRET`).
