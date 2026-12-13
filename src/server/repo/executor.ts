/**
 * Hạ tầng truy cập dữ liệu dùng chung cho repo.
 *
 * - `Executor`: `Db` hoặc transaction Drizzle; hàm repo cấp thấp nhận `Executor` để chạy được
 *   cả trong lẫn ngoài transaction.
 * - `withWriteTransaction`: mọi thao tác ghi nhiều bản ghi đi qua đây (D5/D6, nguyên tử).
 *   libSQL local mở một kết nối riêng cho mỗi transaction và trả `SQLITE_BUSY` ngay khi hai
 *   transaction ghi chồng nhau, nên trong một tiến trình ta xếp hàng các transaction ghi theo
 *   client; giữa các tiến trình (hoặc Turso trả busy) thì thử lại có giãn cách.
 *   Idempotency KHÔNG dựa vào việc xếp hàng này mà dựa vào ràng buộc UNIQUE.
 *
 * Không import `server-only` để script seed (tsx) và test dùng được; code ứng dụng lấy `Db`
 * qua `getDb()` (server-only).
 */
import type { ResultSet } from "@libsql/client";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { AppError } from "@/contracts/result";
import type { Db, DbSchema } from "@/db/create-client";

export type Executor = BaseSQLiteDatabase<"async", ResultSet, DbSchema>;

const queues = new WeakMap<object, Promise<unknown>>();

function errorCode(error: unknown): string | undefined {
  let e: unknown = error;
  for (let depth = 0; depth < 5 && e && typeof e === "object"; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && code.startsWith("SQLITE")) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

function errorText(error: unknown): string {
  const parts: string[] = [];
  let e: unknown = error;
  for (let depth = 0; depth < 5 && e; depth++) {
    if (e instanceof Error) parts.push(e.message);
    e = e && typeof e === "object" ? (e as { cause?: unknown }).cause : undefined;
  }
  return parts.join(" | ");
}

export function isBusyError(error: unknown): boolean {
  const code = errorCode(error);
  return (
    code === "SQLITE_BUSY" ||
    code === "SQLITE_LOCKED" ||
    /database is locked|SQLITE_BUSY/i.test(errorText(error))
  );
}

/** Vi phạm UNIQUE/PRIMARY KEY (để đổi thành lỗi CONFLICT có thông điệp tiếng Việt). */
export function isUniqueViolation(error: unknown): boolean {
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i.test(
    errorText(error),
  );
}

/** Vi phạm khóa ngoại (ví dụ xóa cứng bản ghi còn được tham chiếu). */
export function isForeignKeyViolation(error: unknown): boolean {
  return /FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(errorText(error));
}

export interface WriteTransactionOptions {
  /** Số lần thử lại khi DB bận (mặc định 8). */
  retries?: number;
}

/**
 * 14 lần thử, giãn cách 10 → 250 ms ⇒ tổng chờ ≈ 3 giây. Không dùng `PRAGMA busy_timeout`: với
 * libSQL local các câu lệnh chạy đồng bộ trên luồng JS, nên chờ khóa của một client KHÁC trong
 * cùng tiến trình sẽ chặn luôn client đang giữ khóa (tự kẹt tới hết timeout).
 */
const DEFAULT_RETRIES = 14;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Chạy `fn` trong một transaction ghi. Lỗi bất kỳ ⇒ rollback toàn bộ. Không lồng gọi hàm này
 * với cùng `db` bên trong `fn` (sẽ chờ chính nó); bên trong hãy dùng `tx` được truyền vào.
 */
export async function withWriteTransaction<T>(
  db: Db,
  fn: (tx: Executor) => Promise<T>,
  options: WriteTransactionOptions = {},
): Promise<T> {
  const key = db.$client as object;
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous
    .catch(() => undefined)
    .then(() => runWithRetry(db, fn, options.retries ?? DEFAULT_RETRIES));
  queues.set(
    key,
    run.catch(() => undefined),
  );
  return run;
}

async function runWithRetry<T>(
  db: Db,
  fn: (tx: Executor) => Promise<T>,
  retries: number,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(async (tx) => fn(tx as unknown as Executor));
    } catch (error) {
      if (!isBusyError(error)) throw error;
      if (attempt >= retries) {
        // BE-8: hết lượt chờ (≈ 3 giây) vẫn bận → mã có nghĩa thay vì INTERNAL.
        throw new AppError("CONFLICT", "Dữ liệu đang bận, vui lòng thử lại sau giây lát.");
      }
      // libSQL local: một `BEGIN IMMEDIATE` thất bại vì bận để lại kết nối trong pool ở trạng thái
      // không COMMIT được nữa ("SQL statements in progress"). Mở lại các kết nối trước khi thử lại.
      // An toàn vì hàng đợi ở trên bảo đảm không còn transaction ghi nào khác của client này đang mở.
      if (db.$client.protocol === "file") await db.$client.reconnect();
      await sleep(Math.min(250, 10 * 2 ** attempt) + Math.floor(Math.random() * 10));
    }
  }
}
