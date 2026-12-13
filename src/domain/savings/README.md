# `src/domain/savings`: máy tính lãi tiết kiệm (D15, D15a)

Hàm thuần, không IO, không đọc đồng hồ. Import qua `@/domain/savings`. Máy tính chỉ mô phỏng:
không tạo giao dịch nào.

Quy ước chung:

- Tiền là `Yen` (số nguyên, D3). Phép nhân/chia tiền dùng BigInt, kết quả đều qua `yen()`. Số thực
  chỉ dùng cho hai chỉ số hiển thị mà D15a cho phép: lợi suất XIRR (`yieldPpm`) và sức mua theo
  lạm phát (G10).
- Ngày là `LocalDate` Tokyo. Lãi tính trên `[bắt đầu, kết thúc)` theo ngày lịch (chưa có lịch nghỉ
  ngân hàng), mẫu số 365 kể cả năm nhuận.
- Đầu vào sai do lập trình thì ném `SavingsInputError`. Backend chặn trước bằng Zod. Tình huống người
  dùng cần biết được trả trong `issues` (có câu tiếng Việt) và `assumptions` (nhãn giả định).
- Không hàm nào sửa đầu vào. Có test với đối tượng đóng băng sâu. Kết quả xác định.

## 1. Lãi suất và thuế: `rate.ts`, `tax.ts`

| API                                                                 | Ý nghĩa                                                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `RatePpm`, `RATE_SCALE = 100_000`                                   | Lãi suất năm nguyên, **1 đơn vị = 0,001 %/năm**. `300` = 0,300 %. Tên "Ppm" giữ theo D15; thực chất mẫu số là 100.000.    |
| `interestForPeriod(principal, ratePpm, from, to)`                   | `floor(gốc × rate × ngày / (365 × 100.000))`. `(1.000.000, 300, 01/01/27, 01/01/28)` → 3.000; năm nhuận 366 ngày → 3.008. |
| `interestForYenDays(yenDays, ratePpm)`                              | Cùng công thức trên tích số (積数 = số dư × ngày).                                                                        |
| `formatRatePpm`, `parseRatePercentInput`                            | `300` ↔ `"0,300 %"`. Nhập `0,3`, `0.300%`, `０．３％`; tối đa 3 chữ số thập phân.                                         |
| `JAPAN_TAX_PROFILE`, `TAX_EXEMPT_PROFILE`, `customTaxProfile(rate)` | Nhật: 15,315 % (quốc gia) + 5 % (cư trú), **mỗi phần làm tròn xuống riêng trên từng lần trả lãi**.                        |
| `taxInterest(gross, profile)`                                       | Lãi ¥3.000 → 459 + 150 = 609, ròng 2.391. Lãi ¥19 → 2 + 0 (không phải floor(19 × 20,315 %) = 3).                          |

## 2. Sản phẩm và đầu vào: `types.ts`

`DepositProduct`:

- `termMonths` (1–120) và `ratePpm`: kỳ hạn người dùng chọn.
- `compounding`: `none` / `monthly` / `semiannual` / `annual`. Đây là **nhịp tính kép, tách khỏi sự
  kiện trả lãi** (D15a-D). Ở mỗi nhịp, lãi trước thuế được nhập gốc (làm tròn xuống tới yên); thuế chỉ
  tính một lần ở đáo hạn, trên tổng lãi.
- `interimPayoutMonths` (chỉ khi `compounding = none`): trả lãi giữa kỳ mỗi N tháng. Mỗi lần trả đều
  khấu trừ thuế, và lãi ròng về không kỳ hạn.
- `onMaturity`: `rollover_principal_and_interest` / `rollover_principal` (lãi ròng về không kỳ hạn,
  vẫn tính vào tổng cuối) / `to_ordinary`. Lãi suất giữ nguyên qua các kỳ tái tục (D15a-F).
- `ordinaryRatePpm: RatePpm | null`: lãi không kỳ hạn; `null` = chưa nhập.
- `earlyWithdrawalRatePpm?`: lãi rút trước hạn. Nếu không có thì tạm dùng lãi không kỳ hạn, có nhãn
  (D15a-C). Thiếu cả hai thì rút sớm là "Chưa tính được".
- `interestBaseUnit?` (mặc định ¥1): số dư được làm tròn xuống bội số này trước khi tính lãi (D15a-A).
- `termRates?`: bảng kỳ hạn khác, chỉ dùng khi `autoFitTerm` bật.
- `PRODUCT_TEMPLATES`: ba mẫu sẵn (1 năm đơn; 3 năm kép nửa năm; 2 năm trả lãi giữa kỳ).

`SavingsInput = { startDate, horizonMonths (1–600), initialDeposit, monthlyDeposit, product, tax, autoFitTerm?, singleBookMode?, ordinaryReserve? }`.

- Ngày xem `end = addMonths(start, H)`. Góp ở tháng k = 0..H−1, ngày `addMonths(start, k)`, neo theo
  ngày gốc (31/01 → 28/02 → 31/03; 29/02 năm nhuận). Ngày đầu gộp tiền ban đầu và khoản góp thứ nhất.
- `ordinaryReserve`: số tiền (lấy từ khoản gửi ngày đầu) giữ lại ở không kỳ hạn. G06 dùng trường này.

## 3. Mô phỏng: `engine.ts`

`simulateStrategy(strategy, input) → StrategyResult`

| Chiến lược           | Cách tính                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `separate_books` (a) | Mỗi lần gửi mở một sổ, dùng kỳ người dùng chọn. Sổ đáo hạn trước ngày xem được xử lý theo `onMaturity`; sổ đáo hạn đúng ngày xem thì tiền khả dụng; sổ đáo hạn **sau** ngày xem thì `locked`. Khi bật `autoFitTerm`: chọn kỳ (chính + `termRates`) có đáo hạn ≤ ngày xem và lãi cao nhất (hòa thì lấy kỳ dài hơn); không kỳ nào vừa thì giữ kỳ chính. |
| `single_book` (b)    | Mặc định `common_end`: một sổ chung ngày kết thúc = ngày xem. Mỗi lần góp hưởng lãi từ ngày vào, tính theo tích số. Nhịp kép neo theo ngày đầu, thuế tính ở lần trả cuối. `per_contribution`: mỗi lần góp là một khoản có kỳ riêng (tính như (a)).                                                                                                    |
| `lump_sum` (c)       | Chỉ dùng tiền ban đầu, một sổ như (a). Khi có góp tháng thì đây là **mốc tham chiếu**, không được xếp hạng (D15a-G).                                                                                                                                                                                                                                  |
| `ordinary_only` (d)  | Mọi khoản ở không kỳ hạn.                                                                                                                                                                                                                                                                                                                             |

Tiền không kỳ hạn của mọi chiến lược nằm trong **một** tài khoản. Lãi tính theo tích số, trả mỗi 6
tháng tính từ ngày đầu và tại ngày xem, khấu trừ thuế mỗi lần, rồi ghi có lãi ròng (nhập gốc).

`StrategyResult` gồm:

- `totalPrincipal`.
- Hai cách định giá (D15a-C), mỗi cách có `grossInterest`, `tax`, `netInterest`, `finalTotal`, `yieldPpm`:
  - `atEnd`: rút hết vào ngày xem. Sổ khóa tính lãi đơn theo lãi rút sớm hoặc lãi không kỳ hạn; `null` nếu thiếu cả hai.
  - `holdToMaturity`: sổ khóa nhận đủ lãi ở ngày đáo hạn thật, có `lastMaturityDate`.
- `lockedPrincipal`, `taxByComponent`, `payments` (từng lần trả lãi tới ngày xem), `deposits`, `ordinaryLedger`, `ordinaryFinalBalance`, `allRatesZero`, `assumptions`, `issues`.
- `books`: mỗi sổ có id, nguồn gốc (`deposit` hoặc `rollover`), ngày mở, ngày đáo hạn, kỳ, lãi suất, gốc, lãi, số nhận, `toOrdinary`, `rolledOver`, `status` và `earlyBreak`.
- `months` (m = 0..H): trạng thái cuối ngày `addMonths(start, m)`. Gồm `deposited`, `cumulativePrincipal`, lãi, thuế, lãi ròng trong cửa sổ `(ngày trước, ngày này]`, `balance` (gốc + lãi ròng đã nhận), `withdrawableOnDate` và `maturedPayout`.

`withdrawableOn(result, d)` = L(d) = số dư không kỳ hạn cuối ngày `d` + số nhận của các sổ đáo hạn
đúng ngày `d`. `yieldPpm` là lợi suất theo dòng tiền có ngày (kiểu XIRR, ACT/365), làm tròn về
RatePpm; `null` nếu không có nghiệm. `bookInterest(...)` tính lãi của một khoản giữ đến đáo hạn.

Ví dụ tính tay đã có test:

- (c) ¥1.000.000, 0,3 %, 12 tháng: lãi 3.000, thuế 459 + 150, tổng 1.002.391, `yieldPpm` 239.
- (c) kép nửa năm 0,4 %, 36 tháng: lãi trước thuế các nhịp 1.983 + 2.020 + 2.002 + 2.028 + 1.999 + 2.036 = 12.068. Thuế 1.848 + 603. Tổng 1.009.617.
- (b) góp 3 lần ¥10.000, 1 %: tích số 1.800.000 yên·ngày → lãi 49, thuế 9, tổng 30.040.
- (a) sổ 3 tháng mở 31/01/2027 với ¥125.000: 89 ngày → lãi 91, thuế 17, tái tục 125.074 từ 30/04.

## 4. So sánh: `compare.ts`

`compareStrategies(input, { valuation = "at_end" | "hold_to_maturity" })` chạy cả bốn chiến lược trên
cùng dòng tiền và trả `ranked` (xếp theo tổng cuối giảm dần; hòa thì giữ thứ tự `STRATEGY_KEYS`). Mỗi
hàng có `diffFromBest` (≤ 0) và `diffFromOrdinary`. Ngoài ra trả `references` ((c) khi tổng gốc khác)
và `excluded`. Hàng bị loại khi không định giá được (`not_computable`), hoặc khi có tiền ở không kỳ hạn
mà chưa nhập lãi không kỳ hạn (`ordinary_rate_missing`).

## 5. Tính ngược: `solve.ts`

- `requiredMonthlyDeposit(target, horizonMonths, strategy, base, { valuation? })` (D15a-H) tìm mức góp:
  - Nếu `f(0) ≥ T` thì trả 0.
  - Chặn trên D3 bằng `maxP = floor((1e12 − ban đầu) / H)`.
  - Nghiệm tuyến tính: lấy `Q = ceil((T − f0)/H)` rồi nội suy `P₀`.
  - Nhảy gấp đôi quanh `P₀` để kẹp, rồi chia đôi.
  - Trả `monthlyDeposit`, `finalTotal` và `finalTotalBelow`. `finalTotalBelow` là f(P − 1) < T, tức bằng chứng P nhỏ nhất.
  - Các `status`: `found`, `reached_without_monthly`, `unreachable` ((c)), `out_of_range`, `not_computable`.
- `monthsToReach(target, monthly, strategy, base, { maxMonths = 600 })` duyệt H = 1, 2, … theo thứ tự,
  không giả định đơn điệu theo H. Chặn ở `ceil((T − ban đầu)/monthly)`, vì tổng cuối luôn ≥ tổng gốc.

**Vì sao điểm tìm được là nhỏ nhất toàn miền.** Khi gốc của một khoản tăng 1 yên:

- Lãi trước thuế tăng 0 hoặc 1 (với lãi suất hợp lý).
- Mỗi phần thuế tăng nhiều nhất 1. Vì vậy lãi ròng giảm nhiều nhất 1, và **gốc + lãi ròng không giảm**.

Ghép các nhịp và tái tục (đều là hàm không giảm) thì tổng cuối không giảm theo mức góp. Test quét gốc
0–30.000 qua vùng lãi gộp 19 → 20 (hai phần thuế cùng nhảy), và so kết quả với quét vét cạn.

## 6. Luật gợi ý: `rules.ts` (savings-rules.md, D15a)

Mỗi luật là một hàm thuần trả `SavingsSuggestion { code, severity, message, note?, data } | null`.
`evaluateSavingsRules(ctx)` gom theo thứ tự hiển thị:

1. Cảnh báo: G03 (kèm G06), G04, G05, G13.
2. Một gợi ý so sánh: G01, hoặc G02 nếu G01 không áp dụng.
3. Thông tin: G07, G08, G09, G10, G12, G14.

`comparisonThreshold(P) = max(¥200, ceil(P × 0,001))`.

| Luật | Hàm                                                         | Ví dụ đã test                                                            |
| ---- | ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| G01  | `ruleG01(rows, P, need?)`                                   | P 400.000, chênh 420 → hiện; 400 vẫn hiện; 399 không.                    |
| G02  | `ruleG02(rows, P, date, need?)`                             | 401.200 và 401.050 → "Chênh ¥150. … rút được ¥300.000 …"; hòa.           |
| G03  | `ruleG03(selected, rows, need, range)`                      | Cần 120.000, rút được 80.000 → thiếu ¥40.000.                            |
| G04  | `ruleG04(result)`                                           | Ngày xem 25/12/2027, một khoản 25/01/2028 và một đúng ngày → 1.          |
| G05  | `estimateEarlyWithdrawal(...)` + `ruleG05`                  | 2.391 so với 394 → chênh ¥1.997; có nhãn fallback; thiếu dữ liệu.        |
| G06  | `ruleG06(input, strategy, need)`                            | Đang có 80.000, cần 120.000 → giữ thêm ¥40.000 (tìm bằng mô phỏng).      |
| G07  | `ruleG07(result)`                                           | Hai mốc cách 120 ngày → hiện; 89 → không.                                |
| G08  | `ruleG08(items, today, 7)` + `maturityItems(result)`        | Hôm nay 13/12, đáo hạn 25/12 → còn 12 ngày, nhắc 18/12; 15 ngày → không. |
| G09  | `ruleG09(low, high, P)`                                     | 401.000 – 401.600 trên P 400.000.                                        |
| G10  | `ruleG10(deposits, final, start, end, inflationPpm)`        | 100.000 → 101.000, 2 % → sức mua 99.020, giảm ¥980.                      |
| G12  | `ruleG12(result)`                                           | Lãi 0 %; ¥100 @0,1 % một năm → lãi ¥0.                                   |
| G13  | `ruleG13({ target, horizonMonths, finalTotal, required? })` | 12 × 24.999 = 399.988 < 400.000; mức tối thiểu 25.000; vượt D3.          |
| G14  | `ruleG14(valuation, taxByComponent)`                        | Thuế ¥609 (459 + 150), ròng ¥2.391.                                      |

G11 (bảo hiểm tiền gửi theo tổ chức) để giai đoạn 2.

## Giả định giai đoạn 1 (ghi kèm kết quả)

- Lãi suất giữ nguyên qua các kỳ tái tục. Chưa có bảng lãi theo ngày hiệu lực.
- Rút trước hạn tính lãi đơn từ ngày mở. Lãi giữa kỳ đã trả không bị thu hồi. Chưa có bảng lãi rút
  sớm theo bậc thời gian.
- Ở (b) `common_end`, sổ dùng `product.ratePpm` cho tới ngày xem, bất kể `termMonths`.
- Tài khoản không kỳ hạn dùng đơn vị gốc ¥1 và trả lãi theo mốc 6 tháng từ ngày đầu (không theo
  tháng 2/8 của từng ngân hàng).
- Mức gửi tối thiểu và bước gửi để giai đoạn 2.
