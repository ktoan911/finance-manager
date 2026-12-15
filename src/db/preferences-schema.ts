/**
 * D34: tùy chọn giao diện của chủ sổ lưu trên Turso thay cho localStorage/sessionStorage (chủ dự án:
 * "tất cả data đẩy hết lên Turso, không có gì lưu local"). Một dòng cho mỗi khóa, giá trị JSON.
 * Không thuộc dữ liệu nghiệp vụ: không nằm trong sao lưu, không bị "Đặt lại về ban đầu" xóa.
 */
import { check, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { jsonCheck, textCheck, updatedAtColumn } from "./sql-checks";

export const appPreferences = sqliteTable(
  "app_preferences",
  {
    key: text("key").primaryKey(),
    value: text("value").notNull(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("app_preferences_key", textCheck(t.key, 40)),
    check("app_preferences_value", jsonCheck(t.value)),
  ],
);

export const PREFERENCES_TABLE_NAMES = ["app_preferences"] as const;
export type AppPreferenceRow = typeof appPreferences.$inferSelect;
