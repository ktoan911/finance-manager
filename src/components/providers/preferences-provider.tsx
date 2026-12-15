"use client";

/**
 * D34: tùy chọn giao diện lưu trên Turso. Layout nạp sẵn giá trị (`getPreferences`), client đọc ngay
 * trong lần vẽ đầu (không nháy), ghi thì cập nhật tại chỗ rồi gọi `setPreference` lên server. Ngoài
 * provider (trang chưa đăng nhập, test) dùng kho tạm trong bộ nhớ, không lưu.
 *
 * Lần đầu chạy: chuyển giá trị cũ còn trong localStorage/sessionStorage lên Turso rồi xóa bản local.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import type { Result } from "@/contracts";
import type { PreferenceKey, PreferencesVM, SetPreferenceInput } from "@/contracts/preferences";

type SaveFn = (input: SetPreferenceInput) => Promise<Result<{ saved: true }>>;

class PreferenceStore {
  private values: PreferencesVM;
  private listeners = new Set<() => void>();
  constructor(
    initial: PreferencesVM,
    private readonly save: SaveFn | null,
  ) {
    this.values = { ...initial };
  }
  get = (key: PreferenceKey): unknown => this.values[key];
  has = (key: PreferenceKey): boolean => this.values[key] !== undefined;
  set = (key: PreferenceKey, value: unknown): void => {
    this.values = { ...this.values, [key]: value ?? undefined };
    for (const l of this.listeners) l();
    if (this.save) void this.save({ key, value: value ?? null }).catch(() => undefined);
  };
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
}

const fallback = new PreferenceStore({}, null);
const PreferencesContext = createContext<PreferenceStore>(fallback);

/** Khóa cũ trên trình duyệt (trước D34). */
const LEGACY = {
  approxVnd: "so-tien:approx-vnd",
  quickAdd: "so-tien:quick-add:v1",
  dismissPrefix: "so-tien:dismiss:",
  chat: "so-tien:assistant:v1",
} as const;

function migrateLegacy(store: PreferenceStore) {
  try {
    const ls = window.localStorage;
    const take = (k: string) => {
      const raw = ls.getItem(k);
      if (raw !== null) ls.removeItem(k);
      return raw;
    };
    const approx = take(LEGACY.approxVnd);
    if (approx && !store.has("approx-vnd")) store.set("approx-vnd", JSON.parse(approx));
    const quick = take(LEGACY.quickAdd);
    if (quick && !store.has("quick-add")) store.set("quick-add", JSON.parse(quick));
    const dismissed: string[] = [];
    for (let i = ls.length - 1; i >= 0; i--) {
      const k = ls.key(i);
      if (k?.startsWith(LEGACY.dismissPrefix)) {
        if (ls.getItem(k) === "1") dismissed.push(k.slice(LEGACY.dismissPrefix.length));
        ls.removeItem(k);
      }
    }
    if (dismissed.length > 0) {
      const current = store.get("dismissed");
      const list = Array.isArray(current) ? (current as string[]) : [];
      store.set("dismissed", [...new Set([...list, ...dismissed])]);
    }
  } catch {
    // Trình duyệt chặn lưu trữ hoặc dữ liệu cũ hỏng: bỏ qua.
  }
  try {
    const ss = window.sessionStorage;
    const chat = ss.getItem(LEGACY.chat);
    if (chat !== null) ss.removeItem(LEGACY.chat);
    if (chat && !store.has("assistant-chat")) store.set("assistant-chat", JSON.parse(chat));
    ss.removeItem("so-tien:tiet-kiem:nhap");
  } catch {
    // bỏ qua
  }
}

export function PreferencesProvider({
  initial,
  save,
  children,
}: {
  initial: PreferencesVM;
  save: SaveFn;
  children: React.ReactNode;
}) {
  // Một kho cho cả phiên của layout; giá trị server chỉ dùng làm điểm bắt đầu.
  const [store] = useState(() => new PreferenceStore(initial, save));
  useEffect(() => migrateLegacy(store), [store]);
  return <PreferencesContext.Provider value={store}>{children}</PreferencesContext.Provider>;
}

/** Đọc và ghi một tùy chọn; đổi ở một chỗ thì mọi nơi dùng cùng khóa vẽ lại. */
export function usePreference(key: PreferenceKey): [unknown, (value: unknown) => void] {
  const store = useContext(PreferencesContext);
  const value = useSyncExternalStore(
    store.subscribe,
    () => store.get(key),
    () => store.get(key),
  );
  const set = useCallback((next: unknown) => store.set(key, next), [store, key]);
  return [value, set];
}

/** Đọc giá trị hiện tại không đăng ký vẽ lại (cho hàm khởi tạo state). */
export function usePreferenceStore(): Pick<PreferenceStore, "get" | "set"> {
  return useContext(PreferencesContext);
}
