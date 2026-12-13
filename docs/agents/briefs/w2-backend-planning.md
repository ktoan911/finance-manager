Backend Đợt 2 (A): định kỳ, lương thực nhận, lịch thẻ và kỳ sao kê, khớp kế hoạch, dự báo đầy đủ, mô phỏng mua

Phạm vi sở hữu: `src/server/{queries,actions}/{recurring,matching,cards,simulation}.ts`, `src/server/repo/{recurring,cards,simulation}*`, phần mở rộng của `getCashflow` và các builder VM dòng tiền, `src/domain/cashflow/**`.
Việc:
1. Luật định kỳ (hóa đơn, lương thực nhận): sinh occurrence vào `planned_items` idempotent theo occurrenceKey; sửa một lần, bỏ qua, sửa cả chuỗi có xem trước, tạm dừng, kết thúc.
2. Lịch thẻ có hiệu lực theo thời gian. Kỳ sao kê và nghĩa vụ theo D13.1, sinh lại kế hoạch trả theo D13.3. Ghi đè ngày trích, phân bổ trả thủ công, liên kết kế hoạch nhập tay.
3. `getMatchCandidates` gợi ý khớp kế hoạch với giao dịch (theo số tiền, ngày, tài khoản), dùng lại `matchPlannedItem`/`unmatchPlannedItem`.
4. Mở rộng `getCashflow`: khoản trả thẻ theo ngày trích, occurrence định kỳ, và **tiền giữ cho quỹ** (Σ `goal_hold` − `goal_release` từ `budget_movements`) đưa vào dự phòng của availableUntilPayday mà không tính hai lần (D7). Dự báo cuối ngày, mốc, điểm thấp nhất. Không tính trùng khoản mua và khoản trả thẻ.
5. `simulatePurchase` không ghi gì (dùng `simulatePurchase` thuần). `savePlannedPurchase` ghi khi người dùng xác nhận.
