/**
 * D56: hàng đợi ghi giao dịch khi mất mạng.
 *
 * Dữ liệu vẫn chỉ lưu trên Turso; máy chỉ giữ TẠM các lần "Lưu giao dịch" chưa gửi được (đi tàu
 * điện ngầm, mất sóng) rồi tự gửi lại khi có mạng. Mỗi khoản mang `idempotencyKey` của form nên gửi
 * lại bao nhiêu lần cũng chỉ ghi một lần. Gửi xong (thành công hoặc máy chủ từ chối hẳn) là xóa khỏi
 * máy.
 */
import type {
  CreateTransactionInput,
  CreateTransferInput,
  Result,
  TransactionResult,
} from "@/contracts";

const STORAGE_KEY = "so-tien:offline-queue:v1";
export const OFFLINE_QUEUE_EVENT = "so-tien:offline-queue";
const MAX_ITEMS = 100;

export type QueuedKind = "transaction" | "transfer";

export interface QueuedItem {
  id: string;
  kind: QueuedKind;
  input: CreateTransactionInput | CreateTransferInput;
  queuedAt: number;
  /** Lý do máy chủ từ chối ở lần gửi gần nhất (giữ lại để người dùng xem/sửa). */
  lastError?: string;
}

function read(): QueuedItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? (v as QueuedItem[]) : [];
  } catch {
    return [];
  }
}

function write(items: QueuedItem[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(-MAX_ITEMS)));
  } catch {
    // Bộ nhớ trình duyệt không dùng được: bỏ qua (form đã báo lỗi mạng).
  }
  window.dispatchEvent(new Event(OFFLINE_QUEUE_EVENT));
}

/** Chuỗi thô của hàng đợi (ổn định giữa các lần đọc, dùng cho `useSyncExternalStore`). */
export function queueSnapshot(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

export function parseSnapshot(raw: string): QueuedItem[] {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as QueuedItem[]) : [];
  } catch {
    return [];
  }
}

export function queuedItems(): QueuedItem[] {
  return typeof window === "undefined" ? [] : read();
}

export function enqueue(kind: QueuedKind, input: QueuedItem["input"]): void {
  const key = (input as { idempotencyKey?: string }).idempotencyKey ?? crypto.randomUUID();
  const items = read().filter((x) => x.id !== key);
  items.push({ id: key, kind, input, queuedAt: Date.now() });
  write(items);
}

export function removeQueued(id: string): void {
  write(read().filter((x) => x.id !== id));
}

/** Lỗi do mạng (không tới được máy chủ), khác với máy chủ trả lỗi. */
export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (error instanceof TypeError) return true;
  const msg = error instanceof Error ? error.message : String(error);
  return /fetch|network|load failed|connection/i.test(msg);
}

export const OFFLINE_RESULT = {
  ok: false as const,
  error: {
    code: "OFFLINE_QUEUED" as const,
    message: "Đang mất mạng: đã lưu tạm trên máy, có mạng sẽ tự gửi.",
  },
};

/** Bọc action tạo giao dịch: mất mạng thì đưa vào hàng đợi thay vì báo lỗi. */
export function withOfflineQueue<I extends QueuedItem["input"]>(
  kind: QueuedKind,
  action: (input: I) => Promise<Result<TransactionResult>>,
): (input: I) => Promise<Result<TransactionResult>> {
  return async (input) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      enqueue(kind, input);
      return OFFLINE_RESULT;
    }
    try {
      return await action(input);
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      enqueue(kind, input);
      return OFFLINE_RESULT;
    }
  };
}

/**
 * Gửi lần lượt các khoản đang chờ. Mạng lỗi giữa chừng thì dừng, giữ phần còn lại. Máy chủ từ chối
 * (sai dữ liệu, tài khoản đã lưu trữ…) thì giữ lại kèm lý do để người dùng tự xử lý.
 */
export async function flushQueue(actions: {
  createTransaction: (i: CreateTransactionInput) => Promise<Result<TransactionResult>>;
  createTransfer: (i: CreateTransferInput) => Promise<Result<TransactionResult>>;
}): Promise<{ sent: number; failed: number; remaining: number }> {
  let sent = 0;
  let failed = 0;
  for (const item of read()) {
    if (item.lastError) {
      failed++;
      continue;
    }
    try {
      const r =
        item.kind === "transfer"
          ? await actions.createTransfer(item.input as CreateTransferInput)
          : await actions.createTransaction(item.input as CreateTransactionInput);
      if (r.ok) {
        removeQueued(item.id);
        sent++;
      } else {
        write(read().map((x) => (x.id === item.id ? { ...x, lastError: r.error.message } : x)));
        failed++;
      }
    } catch (error) {
      if (isNetworkError(error)) break;
      write(
        read().map((x) =>
          x.id === item.id
            ? { ...x, lastError: error instanceof Error ? error.message : "Lỗi không rõ" }
            : x,
        ),
      );
      failed++;
    }
  }
  return { sent, failed, remaining: read().length };
}
