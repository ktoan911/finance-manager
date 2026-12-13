/**
 * Dữ liệu nền tối thiểu cho test nghiệp vụ (hư cấu): 4 tài khoản, danh mục chi/thu,
 * ngày lương 25. Tất cả ghi qua repo trong transaction như code thật.
 */
import type { Db } from "@/db/create-client";
import type { LocalDate } from "@/domain/dates";
import { accountsRepo, categoriesRepo, settingsRepo, withWriteTransaction } from "@/server/repo";

export interface World {
  accounts: { cash: string; bank: string; pasmo: string; card: string };
  categories: {
    dining: string;
    shopping: string;
    train: string;
    grocery: string;
    rent: string;
    fees: string;
    salary: string;
  };
}

export async function buildWorld(db: Db, opts: { openingDate?: LocalDate } = {}): Promise<World> {
  const openingDate = opts.openingDate ?? ("2026-10-01" as LocalDate);
  return withWriteTransaction(db, async (tx) => {
    await settingsRepo.getSettings(tx);
    const acc = async (
      name: string,
      type: "cash" | "bank" | "ewallet" | "credit_card",
      openingBalance: number,
    ) => (await accountsRepo.createAccount(tx, { name, type, openingBalance, openingDate })).id;
    const accounts = {
      cash: await acc("Tiền mặt", "cash", 20_000),
      bank: await acc("Ngân hàng chính", "bank", 300_000),
      pasmo: await acc("PASMO", "ewallet", 0),
      card: await acc("Thẻ tín dụng", "credit_card", 0),
    };
    const exp = async (
      name: string,
      defaultLimit: number | null,
      sortOrder: number,
      group: "fixed" | "essential" | "flexible" = "flexible",
    ) =>
      (
        await categoriesRepo.createCategory(tx, {
          name,
          kind: "expense",
          spendingGroup: group,
          defaultLimit,
          sortOrder,
        })
      ).id;
    const categories = {
      rent: await exp("Tiền nhà", 80_000, 1, "fixed"),
      dining: await exp("Ăn ngoài", 30_000, 2),
      grocery: await exp("Siêu thị", 40_000, 3, "essential"),
      train: await exp("Tàu điện", 8_000, 4, "essential"),
      shopping: await exp("Mua sắm", 10_000, 5),
      fees: await exp("Phí ngân hàng", null, 6, "essential"),
      salary: (await categoriesRepo.createCategory(tx, { name: "Thu nhập", kind: "income" })).id,
    };
    return { accounts, categories };
  });
}

/** Khóa idempotency mới (UUID như client tạo). */
export const newKey = () => crypto.randomUUID();
