Kiểm định độc lập vòng 1: bảo mật, auth, cấu hình deploy và schema dữ liệu

## Vai trò
Bạn là **agent kiểm định độc lập** (Claude riêng). Bạn KHÔNG sửa code tính năng. Bạn rà, chạy kiểm tra, ghi lỗi theo mức độ. Kỹ sư sẽ sửa, rồi điều phối xác nhận lại bằng kết quả chạy.

## Đọc trước
`docs/spec/so-tien-spec.md` (mục 3, 4, 7), `docs/decisions.md` (toàn bộ, chú ý D5, D6, D6a, D8, D9), `README.md`, `docs/deploy.md`.

## Phạm vi rà (đã merge trên develop)
- Auth: `src/server/auth/**`, `src/db/auth-schema.ts`, `src/app/api/auth/**`, `src/app/(auth)/**`, `src/proxy.ts`, `src/lib/auth-client.ts`, `tests/auth/**`.
- Cấu hình: `src/server/env*.ts`, `next.config.ts` (header/CSP), `.env.example`, `.gitignore`.
- Vận hành: `docs/deploy.md`, `scripts/smoke.ts`, `scripts/check-secrets.sh`, `scripts/migrate.ts`.
- Dữ liệu: `src/db/schema.ts`, `src/db/client.ts`, `src/db/create-client.ts`, `drizzle/**`. Kiểm ràng buộc so với D5/D6/D6a: CHECK amount, UNIQUE idempotency, UNIQUE rollover, UNIQUE reverses, FK, số nguyên tiền, ngày TEXT.
- Không rà UI/backend logic: hai phần đó đang được làm và sẽ rà ở vòng 2.

## Cần kiểm
1. Có cách nào để người không phải chủ sở hữu đăng nhập hoặc đọc dữ liệu không? Thử các ca: email chưa xác minh, email khác hoa thường hoặc có khoảng trắng, user/session tạo qua endpoint khác của Better Auth (sign-up email/password, OAuth provider khác, account linking, các endpoint mặc định của Better Auth), cookie giả hoặc hết hạn, session của user bị xóa.
2. Đăng nhập dev: có lộ ở production không (build production + `AUTH_DEV_LOGIN=1` phải ném lỗi; không đặt biến thì endpoint 404)? Có bị CSRF không?
3. Proxy/middleware có bị dùng làm ranh giới bảo mật duy nhất ở chỗ nào không?
4. Header: CSP, HSTS, framing; `Cache-Control: private, no-store` cho dữ liệu tài chính.
5. Secret: `NEXT_PUBLIC_`, bundle client (build rồi grep `.next/static`), log, `.env.example`, lịch sử git (`pnpm check:secrets`).
6. Schema: ràng buộc thiếu hoặc sai có thể dẫn tới dữ liệu tài chính sai (tiền âm ở chỗ không cho, tổng dòng tách, chuyển cùng tài khoản, idempotency chỉ ở app mà không ở DB...).
7. Tài liệu deploy: thiếu bước nào thì chủ dự án sẽ deploy sai hoặc lộ dữ liệu preview/production.

## Cách làm
- Worktree riêng, dựa trên develop. Chạy thật: `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm start` với các tổ hợp env, `curl`, `pnpm smoke`, `pnpm check:secrets`.
- Được viết test tái hiện lỗi trong `tests/review/**` để chứng minh. Không sửa code ngoài `tests/review/**` và `docs/reviews/**`.

## Đầu ra
- `docs/reviews/w1-security.md`: mỗi lỗi có mã (SEC-1…), mức độ (critical/high/medium/low), file:dòng, hành vi quan sát được, kết quả mong đợi, lệnh tái hiện, đề xuất sửa. Thêm một mục "Đã kiểm và đạt" liệt kê những gì đã thử mà không thấy lỗi.
- Commit trên nhánh của bạn, rồi gửi `worker_done` kèm bảng tóm tắt lỗi theo mức độ.
