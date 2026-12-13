# Kiểm định độc lập vòng 3: frontend Đợt 1

- Người kiểm: worker kiểm định độc lập (Claude Opus 5.5), task `task_46243597f4d6`.
- Ngày: 2026-12-13. Mã nguồn: `develop` tại `a60fd8a`.
- Phạm vi: `src/app/**`, `src/components/**`, `src/hooks/**`, `src/lib/ui/**` (phần trang dùng), `e2e/**`, `playwright.config.ts`. Đối chiếu spec mục 4, 5, 7; D4a/D4c, D5–D8; `docs/contracts.md`.
- **Không báo lại UI-1…UI-10** của `docs/design/review-w1-screenshots.md` (ô ngày, kế hoạch vượt bộ lọc, nút nổi che số, thứ tự dòng bù, vùng chạm liên kết số, nhãn thanh dưới, cụm tiền, nhãn biểu đồ, vùng lưu ngăn giao dịch, năm ở khoảng qua năm).

## Tóm tắt

Phần lớn đạt:

- Bộ lọc thời gian nằm cùng chỗ trên mọi trang và hiện cả hai đầu khoảng. Drill-down giữ bộ lọc; nút "Về …" lẫn Back quay về đúng chỗ.
- Ngân sách đủ 6 nhóm cột.
- Ba chỉ số dòng tiền tách riêng, có dòng cấu thành.
- Idempotency UX đúng khi chạy thật: mất phản hồi rồi gửi lại dùng cùng khóa, bấm đúp chỉ tạo một bản ghi, mở lại form có khóa mới, dryRun không ghi.
- Trên bản build production, mọi trang tài chính (đã đăng nhập) có CSP nonce, `no-store`, và không có lỗi CSP hay hydration.

Lỗi đáng kể:

- Một lỗ open redirect qua tham số `back` (FE-1).
- Focus không trả về nút mở sau khi đóng hộp thoại Ngân sách (FE-2).
- Lỗi axe critical/serious ở trang Tài khoản (FE-3).
- Thiếu trạng thái "kỳ thiếu dữ liệu" (FE-4).
- Frontend vẫn tự tính kỳ lương theo `settings.payDay`, trái D4c (FE-6).

| Mức      | Số lỗi | Mã                           |
| -------- | ------ | ---------------------------- |
| critical | 0      |                              |
| high     | 0      |                              |
| medium   | 5      | FE-1, FE-2, FE-3, FE-4, FE-6 |
| low      | 4      | FE-5, FE-7, FE-8, FE-9       |

## Lệnh đã chạy

Config tạm `playwright.review.config.ts` là bản sao `playwright.config.ts` với cổng 3800/3801. File này không commit. Cần chạy `pnpm build` trước để có dự án `prod-csp`.

| Lệnh                                                                                         | Kết quả                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm build`                                                                                 | đạt; mọi route đều `ƒ` (động)                                                                                                               |
| `playwright test -c playwright.review.config.ts --grep-invert @screenshots` (bộ e2e hiện có) | 17 đạt, 2 bỏ qua (mobile)                                                                                                                   |
| `playwright test -c playwright.review.config.ts e2e/review-frontend.spec.ts`                 | 32 test: 24 xanh (trong đó 9 là `test.fail`: lỗi đang có, tái hiện đúng), 8 bỏ qua ở mobile; chạy cả bộ (gồm bộ hiện có): 42 đạt, 10 bỏ qua |
| `playwright test -c playwright.review.config.ts e2e/review-csp.spec.ts` (`prod-csp`)         | đạt                                                                                                                                         |
| `pnpm vitest run tests/review/frontend-drilldown.test.ts`                                    | 1 đạt, 1 expected fail (FE-1)                                                                                                               |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`                                                   | đạt                                                                                                                                         |

### Test thêm

- `e2e/review-frontend.spec.ts` (desktop + mobile):
  - Idempotency UX: mất phản hồi sau khi đã ghi (`route.fetch()` rồi `abort`) thì thử lại phải dùng cùng khóa và chỉ có một giao dịch; bấm đúp; khóa mới khi mở lại form; dryRun ứng kỳ sau rồi hủy.
  - Drill-down: từ kỳ trước sang Giao dịch rồi về đúng kỳ; open redirect.
  - axe khi hộp thoại/ngăn đang mở, kể cả sau khi gửi rỗng để hiện lỗi; giữ focus 25 lần Tab; lỗi gắn `aria-describedby`; trả focus.
  - axe toàn trang Tài khoản và Cài đặt.
  - Trạng thái trống, kỳ tương lai, kỳ thiếu dữ liệu, dấu trừ U+2212.
- `e2e/review-csp.spec.ts`: bản build production với session chủ sở hữu tạo trong DB e2e (cookie ký bằng secret e2e). Mở 6 trang tài chính và một hộp thoại; kiểm CSP nonce, `Cache-Control: no-store`, không lỗi CSP/hydration.
- `tests/review/frontend-drilldown.test.ts`: FE-1 ở mức unit.

---

## Lỗi

### FE-1 · medium · Open redirect qua tham số `back` có ký tự tab/xuống dòng

- File: `src/lib/ui/drilldown.ts:13` (`safeBackHref`), được dùng ở `src/app/(app)/giao-dich/page.tsx` (`TextLink href={back}` "Về …").
- Hành vi quan sát được: `safeBackHref("/\t/example.com")` trả nguyên chuỗi, vì nó bắt đầu bằng `/`, không bắt đầu bằng `//` và không có `\`. Trình duyệt bỏ tab/CR/LF khi phân tích URL (WHATWG), nên `href` thực là `http://example.com/`. Mở `/giao-dich?back=%2F%09%2Fexample.com` sẽ hiện liên kết "Về trang trước" dẫn ra ngoài. Kẻ xấu có thể gửi link thật của Sổ Tiền để dụ chủ sở hữu bấm sang trang giả đăng nhập.
- Kết quả mong đợi: liên kết "Về …" chỉ trỏ cùng origin.
- Tái hiện: `pnpm vitest run tests/review/frontend-drilldown.test.ts`; e2e `-g "open redirect"`.
- Đề xuất sửa: phân tích bằng `new URL(value, "http://x")`, rồi chấp nhận khi `origin === "http://x"` và trả `pathname + search + hash`. Hoặc tối thiểu từ chối mọi ký tự điều khiển `[\u0000-\u001F\u007F]`. Thêm kiểm tra `pathname` thuộc danh sách trang trong `PAGE_NAMES`.

### FE-2 · medium · Đóng hộp thoại Ngân sách làm focus rơi về `<body>`

- File: `src/components/budget/budget-view.tsx:210-260` (hộp thoại chỉ được mount khi `dialog?.kind === …`, gỡ khỏi cây khi đóng), `src/components/common/responsive-dialog.tsx`.
- Hành vi quan sát được: mở "Chuyển ngân sách" hoặc "Ứng kỳ sau" rồi nhấn Escape, `document.activeElement` là `BODY`. Người dùng bàn phím hoặc trình đọc màn hình mất vị trí và phải Tab lại từ đầu trang (WCAG 2.4.3). Radix chỉ tự trả focus khi hộp thoại mở bằng `Dialog.Trigger`; ở đây mở bằng state rồi unmount ngay nên không trả được. Ngăn giao dịch và ngăn kế hoạch thì giữ focus đúng (đã kiểm 25 lần Tab).
- Kết quả mong đợi: đóng hộp thoại thì focus về nút đã mở nó.
- Tái hiện: e2e `-g "trả focus về nút"`.
- Đề xuất sửa: lưu `document.activeElement` khi mở và dùng `onCloseAutoFocus={(e) => { e.preventDefault(); opener?.focus(); }}` trong `ResponsiveDialog`. Hoặc giữ hộp thoại mount và chỉ điều khiển `open`. Áp dụng cho mọi hộp thoại mở bằng state (Ngân sách, menu hàng giao dịch, Tài khoản, Cài đặt).

### FE-3 · medium · Trang Tài khoản: axe báo critical (`aria-valid-attr-value`) và serious (tương phản 3,8:1)

- File: `src/components/accounts/accounts-view.tsx:325-334` (dùng `Tabs`/`TabsTrigger` làm bộ lọc nhưng không có `TabsContent`), `src/components/ui/tabs.tsx:58` (`text-foreground/60` cho tab không chọn).
- Hành vi quan sát được (desktop và mobile):
  - `aria-valid-attr-value` (critical) ở `#radix-…-trigger-active`: `aria-controls` trỏ tới tabpanel không tồn tại.
  - `color-contrast` (serious) ở `#radix-…-trigger-archived`: `#737b75` trên `#f0f0e9` là 3,8:1, dưới mức 4,5:1 cho chữ 14 px.
  - Bộ e2e hiện có không chạy axe trên `/tai-khoan` nên không bắt được.
- Kết quả mong đợi: không có vi phạm serious/critical.
- Tái hiện: e2e `-g "Tài khoản: axe toàn trang"`.
- Đề xuất sửa: đổi sang nhóm nút bật/tắt (`ToggleGroup`, hoặc `role="radiogroup"` / nút có `aria-pressed`), hoặc bọc danh sách trong `TabsContent`. Tăng màu chữ tab không chọn lên `text-muted-foreground` đạt 4,5:1 (kiểm cả nền `--muted`). Thêm `/tai-khoan` vào e2e axe.

### FE-4 · medium · Thiếu trạng thái "kỳ thiếu dữ liệu"

- File: `src/app/(app)/page.tsx` (KPI "Đã chi trong kỳ", so sánh, biểu đồ), `src/components/budget/budget-panels.tsx` (thẻ "Chưa có ngân sách"), `src/components/cashflow/cashflow-view.tsx`.
- Hành vi quan sát được: spec mục 5 yêu cầu thiết kế trạng thái "kỳ thiếu dữ liệu". Mở `/?range=payPeriod&anchor=2025-06-01`, trước khi bắt đầu ghi sổ (số dư đầu từ tháng 11/2026), thì thấy:
  - **"Đã chi trong kỳ ¥0 · Bằng kỳ trước"**, biểu đồ thực tế phẳng. Người dùng không biết đó là "không có dữ liệu" hay "không chi".
  - `/ngan-sach` cùng kỳ vẫn mời "Thiết lập ngân sách" cho kỳ năm 2025. Bấm vào sẽ tạo lùi hàng loạt kỳ kèm hạn mức mặc định.
  - Kỳ đang dở, khi kỳ trước chỉ có một phần dữ liệu, cũng không có nhãn nào.
- Kết quả mong đợi: khoảng nằm trước ngày bắt đầu (ngày số dư đầu sớm nhất hoặc ngày hoàn tất thiết lập) hiện thông báo kiểu "Chưa có dữ liệu trước 01/11/2026", ẩn so sánh, và không mời thiết lập ngân sách. So sánh với kỳ trước thiếu dữ liệu ghi rõ "kỳ trước chưa đủ dữ liệu".
- Tái hiện: e2e `-g "kỳ trước khi bắt đầu ghi sổ"`.
- Đề xuất sửa: cần `dataStartDate` trong VM (contracts + backend). Frontend dùng một thành phần `Notice` chung trên Tổng quan, Ngân sách, Dòng tiền và Giao dịch.

### FE-5 · low · Kỳ tương lai in khoảng ngược "25/02/2027–24/02/2027"

- File: `src/app/(app)/page.tsx` (câu "Tổng chi trừ hoàn tiền trong {spending.range.label}"); nhãn đến từ `OverviewVM.spending.range` là khoảng "đã trôi qua" rỗng `[start, start)`.
- Hành vi quan sát được: `/?range=payPeriod&anchor=2027-03-01` hiện "Tổng chi trừ hoàn tiền trong **25/02/2027–24/02/2027**", ngày cuối trước ngày đầu. Đồng thời vẫn "Đã chi ¥0 · Bằng kỳ trước".
- Kết quả mong đợi: kỳ chưa bắt đầu hiện "Kỳ này chưa bắt đầu" và ẩn so sánh.
- Tái hiện: e2e `-g "kỳ tương lai"`.
- Đề xuất sửa: khi `spending.range.start === spending.range.endExclusive`, hiện trạng thái kỳ tương lai. Ở backend, `rangeVM` không nên dựng nhãn cho khoảng rỗng.

### FE-6 · medium · Frontend tự tính kỳ lương và kỳ trước/sau theo `settings.payDay`, trái D4c

- File: `src/lib/ui/page-context.ts:37-38` (`normalizeTimeFilter` / `resolveTimeFilter` với `{ payDay: ctx.payDay }`); `src/components/time-filter/time-filter-bar.tsx:57-58` (`shiftTimeFilter(filter, ±1, { payDay })` cho nút "Khoảng trước/sau"); `src/app/(app)/dong-tien/page.tsx` truyền `range` tự tính vào `TimeFilterBar`.
- Hành vi quan sát được (đọc code): D4c (2026-12-13) yêu cầu bộ lọc "Kỳ lương" dùng mốc đã lưu, và **không bao giờ chỉ dùng `settings.payDay`**. Dù backend sửa BE-1, frontend vẫn:
  - chuẩn hóa `anchor` và dựng liên kết trước/sau theo ngày lương hiện tại. Sau khi đổi 25 → 10, "Khoảng trước" của kỳ đã lưu `[25/11, 25/12)` dẫn tới neo `10/10` thay vì kỳ đã lưu `[25/10, 25/11)`;
  - dùng nhãn `range` ở Dòng tiền khác với khoảng backend đã tính.
- Kết quả mong đợi: mọi khoảng và liên kết trước/sau lấy từ backend (kỳ đã lưu hoặc theo `pay_schedule_history`).
- Đề xuất sửa: VM trả `filter.range`, `previousAnchor`, `nextAnchor` (đã theo D4c). `TimeFilterBar` dùng các giá trị đó thay vì `shiftTimeFilter`. `resolvePageFilter` chỉ đọc URL, không tự resolve. Khi backend xong D4c, thêm e2e: đổi ngày lương ở Cài đặt rồi bấm "Khoảng trước" trên Tổng quan.

### FE-7 · low · Không có error boundary gốc; "Thử lại" có thể không tải lại dữ liệu máy chủ

- File: chưa có `src/app/error.tsx` và `src/app/global-error.tsx`; `src/app/(app)/error.tsx` chỉ gọi `reset()`.
- Hành vi quan sát được (đọc code):
  - `(app)/error.tsx` không bắt lỗi ném từ chính `(app)/layout.tsx`: `requireOwner`, `getAppStatus`, `getFormOptions`, tức đúng các chỗ gọi DB đầu tiên. Khi Turso lỗi hoặc timeout (xem BE-4), người dùng thấy trang lỗi mặc định tiếng Anh của Next thay vì trạng thái lỗi đã thiết kế.
  - Với lỗi từ Server Component, `reset()` chỉ render lại phía client; cần `router.refresh()` (trong `startTransition`) để gọi lại máy chủ.
- Đề xuất sửa: thêm `src/app/error.tsx` và `global-error.tsx` dùng `ErrorState`. Nút "Thử lại" gọi `startTransition(() => { router.refresh(); reset(); })`.

### FE-8 · low · Chất lượng e2e: kiểm toast nhiều hơn kiểm kết quả; cổng cố định dễ chạy nhầm server

- File: `e2e/*.spec.ts`, `playwright.config.ts:14-15,90,105`.
- Hành vi quan sát được:
  - Phần lớn test dừng ở toast ("Đã ứng ¥2.000", "Đã thêm giao dịch.", "Đã lưu kế hoạch.", "Đã xóa giao dịch.") mà không kiểm dữ liệu thật: số "Bù kỳ sau" đổi thành ¥6.000, dòng mới có trong bảng, "Còn tiêu được" giảm, dòng bị xóa biến mất. Một bug ghi sai số vẫn xanh.
  - `csp.spec.ts` chỉ kiểm `/login` (chưa đăng nhập). Bổ sung trang tài chính bằng `e2e/review-csp.spec.ts`.
  - axe không chạy trên `/tai-khoan`, `/cai-dat` và phần lớn hộp thoại (chuyển, điều chỉnh, lịch sử, chốt kỳ, ngăn kế hoạch). FE-3 lọt vì vậy.
  - Không có test cho trạng thái lỗi/đang tải hay idempotency (gửi đúp, mất mạng).
  - Cổng `3200/3201` cố định kèm `reuseExistingServer: !CI`: nhiều worktree chạy song song (Orca) dễ dùng nhầm server của worktree khác trong khi `reseed()` ghi DB của worktree mình.
  - Bốn test chỉ chạy desktop.
- Đề xuất sửa: thêm kiểm tra hậu quả sau mỗi thao tác ghi. Đọc cổng từ env (`E2E_PORT`, mặc định 3200), và chỉ `reuseExistingServer` khi có biến bật rõ. Gộp các test trong `e2e/review-*.spec.ts` vào bộ chính sau khi sửa lỗi.

### FE-9 · low · Lỗi "tổng dòng tách" không gắn với ô và không được đọc lên

- File: `src/components/transactions/transaction-form.tsx:528-530`.
- Hành vi quan sát được: khi máy chủ trả `fieldErrors.splits` (tổng dòng tách lệch), thông báo là một `<p>` thường dưới `fieldset`. Không có `role="alert"`, không có `id` để gắn `aria-describedby` vào `fieldset` hay ô số tiền dòng tách, và không ô nào có `aria-invalid`. Người dùng trình đọc màn hình không biết vì sao chưa lưu được. Lỗi từng ô (`splits.0.amount`) vẫn đi qua `Field` và đúng.
- Đề xuất sửa: cho `<p>` một `id`, gắn `aria-describedby` vào `fieldset` (hoặc ô số tiền dòng cuối), thêm `role="alert"`, và để `focusFirstInvalid` đưa focus tới đó.

---

## Đã kiểm và đạt

Đúng đặc tả:

- Bộ lọc thời gian (`TimeFilterBar`) ngay dưới tiêu đề ở Tổng quan, Giao dịch, Ngân sách, Dòng tiền. Có Kỳ lương/Tháng/Quý/Năm (Ngân sách chỉ đơn vị theo chế độ, D4a). Hiện **cả ngày đầu lẫn ngày cuối**, kèm năm khi khác năm. Trạng thái nằm trên URL nên Back quay về khoảng cũ.
- Drill-down: từ kỳ trước (`anchor=2026-10-25`), bấm "Xem giao dịch" ở KPI sang `/giao-dich?…from=2026-10-25` kèm `back`; "Về Tổng quan" trả đúng kỳ đó, Back của trình duyệt cũng vậy. `safeBackHref` chặn `//` và `\` (ngoại lệ FE-1).
- Tổng quan đúng thứ tự spec: "Còn tiêu được đến kỳ lương" trước, rồi số dư hiện tại và đã chi, biểu đồ thực tế/dự báo (nét liền/đứt, có bảng thay thế), ngân sách theo danh mục, dòng "Bù kỳ sau" (vị trí đã có trong UI-4).
- Ngân sách: bảng đủ cột Hạn mức cơ bản, Điều chỉnh/Ngoại lệ, Chuyển vào/ra, Ứng/Phải bù, Chuyển dư vào/ra, Hạn mức sau điều chỉnh, Đã chi, Còn lại; mobile dạng `dl` cùng các mục; công thức ghi ngay dưới bảng; kỳ chưa tạo hiện "Dự kiến theo hạn mức mặc định" (D6a).
- Dòng tiền: ba chỉ số tách riêng (Số dư hiện tại, Số dư dự kiến theo ngày có chọn ngày, Còn tiêu được), bảng dòng cấu thành có liên kết `#cau-thanh` từ Tổng quan; thiếu hụt có ngày và khoản (Notice trên Tổng quan liên kết tới khoản gây ra).
- Trạng thái: trống (khoảng không có giao dịch hiện hướng dẫn), đang tải (`(app)/loading.tsx`), lỗi trang (`(app)/error.tsx`, focus vào thông báo), số âm dùng dấu trừ U+2212, xác nhận nhạy cảm (xóa giao dịch là alertdialog, focus mặc định vào **Hủy**; đóng form bẩn hỏi "Bỏ thay đổi chưa lưu?"; ứng làm kỳ nguồn âm có bước "Kỳ nguồn sẽ thiếu ngân sách").

Idempotency UX (`src/hooks/use-action-form.ts`, chạy thật bằng e2e):

- Mỗi lần mở form có khóa mới (ngăn giao dịch remount theo `formKey`; hộp thoại ngân sách remount theo `dialogKey`): hai lần mở, hai khóa khác nhau.
- Gửi lặp bị chặn bằng `ref` đồng bộ: bấm đúp "Lưu" thì chỉ có 1 giao dịch.
- Máy chủ đã ghi nhưng trình duyệt mất phản hồi: form báo "Chưa xác nhận được kết quả…", giữ nguyên khóa; gửi lại cùng khóa thì có đúng 1 giao dịch.
- dryRun ứng kỳ sau rồi hủy: dòng "Bù kỳ sau" và số bản ghi lịch sử phân bổ không đổi sau khi tải lại.
- Tạo tài khoản và danh mục gửi `idempotencyKey` (theo FND-3).

Bảo mật phía client:

- Mọi page/layout là động (`force-dynamic`, hoặc `headers()`/`connection()`); `pnpm build` không có route tĩnh.
- Không có `dangerouslySetInnerHTML`, `<script>` hay `next/script` trong `src/app` và `src/components`. Script chống nháy của `next-themes` nhận nonce từ `x-nonce`.
- Bản build production với session thật: `/`, `/giao-dich`, `/ngan-sach`, `/dong-tien`, `/tai-khoan`, `/cai-dat` đều 200, có CSP nonce, có `Cache-Control … no-store`, không lỗi CSP/hydration, kể cả khi mở hộp thoại.
- Không còn import `@/fixtures` hay stub trong `src/app`, `src/components`, `src/hooks`; `src/server/stubs.ts` đã xóa. Trang gọi query thật; mọi page tự gọi `requireOwner()`.
- Dữ liệu truyền xuống client component là view-model của chính chủ sở hữu, không có token hay secret. Danh sách ứng viên khớp kế hoạch giới hạn 45 ngày / 200 dòng.

Truy cập:

- axe (WCAG 2.2 AA, chặn serious/critical) đạt khi đang mở: hộp thoại Chuyển ngân sách (cả khi đang hiện lỗi), Lịch sử phân bổ, ngăn Thêm giao dịch (sau khi gửi rỗng), ngăn Kế hoạch (sau khi gửi rỗng). Toàn trang Cài đặt cũng đạt. Ngoại lệ: FE-3.
- Focus bị giữ trong hộp thoại/ngăn (25 lần Tab không thoát); Escape đóng.
- Lỗi trường gắn bằng `aria-describedby` + `aria-invalid` qua `Field` (đã kiểm nội dung id được trỏ tới). Lỗi form chung có `role="alert"`.
- Biểu đồ có tiêu đề, tóm tắt bằng chữ và nút "Xem bảng số liệu" (`aria-expanded`/`aria-controls`); có liên kết "Bỏ qua điều hướng"; bộ lọc có `role="group"`, nhãn và vùng `aria-live`; nút trước/sau 44 px.

e2e: bộ hiện có xanh ổn định khi chạy hai lần (17 đạt), dữ liệu xác định (`APP_FIXED_NOW`, `reseed()` mỗi spec), đăng nhập qua dev-login đúng D8.
