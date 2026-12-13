Auth Đợt 1: Better Auth + Google OAuth, chỉ chủ sở hữu, requireOwner trên mọi điểm vào server

## Vai trò
Bạn là **kỹ sư Claude (auth/bảo mật)**. Ứng dụng tài chính một chủ sở hữu, URL công khai trên internet. Dữ liệu chỉ được lộ cho chủ sở hữu đã xác thực.

## Đọc trước (bắt buộc)
`docs/spec/so-tien-spec.md` (mục 3, 7), `docs/decisions.md` (D2, D8, D9), `docs/contracts.md`, `README.md`.

## Phạm vi sở hữu
`src/server/auth/**`, `src/db/auth-schema.ts`, `src/app/api/auth/**`, `src/app/(auth)/**` (trang đăng nhập + đăng nhập dev), `src/middleware.ts` hoặc `src/proxy.ts` (theo phiên bản Next), `src/lib/auth-client.ts`, `tests/auth/**`, và phần auth trong `.env.example`/`README.md`. Không sửa query/action/domain/UI khác. Backend và frontend đang làm song song.

## Khởi động sớm (quan trọng)
Bạn bắt đầu khi worker nền móng mới xong một phần. Nhánh `develop` đã có scaffold, `src/db/schema.ts`, `src/db/client.ts`, `drizzle.config.ts` (đã gom `src/db/*schema.ts`), `src/server/env.ts`/`env-schema.ts`. Nền móng **vẫn đang** viết stub `src/server/auth/require-owner.ts` với chữ ký `requireOwner(): Promise<OwnerSession>`, cùng `src/server/queries|actions`.
- Bạn sở hữu `src/server/auth/require-owner.ts`. Hãy tạo bản thật với đúng chữ ký đó và export type `OwnerSession` (tối thiểu `{ userId: string; email: string; name: string | null }`). Khi tích hợp mà xung đột, bản của bạn thắng.
- Biến env mới (BETTER_AUTH_*, GOOGLE_*, OWNER_EMAIL, AUTH_DEV_LOGIN) thêm vào `src/server/env-schema.ts` theo đúng kiểu sẵn có, kèm test.
- Mục 8 (test tĩnh quét actions/queries) có thể chưa có gì để quét. Hãy viết test sao cho chạy đúng khi các file đó xuất hiện; điều phối sẽ chạy lại sau khi merge. Khi điều phối báo "nền móng đã merge", chạy `git merge develop` rồi chạy lại test.

## Việc cần làm
1. Kiểm tra thực tế phiên bản Better Auth hiện tại (đang duy trì, tương thích Next App Router + Drizzle SQLite/libSQL). Nếu không phù hợp, `ask` điều phối kèm phương án thay thế.
2. Better Auth với Google provider, Drizzle adapter; bảng auth ở `src/db/auth-schema.ts`, đưa vào cấu hình drizzle-kit và sinh migration. Session dùng cookie `httpOnly`, `secure` khi production, `sameSite=lax`.
3. **Cổng chủ sở hữu**: hàm thuần `isOwnerIdentity({ email, emailVerified }, ownerEmail)`. So email không phân biệt hoa thường, sau trim, khớp chính xác (không so tiền tố/hậu tố). Bắt buộc `emailVerified === true`. Chặn ngay từ hook tạo user/session (không tạo user cho người lạ), và kiểm lại trong `requireOwner()`.
4. **`requireOwner()`** thật, giữ nguyên chữ ký từ nền móng. Không có session hợp lệ thì: page/layout redirect `/login`; action/route trả `UNAUTHORIZED`/`FORBIDDEN` theo hợp đồng `Result` hoặc 401/403. Viết thêm `requireOwnerForRoute()` cho route handler. Có helper header `Cache-Control: private, no-store`.
5. **Đăng nhập dev** theo D8: chỉ khi `NODE_ENV !== 'production'` VÀ `AUTH_DEV_LOGIN=1`; đăng nhập thành `OWNER_EMAIL`. Ném lỗi khi khởi động nếu bật ở production. E2E Playwright sẽ dùng đường này. Viết helper/route để test đăng nhập được bằng chương trình, ghi trong README.
6. Middleware/proxy chỉ chuyển hướng UX cho người chưa đăng nhập (không phải ranh giới bảo mật). Loại trừ `/login`, `/api/auth/**` và asset tĩnh.
7. Trang `/login` tiếng Việt, gọn: nút "Đăng nhập bằng Google", thông báo khi tài khoản không phải chủ sở hữu ("Tài khoản này không có quyền truy cập Sổ Tiền.") hoặc lỗi. Dùng copy/tokens ở `docs/design/` nếu đã có trên nhánh của bạn; nếu chưa có thì dùng shadcn mặc định, frontend sẽ chỉnh sau.
8. **Test**:
   - Unit `isOwnerIdentity`: đúng email + verified; email chưa verified; email khác; khác hoa thường; có khoảng trắng; email chứa owner làm chuỗi con.
   - `requireOwner` khi không có session, session người khác và session chủ.
   - Đăng nhập dev bị tắt khi production.
   - **Test tĩnh**: quét `src/server/actions/**` và `src/server/queries/**`, mỗi hàm export phải gọi `requireOwner` trước mọi truy cập dữ liệu; route handler trong `src/app/api/**` (trừ auth) phải gọi `requireOwnerForRoute`. Test phải đỏ khi có hàm mới quên kiểm tra.
9. Kiểm tra rò rỉ: `pnpm build` rồi grep `.next/static` để chắc không có `TURSO_`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET` hay giá trị của chúng. Ghi lệnh và kết quả.
10. README: cách tạo OAuth client Google (redirect URI local `http://localhost:3000/api/auth/callback/google` và production), các biến môi trường, cách bật đăng nhập dev.

## Hoàn thành khi (chạy thật, dán kết quả)
- `pnpm lint && pnpm typecheck && pnpm test && pnpm build` qua.
- Chạy `pnpm dev` với `AUTH_DEV_LOGIN=1`: chưa đăng nhập mở `/` thì bị chuyển về `/login`; đăng nhập dev xong vào được `/`; `curl` một route/action không có cookie thì bị từ chối. Dán output.
- Commit theo bước trên nhánh worktree. Không merge, không push.
- `worker_done` kèm: thiết kế auth, file thay đổi, lệnh + kết quả, biến env mới, rủi ro còn lại.
