/** Khung đăng ký migrator: mỗi migrator nâng `data` từ phiên bản `from` lên `to` (thuần, không IO). */
import type { BackupData } from "./envelope";

export interface BackupMigrator {
  from: number;
  /** Phải lớn hơn `from`. Thường là `from + 1`. */
  to: number;
  description?: string;
  migrate(data: BackupData): BackupData;
}

export interface MigrationStep {
  from: number;
  to: number;
  description?: string;
}

export class MigratorRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigratorRegistryError";
  }
}

export interface MigratorRegistry {
  readonly migrators: readonly BackupMigrator[];
  /** Phiên bản thấp nhất có thể nâng được (nhỏ nhất trong `from`), hoặc `current` nếu không có migrator. */
  oldestSupported(current: number): number;
  /** Chuỗi bước từ `from` lên `to`, hoặc `null` nếu không có đường đi. */
  plan(from: number, to: number): BackupMigrator[] | null;
}

export function createMigratorRegistry(
  migrators: readonly BackupMigrator[] = [],
): MigratorRegistry {
  const byFrom = new Map<number, BackupMigrator>();
  for (const m of migrators) {
    if (!Number.isInteger(m.from) || !Number.isInteger(m.to) || m.from < 1 || m.to <= m.from) {
      throw new MigratorRegistryError(
        `Migrator ${m.from}→${m.to} không hợp lệ (cần to > from ≥ 1).`,
      );
    }
    if (byFrom.has(m.from))
      throw new MigratorRegistryError(`Có hai migrator cùng bắt đầu từ phiên bản ${m.from}.`);
    byFrom.set(m.from, m);
  }
  const plan = (from: number, to: number): BackupMigrator[] | null => {
    if (from === to) return [];
    if (from > to) return null;
    const chain: BackupMigrator[] = [];
    let v = from;
    while (v < to) {
      const step = byFrom.get(v);
      if (!step || step.to > to) return null;
      chain.push(step);
      v = step.to;
    }
    return chain;
  };
  return {
    migrators,
    oldestSupported(current) {
      let oldest = current;
      for (const start of byFrom.keys()) {
        if (start < oldest && plan(start, current)) oldest = start;
      }
      return oldest;
    },
    plan,
  };
}

/** Chạy chuỗi migrator; mỗi bước nhận bản sao sâu nên không làm hỏng dữ liệu gốc khi lỗi. */
export function runMigrations(data: BackupData, chain: readonly BackupMigrator[]): BackupData {
  let current = data;
  for (const step of chain) {
    current = step.migrate(structuredClone(current));
  }
  return current;
}
