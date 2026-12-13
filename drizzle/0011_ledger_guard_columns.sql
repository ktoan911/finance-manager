-- R6-4 (D18): khi `ledger_reset_guard` mở (đổi đơn vị tiền, cùng một transaction), sổ cái chỉ-thêm
-- chỉ được UPDATE các cột TIỀN. Mọi cột khác (loại, phía kỳ/danh mục/quỹ, khóa, liên kết đảo, lý do,
-- thời điểm) vẫn bị chặn như khi guard đóng. Xóa (reset/khôi phục) giữ nguyên quy tắc cũ.
DROP TRIGGER IF EXISTS `budget_movements_no_update`;--> statement-breakpoint
CREATE TRIGGER `budget_movements_no_update` BEFORE UPDATE ON `budget_movements`
WHEN NOT EXISTS (SELECT 1 FROM `ledger_reset_guard`)
  OR NEW.`id` IS NOT OLD.`id`
  OR NEW.`kind` IS NOT OLD.`kind`
  OR NEW.`from_period_id` IS NOT OLD.`from_period_id`
  OR NEW.`from_category_id` IS NOT OLD.`from_category_id`
  OR NEW.`to_period_id` IS NOT OLD.`to_period_id`
  OR NEW.`to_category_id` IS NOT OLD.`to_category_id`
  OR NEW.`to_goal_id` IS NOT OLD.`to_goal_id`
  OR NEW.`from_goal_id` IS NOT OLD.`from_goal_id`
  OR NEW.`reason` IS NOT OLD.`reason`
  OR NEW.`idempotency_key` IS NOT OLD.`idempotency_key`
  OR NEW.`reverses_movement_id` IS NOT OLD.`reverses_movement_id`
  OR NEW.`created_at` IS NOT OLD.`created_at`
BEGIN SELECT RAISE(ABORT, 'budget_movements is append-only'); END;--> statement-breakpoint
DROP TRIGGER IF EXISTS `period_snapshots_no_update`;--> statement-breakpoint
CREATE TRIGGER `period_snapshots_no_update` BEFORE UPDATE ON `period_snapshots`
WHEN NOT EXISTS (SELECT 1 FROM `ledger_reset_guard`)
  OR NEW.`id` IS NOT OLD.`id`
  OR NEW.`period_id` IS NOT OLD.`period_id`
  OR NEW.`category_id` IS NOT OLD.`category_id`
  OR NEW.`created_at` IS NOT OLD.`created_at`
BEGIN SELECT RAISE(ABORT, 'period_snapshots is append-only'); END;
