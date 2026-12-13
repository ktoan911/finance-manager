# Kiểm định độc lập vòng 1b: nghiệp vụ nền móng (tiền, ngày/kỳ, hợp đồng, fixture, seed, CI)

- Người kiểm: worker kiểm định độc lập (Claude Opus 5.5), task `task_1172578a1b0d`.
- Ngày: 2026-12-13. Mã nguồn: `develop` tại `b1fa3a9`.
- Phạm vi: `src/domain/money.ts`, `src/domain/dates/**`, `src/contracts/**`, `src/fixtures/**`, `scripts/seed.ts`, `.github/workflows/ci.yml`. Đối chiếu `docs/spec/so-tien-spec.md` mục 4 và 7, `docs/decisions.md` (D3, D4, D4a, D5, D6, D6a, D7, D11, D13) và `docs/contracts.md`.

## Tóm tắt

Phần lõi đúng. Đã duyệt vét cạn mọi ngày từ 1999 đến 2033 với mọi ngày lương 1–31: mỗi ngày thuộc đúng một kỳ, các kỳ liền nhau không chồng và không hở, mốc kỳ dời về cuối tháng đúng cả năm nhuận. Tuần, tháng, quý, năm cũng đạt. Ranh giới 15:00Z Tokyo đúng với mọi ngày 2023–2029. Format rồi parse tiền khớp lại 20.000 giá trị. Fixture đúng với mọi "hôm nay" trong 3 năm (2026–2028), giữ ca bắt buộc D6 và dòng "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000".

Các lỗi tìm thấy nằm ở mép miền giá trị (năm 9999, năm 0001–0099), thiếu idempotency ở một số mutation tạo bản ghi, một số chỗ Zod chưa đồng bộ, seed `--reset` và CI.

| Mức      | Số lỗi | Mã                                              |
| -------- | ------ | ----------------------------------------------- |
| critical | 0      |                                                 |
| high     | 0      |                                                 |
| medium   | 2      | FND-1, FND-3                                    |
| low      | 7      | FND-2, FND-4, FND-5, FND-6, FND-7, FND-8, FND-9 |

## Lệnh đã chạy

| Lệnh                                                                                     | Kết quả                                                                                           |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm lint`, `pnpm typecheck`                                                            | đạt                                                                                               |
| `pnpm test`                                                                              | 339 test: 316 đạt, 23 "expected fail" (11 của vòng 1 + 12 của vòng này, đều là test tái hiện lỗi) |
| `NODE_ENV=production pnpm db:seed`                                                       | từ chối: `Không seed ở production`                                                                |
| `TURSO_DATABASE_URL=libsql://… pnpm db:seed`                                             | từ chối: `Chỉ seed DB file local`                                                                 |
| `pnpm db:seed` trên file mới / chạy lại / `--reset`                                      | nạp 4 tài khoản, 8 danh mục, 65 giao dịch; chạy lại thì dừng; `--reset` nạp lại được              |
| `SEED_ALLOW_REMOTE=1 TURSO_DATABASE_URL=libsql://so-tien-prod-… pnpm db:seed -- --reset` | **đi tiếp và kết nối** (chỉ dừng vì URL giả trả 404), xem FND-8                                   |

### Test trong `tests/review/**` (vòng này)

- `foundation-properties.test.ts` (39 test, đạt): kiểm thuộc tính bằng cách duyệt vét cạn kỳ lương × payDay 1–31; tuần/tháng/quý/năm; `shiftPeriod` +n/−n; ranh giới Tokyo; tiền (format/parse round-trip, chia nguyên); `isLocalDate`. Tôi không dùng fast-check: miền ngày đủ nhỏ để duyệt hết, mạnh hơn lấy mẫu, và không phải thêm dependency hay sửa lockfile. Phần tiền dùng PRNG có seed cố định `20261213` nên tái hiện được.
- `fixture-sweep.test.ts` (11 test, đạt): `buildFixture` với mọi ngày 2026-01-01 … 2028-12-31, và ghi vào DB thật (kèm `--reset`) ở 10 ngày biên.
- `foundation-bugs.test.ts`: 12 `it.fails` tái hiện FND-1 … FND-7. Mỗi test đã được chạy thử ở dạng `it` để chắc nó fail đúng lý do. Sửa xong thì đổi `it.fails` thành `it`.

---

## Lỗi

### FND-1 · medium · URL có ngày ở mép năm 9999 làm trang ném lỗi chưa bắt

- File: `src/contracts/time-filter.ts:149` (`addDays(to, 1)`), `:156` (nhận mọi `anchor` hợp lệ theo `isLocalDate`); `src/domain/dates/local-date.ts:62-65` (`makeLocalDate` ném lỗi khi năm có 5 chữ số); `src/domain/dates/periods.ts:45-54`, `:83-86`.
- Hành vi quan sát được:
  - `timeFilterFromSearchParams("range=custom&from=9999-12-01&to=9999-12-31")` ném `InvalidLocalDateError: … 10000-01-01`, dù hàm này có ghi chú "giá trị sai → fallback".
  - `range=year&anchor=9999-12-31` được đọc thành công, nhưng `resolveTimeFilter` sau đó ném lỗi (`10000-01-01`). Tương tự `payPeriodContaining('9999-12-28', 25)` ném lỗi (`10000-01-25`).
  - Mọi trang dùng bộ lọc thời gian (Tổng quan, Giao dịch, Dòng tiền, Ngân sách) sẽ trả 500 khi gặp một URL như vậy. Ai sửa tay URL hoặc dán nhầm link đều kẹt ở trang lỗi.
- Kết quả mong đợi: giá trị URL ngoài miền hợp lệ rơi về `fallback`, không ném lỗi.
- Tái hiện: `pnpm vitest run tests/review/foundation-bugs.test.ts -t FND-1` (3 ca).
- Đề xuất sửa: giới hạn năm nghiệp vụ ở một chỗ, ví dụ `MIN_YEAR = 2000`, `MAX_YEAR = 2099` (hoặc 1900–2999). Áp vào `localDateSchema` (input action) và vào `timeFilterFromSearchParams`/`transactionQueryFromSearchParams` (anchor/from/to ngoài miền → fallback). Bọc `resolveTimeFilter` trong page bằng try/fallback là lớp phòng thủ thứ hai.

### FND-2 · low · Năm 0001–0099 bị `Date.UTC` hiểu thành 1901–1999

- File: `src/domain/dates/local-date.ts:25-27` (`daysInMonth`), `:67-75` (`toEpochDay`/`fromEpochDay`), `:37` (`isLocalDate` cho phép `year >= 1`); `src/contracts/primitives.ts:62`.
- Hành vi quan sát được: `localDateSchema` nhận `"0050-01-01"`, nhưng `addDays("0050-01-01", 1)` trả `"1950-01-02"`. `payPeriodContaining("0050-03-10", 25)` trả kỳ kết thúc `1950-03-25`. Gõ nhầm năm (`0026-12-13` thay vì `2026-12-13`) sẽ ghi được giao dịch, và mọi phép tính ngày trên nó âm thầm nhảy sang thế kỷ 20. `daysInMonth(year, 2)` cũng dùng năm nhuận của 19xx (ví dụ năm 0001 tính như 1901).
- Kết quả mong đợi: hoặc bị từ chối ở Zod/`isLocalDate`, hoặc phép tính đúng năm.
- Tái hiện: `pnpm vitest run tests/review/foundation-bugs.test.ts -t FND-2`.
- Đề xuất sửa: cùng giới hạn năm như FND-1 (cách rẻ nhất). Nếu muốn hàm thuần đúng cho mọi năm thì dùng `new Date(0); d.setUTCFullYear(y, m-1, d)` thay cho `Date.UTC(y, …)`.

### FND-3 · medium · Mutation tạo tài khoản/danh mục không có `idempotencyKey`, và DB không có UNIQUE thay thế

- File: `src/contracts/inputs/accounts.ts:5` (`createAccountInputSchema`), `src/contracts/inputs/categories.ts:11` (`createCategoryInputSchema`), `src/contracts/inputs/settings.ts:62` (`completeOnboardingInputSchema`); `docs/contracts.md:61-63` ghi cột idempotencyKey là "–".
- Hành vi quan sát được: D5 yêu cầu "Thao tác có thể gửi lại phải mang `idempotencyKey`… dựa vào ràng buộc DB", và spec mục 4 cho phép "khóa idempotency hoặc unique constraints". Hai schema trên không có khóa, còn bảng `accounts`/`categories` không có UNIQUE theo tên. Khi bấm đúp hoặc mạng retry, `createAccount` tạo hai tài khoản. Nếu tài khoản có `openingBalance` (ví dụ ¥500.000), **số dư hiện tại và "Còn tiêu được" bị cộng gấp đôi**, nên đây không chỉ là bản ghi trùng vô hại. `completeOnboarding` dựa vào kiểm tra `onboardingCompleted`, tức kiểu "kiểm rồi mới ghi" mà D5 cấm, trừ khi backend ghi `settings` bằng INSERT không upsert để PK `id = 1` chặn lần thứ hai.
- Kết quả mong đợi: gửi lại không tạo bản ghi mới.
- Tái hiện: `pnpm vitest run tests/review/foundation-bugs.test.ts -t FND-3`.
- Đề xuất sửa: thêm `idempotencyKey: idempotencyKeySchema` vào `createAccount`, `createCategory` (và `createGoal` khi có) cùng cột `idempotency_key UNIQUE` trên `accounts`/`categories`. Với `completeOnboarding`, hoặc thêm khóa, hoặc ghi rõ trong hợp đồng rằng backend phải `INSERT INTO settings (id=1)` không upsert trong cùng transaction để PK chặn lần ghi đôi. Cập nhật bảng ở `docs/contracts.md`.

### FND-4 · low · `updatePlannedItem` cho phép khoản chi `confirmed`, còn `create` thì chặn

- File: `src/contracts/inputs/planned.ts:40` (không có `superRefine` như schema tạo ở `:14-35`).
- Hành vi quan sát được: `{ direction: "out", confirmed: true }` qua được Zod. DB có CHECK `planned_items_confirmed_income` nên lần ghi sẽ ném lỗi SQL thay vì trả `fieldErrors`. Ca khó hơn: đổi `direction` từ `in` sang `out` mà không gửi `confirmed` thì Zod không biết `confirmed` hiện là `true`, và chỉ DB chặn được.
- Kết quả mong đợi: lỗi trường (`fieldErrors.confirmed`), không phải lỗi 500.
- Tái hiện: `pnpm vitest run tests/review/foundation-bugs.test.ts -t FND-4`.
- Đề xuất sửa: thêm refine tương tự cho update. Trong hợp đồng, ghi rằng backend phải gộp bản ghi hiện tại với patch rồi kiểm lại (hoặc tự đặt `confirmed = false` khi đổi sang `out`).

### FND-5 · low · `allocateByWeights` dồn phần dư vào phần tử cuối kể cả khi trọng số của nó là 0

- File: `src/domain/money.ts:208`.
- Hành vi quan sát được: `allocateByWeights(5, [1, 1, 0])` → `[2, 2, 1]`. Phần có tỷ lệ 0% vẫn nhận ¥1. Với mẫu 50/30/20 mà người dùng chỉnh một mục về 0% (D13, Đợt 2) và mục đó đứng cuối, mục ấy vẫn có tiền.
- Kết quả mong đợi: phần dư vào phần tử cuối **có trọng số > 0** (`[2, 3, 0]`); phần 0% luôn nhận 0.
- Tái hiện: `pnpm vitest run tests/review/foundation-bugs.test.ts -t FND-5`.
- Đề xuất sửa: `lastIndex = weights.findLastIndex((w) => w > 0)`. Cập nhật JSDoc. `splitEvenly` không bị ảnh hưởng.

### FND-6 · low · `parseYenInput` nhận chuỗi có hai dấu `+-5`

- File: `src/domain/money.ts:137-146`.
- Hành vi quan sát được: `"+-5"` và `"+¥-5"` với `allowNegative` → `-5`. Nhánh "dấu đặt sau ký hiệu" (`¥-4.000`) chạy cả khi đã gặp dấu `+` ở đầu. `"--5"` thì bị từ chối đúng.
- Kết quả mong đợi: `invalid`.
- Tái hiện: `pnpm vitest run tests/review/foundation-bugs.test.ts -t FND-6`.
- Đề xuất sửa: lưu `sawSign = true` khi đã đọc `+`/`-` ở đầu, và chỉ cho đọc dấu sau ký hiệu khi `!sawSign`.

### FND-7 · low · `pnpm db:seed --reset` hỏng khi DB dev đã có movement `reversal`

- File: `src/fixtures/insert-fixture.ts:37` (`tx.delete(table)` một lần cho cả bảng).
- Hành vi quan sát được: `budget_movements.reverses_movement_id` là FK tự tham chiếu `ON DELETE RESTRICT`. SQLite kiểm RESTRICT ngay theo từng dòng, nên xóa cả bảng trong một câu lệnh sẽ ném `FOREIGN KEY constraint failed` khi có reversal. Code đã xử lý đúng ca tương tự cho phí chuyển (`fee_of_transaction_id`), nhưng chưa xử lý cho reversal. Fixture hiện không có reversal nên test hiện có không bắt được, nhưng DB dev sau khi dùng thử chức năng "Đảo" thì không `--reset` được nữa.
- Kết quả mong đợi: `--reset` luôn chạy được trên DB dev đã dùng.
- Tái hiện: `pnpm vitest run tests/review/foundation-bugs.test.ts -t FND-7`.
- Đề xuất sửa: trước khi xóa `budget_movements`, xóa các dòng có `reverses_movement_id IS NOT NULL`, giống cách làm với phí. Nên thêm một reversal vào fixture (D6 có thao tác đảo) để test thường trực bắt được.

### FND-8 · low · Seed chỉ dựa vào một biến cờ khi chạy vào DB remote, và `--reset` không hỏi lại

- File: `scripts/seed.ts:21-22`, `:24`.
- Hành vi quan sát được: chặn `NODE_ENV=production` và chặn URL không phải `file:` là đúng. Nhưng đặt `SEED_ALLOW_REMOTE=1` thì seed chạy vào bất kỳ URL nào, kể cả `libsql://so-tien-prod-…`; với `--reset` nó **xóa toàn bộ dữ liệu nghiệp vụ** mà không hỏi lại. `docs/deploy.md` hướng dẫn chủ dự án đặt URL/token production ngay trên dòng lệnh khi migrate. Chỉ cần copy nhầm lệnh (hoặc `export` còn sót trong shell) rồi chạy `SEED_ALLOW_REMOTE=1 pnpm db:seed -- --reset` là mất dữ liệu thật.
- Kết quả mong đợi: không thể seed hoặc reset DB production chỉ bằng một biến cờ chung.
- Đề xuất sửa: với URL remote, bắt buộc `SEED_CONFIRM_URL` bằng đúng `TURSO_DATABASE_URL`, và từ chối mọi URL chứa `prod` (tên DB do `docs/deploy.md` quy định là `so-tien-prod`). Với `--reset` trên remote, yêu cầu thêm `--yes-delete-all`. Ghi cảnh báo trong README.

### FND-9 · low · CI chưa quét secret, chưa ghim action theo SHA

- File: `.github/workflows/ci.yml:31` (`actions/checkout@v4`, không có `fetch-depth: 0`), sau `:57` (không có bước `pnpm check:secrets`).
- Hành vi quan sát được: CI có đủ `install --frozen-lockfile` → lint → typecheck → test → migrate (file tạm) → build, `permissions: contents: read`, env đều là giá trị giả. Thiếu:
  1. Bước `pnpm check:secrets` sau build (quét cả `.next/static`). Bước này cần `fetch-depth: 0` để quét đủ lịch sử, như `docs/deploy.md` mục 9 đã ghi.
  2. Các action (`actions/checkout`, `pnpm/action-setup`, `actions/setup-node`) ghim theo tag `@v4`, chưa theo SHA commit. Tag có thể bị dời (rủi ro chuỗi cung ứng).
  3. `actions/checkout` mặc định để lại token trong `.git/config` (`persist-credentials`). Không job nào cần push, nên nên tắt.
- Đề xuất sửa:
  ```yaml
  - uses: actions/checkout@<sha> # v4
    with:
      fetch-depth: 0
      persist-credentials: false
  …
  - name: Secret scan
    run: pnpm check:secrets
  ```
  Ghim `pnpm/action-setup` và `actions/setup-node` theo SHA, rồi bật Dependabot cho `github-actions` để cập nhật SHA. Khi Playwright có, thêm job `test:e2e`.

---

## Đã kiểm và đạt

Tiền (D3):

- `isYen`/`yen`: chỉ số nguyên an toàn trong ±1e12; `-0` → `0`; mọi phép cộng/trừ/tổng kiểm lại phạm vi sau mỗi bước.
- `formatYen`: `¥36.000`, `−¥4.000` (U+2212), `+¥4.000` với `sign: "always"`, `¥0` không có dấu. Format rồi parse lại khớp 20.000 giá trị ngẫu nhiên và các mép ±1e12, 999, 1000.
- `parseYenInput`: full-width (`３６，０００`, `￥３６．０００`, `－４０００`), `¥`/`￥`/`\`/`円`/`JPY`/`yen`, nhóm nghìn bằng `.` hoặc `,` (không trộn), khoảng trắng (kể cả U+3000). Từ chối `36.5`, `1,000.000`, `12,34`, `1e5`, `0x10`, `Infinity`, `¥` rỗng, số > 1e12, chuỗi > 13 chữ số (chặn trước khi đổi sang Number, không mất chính xác). Số âm chỉ khi `allowNegative`. Ngoại lệ: FND-6.
- Chia nguyên: `splitEvenly`/`allocateByWeights` giữ đúng tổng (5.000 bộ ngẫu nhiên, tổng âm và dương). Mỗi phần làm tròn xuống, phần dư ở cuối, cùng dấu với tổng; dùng BigInt nên không tràn. Ngoại lệ: FND-5.

Ngày và kỳ (D4):

- Kỳ lương: duyệt vét cạn mọi ngày 1999–2033 với payDay 1–31. Mỗi ngày thuộc đúng một kỳ; kỳ kế bắt đầu đúng ở `endExclusive` của kỳ trước; độ dài 28–31 ngày; ngày bắt đầu = `min(payDay, số ngày của tháng)`, đúng cả 29/02 năm nhuận (2000, 2028) và năm không nhuận (2100 không có 29/02).
- Tuần bắt đầu thứ Hai (7 ngày), tháng, quý (90–92), năm (365–366): phủ kín và liền nhau.
- `shiftPeriod(+n)` rồi `(−n)` (n = 1, 2, 13) quay về đúng kỳ ban đầu, với mọi loại kỳ và payDay 1/25/28/29/30/31, qua cả tháng 2 năm nhuận 2028.
- Ranh giới Tokyo: với mọi ngày 2023–2029, `D T14:59:59.999Z` vẫn là D và `D T15:00:00Z` đã là D+1. Test chạy với `TZ=America/Los_Angeles`; tính bằng `Intl` với `Asia/Tokyo`, không tự cộng +9 giờ.
- Nửa mở: `rangeContains` tính start, bỏ endExclusive; `nextPaydayAfter` vào đúng ngày lương thì trả ngày lương **kế tiếp**; `formatRangeVi([2026-11-25, 2026-12-25))` → `25/11–24/12`, qua năm thì có năm.
- `isLocalDate` từ chối 29/02 năm không nhuận, tháng 13, 31/04, định dạng lệch, khoảng trắng và chữ số full-width. Ngoại lệ: năm 0001–0099 (FND-2) và năm 9999 (FND-1).

Hợp đồng (`src/contracts`):

- Tiền trong mọi input đi qua `yenNumber` (`isYen`), dạng dương/không âm/khác 0/có dấu đúng chỗ. Chuỗi FormData đi qua `parseYenInput`.
- Ngày qua `localDateSchema` (`isLocalDate`). Tổng dòng tách = `amount` (`refineSplitTotal`) ở cả tạo và sửa, 1–20 dòng. Adjustment có dấu, khác 0, không có dòng tách. Transfer bắt buộc hai tài khoản khác nhau (sau trim), có phí tùy chọn.
- `idempotencyKey` (UUID) bắt buộc ở: tạo giao dịch, tạo chuyển, tạo kế hoạch, thiết lập kỳ, chuyển/ứng/điều chỉnh/đảo ngân sách. Ngoại lệ: FND-3. Sửa/xóa/khớp/hủy/chốt kỳ là thao tác theo trạng thái nên gửi lại an toàn; sửa có `expectedUpdatedAt` để phát hiện xung đột.
- Ngân sách: chuyển phải khác danh mục (kể cả hai `null`); ứng chỉ từ kỳ sau (`fromPeriodStart > toPeriodStart`); điều chỉnh bắt buộc lý do; danh mục trùng trong "Sửa hạn mức cơ bản" bị chặn; danh mục thu không có `defaultLimit` (D6a).
- View-model đủ cho Đợt 1 theo spec mục 4 và D6/D7:
  - `BudgetLineAmounts` có đủ base, adjustments, transferIn/Out, advanceIn/Out, rolloverIn/Out, adjustedLimit, spent, remaining.
  - `AdvanceSummaryVM` có "Bù kỳ sau / Kỳ sau còn"; `BudgetSetupVM` có bản xem trước D6a; `BudgetMovementVM` có trạng thái đảo (`canReverse`, `reversedByMovementId`, `touchesClosedPeriod`).
  - `CashflowVM` có ba chỉ số tách riêng (`currentBalance`, chuỗi dự báo theo ngày, `availableUntilPayday`), `components` (kind, ngày, số tiền có dấu, `overdue`), `shortfall` (số tiền, ngày, các khoản gây ra), `lowestPoint`, `milestones` (payday/due/lowest/shortfall) và `horizonEndExclusive` (D7a).
  - "Nếu mua món này?" thuộc Đợt 2 nên chưa có hợp đồng; đúng theo kế hoạch.
- URL: tham số sai (range lạ, anchor sai, from > to, page/size sai, q > 100 ký tự) rơi về fallback hoặc bị bỏ riêng trường đó. Ngoại lệ: FND-1.

Fixture và seed (D6, D6a, D11):

- `buildFixture(today)` với **mọi** ngày 2026-01-01 … 2028-12-31:
  - Xác định (hai lần gọi giống hệt).
  - Mọi ngày hợp lệ; giao dịch thật ≤ hôm nay; tiền nguyên; tổng dòng tách khớp; transfer/adjustment không có dòng tách.
  - Kế hoạch đã khớp trỏ tới giao dịch tồn tại; `budget_periods` liền nhau.
  - Ca bắt buộc: A Ăn ngoài 36.000/36.000/0, B Ăn ngoài base 30.000, advanceOut 4.000, còn 26.000; Tổng quan hiện đúng "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000".
  - Σ dòng cấu thành = `availableUntilPayday`, không dòng nào ở hoặc sau ngày lương kế (nửa mở), shortfall xuất hiện đúng khi âm.
- Ghi vào DB thật (đủ CHECK/FK/UNIQUE) và `--reset` ở 10 ngày biên: 24/12, 31/12, 01/01, 24/01, 25/01, 28/02/2027, 24–25/02/2028, 29/02/2028, 01/03/2028.
- Chỉ có tên hư cấu: tài khoản "Tiền mặt", "Ngân hàng chính", "PASMO", "Thẻ tín dụng"; cửa hàng chung chung ("Siêu thị gần nhà", "Quán cơm A", "Điện lực khu vực"…). Không có tên ngân hàng hay cửa hàng thật, không có email/URL.
- Seed từ chối `NODE_ENV=production` và URL không phải `file:` (trừ khi có cờ, xem FND-8); DB đã có dữ liệu thì dừng nếu không có `--reset`; dùng `APP_FIXED_NOW` để cố định ngày.

CI:

- `pnpm install --frozen-lockfile`, lint, typecheck, test, migrate DB file tạm, build; `permissions: contents: read`; `concurrency` hủy lượt cũ; Node lấy từ `.nvmrc` (24.24.0), pnpm lấy từ `packageManager`; env toàn giá trị giả, không dùng `secrets.*`. Thiếu sót ghi ở FND-9.
