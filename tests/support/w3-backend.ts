/** Tiện ích cho test backend Đợt 3 (nhập CSV, quy tắc, cảnh báo, đối soát). */
import { createHash } from "node:crypto";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";

export const b64 = (text: string | Uint8Array): string =>
  Buffer.from(typeof text === "string" ? new TextEncoder().encode(text) : text).toString("base64");

export const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** Tài khoản trống, số dư đầu 100.000 từ 2026-01-01. */
export async function insertBlankAccount(db: Db, id = "acc_t", opening = 100_000) {
  await db.insert(s.accounts).values({
    id,
    name: `Tài khoản ${id}`,
    type: "bank",
    openingBalance: opening,
    openingDate: "2026-01-01",
    includeInCashflow: true,
  });
  return id;
}

export const HEADER = "date,memo,out,in,balance,id";
export const csv = (...rows: string[]): string => [HEADER, ...rows].join("\n") + "\n";
