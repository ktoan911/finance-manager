# Sổ Tiền

Quản lý tài chính cá nhân (JPY, Asia/Tokyo) cho một chủ tài khoản. Xem `docs/decisions.md` cho các quyết định kiến trúc.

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

Chỉ khi `NODE_ENV !== 'production'` **và** `AUTH_DEV_LOGIN=1` (đặt trong `.env.local`). Nút "Đăng nhập dev" hiện ở `/login`, và có endpoint cho e2e/script:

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
