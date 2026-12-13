-- D6a: hạn mức mặc định cho danh mục chi.
-- Viết tay: bản drizzle-kit sinh ra (tạo lại bảng) SELECT cả cột mới từ bảng cũ nên chạy lỗi.
ALTER TABLE `categories` ADD `default_limit` integer CONSTRAINT "categories_default_limit" CHECK("default_limit" IS NULL OR ("default_limit" >= 0 AND abs("default_limit") <= 1000000000000 AND "kind" = 'expense'));
