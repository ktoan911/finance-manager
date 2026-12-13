Frontend Đợt 1: giao diện Sổ Tiền theo đặc tả thiết kế, responsive, truy cập được, có e2e và ảnh chụp

## Vai trò
Bạn là **kỹ sư Claude (frontend)**. Bạn hiện thực hóa giao diện từ tài liệu thiết kế. Backend và auth đang được hai worker khác làm song song; bạn chỉ dùng dữ liệu qua hợp đồng.

## Đọc trước (bắt buộc)
- `docs/design/*`: design-spec, tokens.css, typography-layout, charts, copy-vi, assets. Đây là đặc tả giao diện cần làm đúng.
- `docs/spec/so-tien-spec.md` (mục 2, 5, 6.Đợt 1), `docs/decisions.md` (D2, D3, D4, D12), `docs/contracts.md`, `README.md`.

## Phạm vi sở hữu
`src/app/**` (trừ `src/app/api/auth/**` và `src/app/(auth)/**`, thuộc auth), `src/components/**`, `src/app/globals.css`, `src/hooks/**`, `src/lib/ui/**`, `e2e/**`, `playwright.config.ts`, `docs/screenshots/**`, và phần script `test:e2e` + devDependencies Playwright/axe trong `package.json`.
- Không sửa `src/server/**`, `src/domain/**`, `src/db/**`, `src/fixtures/**`.
- `src/contracts/**`: nếu thiếu trường cho UI thì `ask` điều phối, đừng tự sửa. Backend đang implement đúng các chữ ký đó.
- Được import hàm thuần từ `src/domain/money` và `src/domain/dates` (chẳng hạn `formatYen`, `formatRangeVi`).

## Khởi động sớm (quan trọng)
Bạn bắt đầu khi worker nền móng mới xong một phần. Nhánh `develop` đã có scaffold Next.js 16 + Tailwind v4 + shadcn/ui, `src/domain/money.ts`, `src/domain/dates/` và đầy đủ `docs/design/`. Nền móng **vẫn đang** viết `src/contracts/` (view-model, TimeFilter, input Zod), stub `src/server/queries|actions` và `src/fixtures/`.
- Làm ngay phần không phụ thuộc hợp đồng: theme/token/font (mục 1), khung sidebar + mobile nav + sheet (mục 2), component trình bày nhận props thuần (thẻ KPI, bảng ngân sách, biểu đồ Recharts, empty/loading/error state, hộp thoại xác nhận), Playwright + axe setup.
- Khi điều phối báo "nền móng đã merge", chạy `git merge develop`, rồi nối các trang với `src/server/queries`, các form với `src/server/actions` và bộ lọc với `TimeFilter` trong contracts.
- Có thể nhận thêm một bản sửa nhỏ cho `docs/design/` (đang được rà soát). Điều phối sẽ báo khi đã merge.

## Route (đã chốt)
`/` Tổng quan · `/giao-dich` · `/ngan-sach` · `/dong-tien` · `/quy-muc-tieu` (Sắp có) · `/bao-cao` (Sắp có) · `/tai-khoan` · `/cai-dat` · `/chao-mung` (thiết lập ban đầu; chuyển hướng tới đây khi `onboardingCompleted` là false). `/login` thuộc auth.

## Việc cần làm
1. **Theme**: áp `docs/design/tokens.css` vào `globals.css` (Tailwind v4 `@theme`, hỗ trợ light/dark). Font qua `next/font` theo typography-layout. Số luôn `tabular-nums`, căn phải trong bảng.
2. **Khung**: sidebar desktop gọn với **Tổng quan, Giao dịch, Ngân sách, Dòng tiền, Quỹ mục tiêu, Báo cáo** + Tài khoản, Cài đặt theo design-spec. Mobile có thanh điều hướng dưới và nút **Thêm giao dịch** trong tầm ngón cái, mở sheet nhập nhanh.
3. **Bộ lọc thời gian dùng chung** (`TimeFilter` từ contracts): cùng vị trí trên mọi màn hình; **Kỳ lương / Tháng / Quý / Năm** ở màn hình phù hợp; nút trước/sau; luôn hiện ngày bắt đầu–kết thúc (`formatRangeVi`). Trạng thái nằm trên URL search params. Mọi số liệu bấm được sẽ drill-down sang `/giao-dich` với bộ lọc tương ứng; nút Back của trình duyệt quay về đúng bộ lọc cũ.
4. **Màn hình Đợt 1** đúng design-spec, gồm desktop + mobile và mọi trạng thái trong copy-vi (trống, đang tải bằng `loading.tsx`/skeleton, lỗi bằng `error.tsx`, kỳ thiếu dữ liệu, số âm/thiếu hụt có ngày + khoản, xác nhận thao tác nhạy cảm):
   - Chào mừng/thiết lập: ngày lương, số dư đầu từng tài khoản, danh mục + chính sách phần dư.
   - Tổng quan: **Còn tiêu được đến kỳ lương** nổi bật; Số dư hiện tại; Đã chi trong kỳ; biểu đồ dòng tiền thực tế (nét liền)/dự báo (nét đứt); ngân sách theo danh mục; dòng **Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000** (lấy từ VM); khoản sắp đến hạn; chi theo danh mục so với kỳ trước.
   - Giao dịch: danh sách + lọc ngày/tài khoản/danh mục + phân trang; form thêm/sửa thu/chi/hoàn/điều chỉnh có tách dòng (hiện tổng còn lệch theo thời gian thực); form chuyển nội bộ có phí; xóa có xác nhận.
   - Tài khoản: danh sách, số dư, tạo/sửa/lưu trữ, cờ tính vào dòng tiền.
   - Ngân sách: bảng danh mục đủ cột (hạn mức cơ bản, điều chỉnh/ngoại lệ, chuyển vào/ra, ứng/phải bù, đã chi, còn lại); quỹ chưa phân bổ; đặt hạn mức; hộp thoại chuyển giữa danh mục; hộp thoại ứng kỳ sau, hiện trước số kỳ nguồn còn lại và cảnh báo nếu âm; lịch sử phân bổ có nút đảo; chốt kỳ với danh sách thâm hụt; banner cờ "kỳ đã chốt có thay đổi cần xem lại". Vượt ngân sách phải có chữ + số, không chỉ dựa vào màu.
   - Dòng tiền: ba chỉ số tách riêng; bảng dòng cấu thành "Còn tiêu được" (bấm vào mở chi tiết); biểu đồ dự báo theo ngày có mốc đến hạn, ngày thấp nhất, ngày lương; danh sách + form khoản kế hoạch nhập tay; khớp kế hoạch với giao dịch.
   - Cài đặt: ngày lương (cảnh báo rằng thay đổi chỉ áp dụng cho kỳ tương lai), chế độ ngân sách, dự phòng, danh mục.
   - Quỹ mục tiêu, Báo cáo: trạng thái "Sắp có" theo copy-vi.
5. **Biểu đồ** (Recharts) theo charts.md: chú giải, tooltip, nút/khối xem dạng bảng hoặc danh sách cho trình đọc màn hình, màu lấy từ token.
6. **Form**: client component gọi server action từ `src/server/actions`. Mỗi lần mở form sinh một `idempotencyKey` (`crypto.randomUUID()`). Chặn gửi hai lần. Ô tiền dùng `inputMode="numeric"`, hiển thị lại bằng `formatYen`. Lỗi `fieldErrors` hiển thị ngay dưới ô. Thành công thì toast theo copy-vi.
7. **Truy cập**: điều hướng bằng bàn phím, focus ring theo typography-layout, vùng chạm ≥ 44px, label/aria đầy đủ, landmark, `lang="vi"`.
8. **E2E (Playwright + @axe-core/playwright)**: cài chromium. Smoke cho Tổng quan, Giao dịch (thêm chi bằng sheet mobile), Ngân sách (mở hộp thoại ứng), Dòng tiền, Chào mừng; quét axe không có vi phạm mức serious/critical. Đăng nhập: viết helper `e2e/helpers/auth.ts` `loginAsOwner(page)`. Trên nhánh của bạn `requireOwner` còn là stub cho phép dev, nên helper tạm là no-op có `// TODO(coordinator)`; điều phối sẽ nối với đăng nhập dev của worker auth khi tích hợp.
9. **Ảnh chụp** vào `docs/screenshots/`: desktop 1440×900 và mobile 390×844 cho Tổng quan, Giao dịch, sheet thêm giao dịch, Ngân sách, hộp thoại ứng kỳ sau, Dòng tiền, Chào mừng. Dùng dữ liệu fixture hư cấu.

## Hoàn thành khi (chạy thật, dán kết quả)
- `pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` qua.
- Ảnh chụp đủ danh sách ở mục 9, liệt kê tên file.
- Commit theo bước (Conventional Commits) trên nhánh worktree. Không merge, không push.
- `worker_done` kèm: route + component chính, chỗ nào lệch so với design-spec và vì sao, trường hợp đồng còn thiếu, lệnh + kết quả, danh sách ảnh.
