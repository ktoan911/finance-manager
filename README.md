# Sổ Tiền

Sổ Tiền là ứng dụng quản lý tài chính cá nhân tiếng Việt dành cho một chủ sở hữu. Bạn có thể ghi thu chi, theo dõi ngân sách theo kỳ và xem còn tiêu được bao nhiêu đến ngày lương. Ngày nghiệp vụ dùng múi giờ Asia/Tokyo.

| Phần | Tính năng |
| --- | --- |
| Đợt 1 | Tổng quan, tài khoản và PASMO, giao dịch, ngân sách theo kỳ lương hoặc tháng, ứng và chốt kỳ, dự báo dòng tiền |
| Đợt 2 | Lịch thu chi định kỳ, kỳ sao kê thẻ, khớp kế hoạch, mô phỏng khoản mua, quỹ mục tiêu, mẫu ngân sách và Kakeibo |
| Đợt 3 | Nhập CSV, đối soát, quy tắc phân loại, cảnh báo, chia tiền và chi hộ, báo cáo, xuất CSV, sao lưu và khôi phục |
| Máy tính lãi tiết kiệm | So sánh cách gửi, tính lãi sau thuế và thanh khoản, tính ngược mức góp hoặc thời hạn, lưu kịch bản và nhắc đáo hạn |
| Đơn vị tiền | Chọn JPY hoặc VND cho toàn bộ sổ. Khi đổi đơn vị, có thể giữ nguyên số tiền hoặc quy đổi theo tỷ giá tự nhập |

Stack gồm Next.js 16 (App Router, Node.js runtime), React, TypeScript, Tailwind CSS 4, shadcn/ui, Recharts, Zod, Better Auth, Drizzle ORM và libSQL (file local hoặc Turso), cùng Vitest và Playwright.

## Chạy local

Cần **Node.js 24** (`.nvmrc`) và **pnpm 12**. Phiên bản pnpm chính xác nằm trong `packageManager` của [package.json](package.json).

1. Cài dependency và sao chép cấu hình.

   ```bash
   pnpm install --frozen-lockfile
   cp .env.example .env.local
   ```

2. Trong `.env.local`, đặt `OWNER_EMAIL` và dùng đầu ra của `openssl rand -base64 32` cho `BETTER_AUTH_SECRET`. Đặt `AUTH_DEV_LOGIN=1` để đăng nhập local. Giữ `BETTER_AUTH_URL=http://localhost:3000`, `TURSO_DATABASE_URL=file:./.data/dev.db` và để trống `TURSO_AUTH_TOKEN`.
3. Chạy migration, nạp dữ liệu hư cấu rồi khởi động.

   ```bash
   pnpm db:migrate
   pnpm db:seed
   pnpm dev
   ```

4. Mở [trang đăng nhập local](http://localhost:3000/login) và chọn **Đăng nhập dev**. Bỏ qua bước seed nếu muốn bắt đầu với sổ trống và tự đi qua luồng Chào mừng. `pnpm db:seed --reset` thay dữ liệu nghiệp vụ trong DB dev bằng dữ liệu mẫu và giữ các bảng xác thực.

## Xác thực

Better Auth dùng Google OAuth và Drizzle. Ứng dụng chỉ cấp quyền khi Google đã xác minh email và email khớp `OWNER_EMAIL` sau khi bỏ khoảng trắng ở hai đầu và bỏ phân biệt hoa thường. Ngoài Google còn đăng nhập được bằng email + mật khẩu: trang `/dang-ky` chỉ nhận `OWNER_EMAIL` và chỉ đăng ký được một lần, hoặc đặt mật khẩu trong Cài đặt sau khi đăng nhập Google. [D8a](docs/decisions.md#d8a-đăng-nhập-bằng-email--mật-khẩu) Session dùng cookie `HttpOnly`, `SameSite=Lax`, có `Secure` ở production và hết hạn sau 7 ngày. Proxy phụ trách điều hướng. Mỗi page, query, action và API kiểm quyền chủ sở hữu bằng `requireOwner()`, `requireOwnerForAction()` hoặc `requireOwnerForRoute()` trước khi đọc hoặc ghi dữ liệu. API trả dữ liệu tài chính dùng `Cache-Control: private, no-store`.

### Google OAuth

1. Trong Google Cloud Console, tạo project và cấu hình màn hình chấp thuận OAuth. Nếu để chế độ Testing, thêm email chủ sở hữu vào **Test users**.
2. Tạo OAuth client loại **Web application**. Thêm redirect URI cho môi trường sử dụng.
   - Local dùng `http://localhost:3000/api/auth/callback/google`.
   - Production dùng `https://<domain-production>/api/auth/callback/google`.
   - Preview dùng `https://<domain-preview-co-dinh>/api/auth/callback/google`.
3. Đặt `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_EMAIL`, `BETTER_AUTH_SECRET` (tối thiểu 32 ký tự) và `BETTER_AUTH_URL` theo môi trường. Giữ các secret ở server và dùng cấu hình triển khai cho Production và Preview. [Biến môi trường mẫu](.env.example) · [Hướng dẫn triển khai](docs/deploy.md)

### Đăng nhập dev

`pnpm dev` chỉ lắng nghe trên loopback. Khi bật `AUTH_DEV_LOGIN=1`, nút **Đăng nhập dev** cấp session của `OWNER_EMAIL`. Endpoint kiểm tra host và nguồn request. Khi tắt cờ, endpoint trả 404. Production và Preview phải tắt cờ vì cả hai chạy với `NODE_ENV=production`.

```bash
curl -i -X POST http://localhost:3000/api/auth/dev-login -c cookies.txt
curl -b cookies.txt http://localhost:3000/
rm cookies.txt
```

Trong Playwright, gọi `request.post("/api/auth/dev-login")`, kiểm tra phản hồi thành công và dùng `request.storageState()` nếu cần dùng lại session. Bộ e2e trong repo tự khởi động server và dùng DB riêng.

## Lệnh kiểm tra

| Lệnh | Phạm vi |
| --- | --- |
| `pnpm lint` · `pnpm typecheck` | ESLint và TypeScript |
| `pnpm test` · `pnpm test:watch` | Vitest unit và tích hợp trên libSQL |
| `pnpm test:acceptance` | 57 kịch bản nghiệm thu độc lập |
| `pnpm exec playwright install chromium` · `pnpm test:e2e` | Cài trình duyệt lần đầu và chạy luồng desktop, mobile. Có thêm dự án CSP khi đã build |
| `AUTH_DEV_LOGIN=0 APP_FIXED_NOW= pnpm build` · `pnpm check:secrets` | Build bằng env đã cấu hình, sau đó quét repo, lịch sử Git và bundle trình duyệt |
| `pnpm smoke -- --url <url>` | Kiểm tra HTTP trên bản đang phục vụ |
| `pnpm format:check` | Kiểm tra định dạng với Prettier |

CI chạy lint, typecheck, Vitest, migration trên DB tạm, build và quét secret bằng cấu hình giả. Xem các mốc đã kiểm và cổng cuối tại [bàn giao](docs/HANDOFF.md).

## Cấu trúc thư mục

- `src/app/`, `src/components/` chứa route và giao diện.
- `src/contracts/`, `src/domain/` chứa hợp đồng dữ liệu và quy tắc nghiệp vụ thuần.
- `src/server/`, `src/db/` chứa xác thực, query, action, repository và schema.
- `src/fixtures/`, `drizzle/`, `scripts/` chứa dữ liệu mẫu, migration và lệnh vận hành.
- `tests/`, `e2e/` chứa kiểm thử tích hợp, nghiệm thu, kiểm định và Playwright. Unit test nằm cạnh mã trong `src/`.

## Tài liệu

- [Mục lục tài liệu](docs/README.md) và [bàn giao theo đợt](docs/HANDOFF.md)
- [Hướng dẫn sử dụng](docs/user-guide.md) và [triển khai Vercel + Turso](docs/deploy.md)
- [Đặc tả](docs/spec/so-tien-spec.md), [quyết định D0–D22](docs/decisions.md), [quy tắc tính toán](docs/calculation-rules.md) và [hợp đồng dữ liệu](docs/contracts.md)
