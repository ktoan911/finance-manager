-- D67: khoản chi định kỳ tự ghi khi đến hạn theo mặc định. Bật cho lịch đang chạy có danh mục,
-- tính các lần từ 2027-01-01 (không ghi bù các tháng trước).
UPDATE `recurring_rules` SET `auto_record_since` = '2027-01-01' WHERE `direction` = 'out' AND `category_id` IS NOT NULL AND `archived_at` IS NULL AND `auto_record_since` IS NULL;
