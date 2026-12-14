import "server-only";
import type { AssistantFormLink, AssistantProposal, ProposalKind } from "@/contracts/assistant";
import type { AccountRef, CategoryRef, GoalRef, LocalDate } from "@/contracts";
import type { Currency } from "@/domain/money";

/** Ngữ cảnh mỗi lượt hỏi: danh mục tham chiếu để AI dùng đúng id và để mô tả đề xuất. */
export interface AssistantContext {
  today: LocalDate;
  currency: Currency;
  moneyEpoch: number;
  accounts: AccountRef[];
  categories: CategoryRef[];
  goals: GoalRef[];
}

/** Lỗi do đối số AI đưa (sai id, thiếu trường…): trả lại cho AI để nó sửa, không phải lỗi hệ thống. */
export class ToolArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolArgumentError";
  }
}

interface ToolBase {
  name: string;
  description: string;
  /** JSON Schema các đối số. */
  parameters: Record<string, unknown>;
}

export interface ReadTool extends ToolBase {
  kind: "read";
  run(args: Record<string, unknown>, ctx: AssistantContext): Promise<unknown>;
}

export type ProposeFn = (
  args: Record<string, unknown>,
  ctx: AssistantContext,
) => Promise<Omit<AssistantProposal, "id">>;

/**
 * Công cụ ghi gộp (D24a): một công cụ cho một nhóm thực thể, đối số `action` chọn thao tác.
 * Mỗi action ánh xạ về đúng một `ProposalKind` và kiểm đối số bằng schema Zod của action đích.
 */
export interface WriteTool extends ToolBase {
  kind: "write";
  actions: Record<string, { proposalKind: ProposalKind; propose: ProposeFn }>;
  /** Action dùng khi model bỏ trống `action` (công cụ nhiều action, giữ tương thích). */
  defaultAction?: string;
}

/** UX #14: công cụ dựng thẻ "Mở form điền sẵn" (không ghi gì). */
export interface FormTool extends ToolBase {
  kind: "form";
  build(
    args: Record<string, unknown>,
    ctx: AssistantContext,
  ): Promise<Omit<AssistantFormLink, "id">>;
}

export type AssistantTool = ReadTool | WriteTool | FormTool;
