"use server";
/** STUB frontend Đợt 2: kiểm Zod rồi trả `NOT_IMPLEMENTED` (backend thay khi tích hợp). */
import {
  err,
  type Result,
} from "@/contracts";
import {
  saveReflectionInputSchema,
  type KakeiboReflectionVM,
  type SaveReflectionInput,
} from "@/contracts/wave2";
import { parseInput } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";

export async function saveReflection(
  input: SaveReflectionInput,
): Promise<Result<KakeiboReflectionVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveReflectionInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", "Máy chủ chưa hỗ trợ thao tác này. Dữ liệu đang nhập vẫn còn.");
}
