/**
 * Schema biến môi trường (D9). File này thuần (không `server-only`) để script CLI và test dùng được;
 * code ứng dụng phải đọc env qua `src/server/env.ts`.
 * Không biến nào ở đây được mang tiền tố `NEXT_PUBLIC_`.
 */
import { z } from "zod";

export const DEFAULT_LOCAL_DATABASE_URL = "file:./.data/dev.db";
/**
 * D24a/D24b: trợ lý AI chỉ dùng Cloudflare Workers AI (gói Free 10.000 neurons/ngày). Mặc định cấu
 * hình chung `AI_*` cho gói miễn phí; gói trả phí thì nâng lên.
 */
export const DEFAULT_AI_INPUT_TOKEN_BUDGET = 6_800;
/** D61: khi dùng DeepInfra (trả theo token). */
export const DEEPINFRA_INPUT_TOKEN_BUDGET = 12_000;
export const DEFAULT_AI_MAX_COMPLETION_TOKENS = 900;
export const DEFAULT_AI_MAX_WAIT_SECONDS = 60;
export const AI_REASONING_EFFORTS = ["none", "low", "medium", "high", "default"] as const;
export const DEFAULT_AI_REASONING_EFFORT = "low";
export const DEFAULT_CLOUDFLARE_AI_MODEL = "@cf/qwen/qwen3.8-27b";
export const DEFAULT_DEEPINFRA_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1214";
export const DEFAULT_DEEPINFRA_REASONING_EFFORT = "medium";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

export const databaseEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** Local mặc định `file:./.data/dev.db`; production là URL Turso `libsql://…`. */
  TURSO_DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  /** Để trống khi dùng file local. */
  TURSO_AUTH_TOKEN: optionalString,
});

export type DatabaseEnv = {
  NODE_ENV: "development" | "test" | "production";
  TURSO_DATABASE_URL: string;
  TURSO_AUTH_TOKEN: string | undefined;
};

/** Đọc cấu hình DB. Ở production bắt buộc có `TURSO_DATABASE_URL`. */
export function parseDatabaseEnv(source: Record<string, string | undefined>): DatabaseEnv {
  const parsed = databaseEnvSchema.parse(source);
  if (!parsed.TURSO_DATABASE_URL && parsed.NODE_ENV === "production") {
    throw new Error("Thiếu TURSO_DATABASE_URL ở production");
  }
  return {
    NODE_ENV: parsed.NODE_ENV,
    TURSO_DATABASE_URL: parsed.TURSO_DATABASE_URL ?? DEFAULT_LOCAL_DATABASE_URL,
    TURSO_AUTH_TOKEN: parsed.TURSO_AUTH_TOKEN,
  };
}

const intWithDefault = (min: number, max: number, fallback: number) =>
  z.preprocess(emptyToUndefined, z.coerce.number().int().min(min).max(max).default(fallback));

const flag = z.preprocess(emptyToUndefined, z.enum(["0", "1"]).default("0"));

export const serverEnvSchema = databaseEnvSchema
  .extend({
    BETTER_AUTH_SECRET: z.preprocess(emptyToUndefined, z.string().min(32).optional()),
    BETTER_AUTH_URL: z.preprocess(emptyToUndefined, z.url().optional()),
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    /** D8: email chủ sở hữu duy nhất được đăng nhập (so khớp không phân biệt hoa thường). */
    OWNER_EMAIL: z.preprocess(
      emptyToUndefined,
      z.email().transform((v) => v.trim().toLowerCase()),
    ),
    /** D8: đăng nhập dev, chỉ hợp lệ khi NODE_ENV !== 'production'. */
    AUTH_DEV_LOGIN: flag,
    /**
     * Chỉ dev/test: cố định "bây giờ" (ISO 8601) cho stub, e2e và ảnh chụp màn hình.
     * Bị cấm ở production.
     */
    APP_FIXED_NOW: z.preprocess(emptyToUndefined, z.iso.datetime({ offset: true }).optional()),
    /** D24e: API key DeepInfra. Có thì DeepInfra là nhà cung cấp chính, Cloudflare làm dự phòng. */
    DEEPINFRA_API_KEY: optionalString,
    DEEPINFRA_MODEL: z.preprocess(emptyToUndefined, z.string().default(DEFAULT_DEEPINFRA_MODEL)),
    /** D24f: mức suy nghĩ tối thiểu của DeepInfra cho mọi việc AI (none tắt hẳn). */
    DEEPINFRA_REASONING_EFFORT: z.preprocess(
      emptyToUndefined,
      z.enum(AI_REASONING_EFFORTS).default(DEFAULT_DEEPINFRA_REASONING_EFFORT),
    ),
    /** D24b: Account ID Cloudflare (Workers AI). */
    CLOUDFLARE_ACCOUNT_ID: optionalString,
    /** D24b: API token Workers AI (quyền Workers AI Read + Edit). Chỉ ở server. */
    CLOUDFLARE_AI_API_TOKEN: optionalString,
    CLOUDFLARE_AI_MODEL: z.preprocess(
      emptyToUndefined,
      z.string().default(DEFAULT_CLOUDFLARE_AI_MODEL),
    ),
    /**
     * D24d: id AI Gateway đặt "Workers AI billing = Unified billing". Có thì hết lượt free trong
     * ngày mới trừ credit nạp trước; bỏ trống = chỉ dùng lượt free.
     */
    CLOUDFLARE_AI_GATEWAY_ID: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9_]+(?:-[a-z0-9_]+)*$/, "Id gateway chỉ gồm chữ thường, số, - và _")
        .max(64)
        .optional(),
    ),
    /** D36: Vercel Cron gửi `Authorization: Bearer <CRON_SECRET>`; bỏ trống = cron bị từ chối. */
    CRON_SECRET: z.preprocess(emptyToUndefined, z.string().min(16).optional()),
    /** D60: khóa app quản lý gửi tới /api/agent (Bearer). Đổi khóa = thu hồi; bỏ trống = đóng cửa. */
    HUB_API_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(32).optional()),
    /** D24a/D24b: trần token đầu vào ước tính của MỘT request; vượt thì cắt lịch sử/kết quả cũ. */
    /** Bỏ trống = theo nhà cung cấp (`aiSettings`). */
    AI_INPUT_TOKEN_BUDGET: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(2_000).max(1_000_000).optional(),
    ),
    /** `max_completion_tokens` mỗi request (token ra tính neurons đắt gấp ~7 token vào). */
    AI_MAX_COMPLETION_TOKENS: intWithDefault(128, 32_768, DEFAULT_AI_MAX_COMPLETION_TOKENS),
    /** Tổng thời gian (giây) được chờ khi Workers AI tạm hết chỗ trong một lượt hỏi. */
    AI_MAX_WAIT_SECONDS: intWithDefault(0, 90, DEFAULT_AI_MAX_WAIT_SECONDS),
    /** Mức suy nghĩ cho vòng trợ lý; đọc hóa đơn và diễn giải tháng luôn "none". */
    AI_REASONING_EFFORT: z.preprocess(
      emptyToUndefined,
      z.enum(AI_REASONING_EFFORTS).default(DEFAULT_AI_REASONING_EFFORT),
    ),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;
    const required = [
      "TURSO_DATABASE_URL",
      "BETTER_AUTH_SECRET",
      "BETTER_AUTH_URL",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
    ] as const;
    for (const key of required) {
      if (!env[key]) {
        ctx.addIssue({ code: "custom", path: [key], message: `${key} bắt buộc ở production` });
      }
    }
    if (env.AUTH_DEV_LOGIN === "1") {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_DEV_LOGIN"],
        message: "AUTH_DEV_LOGIN=1 bị cấm ở production (D8)",
      });
    }
    if (env.APP_FIXED_NOW) {
      ctx.addIssue({
        code: "custom",
        path: ["APP_FIXED_NOW"],
        message: "APP_FIXED_NOW bị cấm ở production",
      });
    }
  });

export type ServerEnv = Omit<z.output<typeof serverEnvSchema>, "TURSO_DATABASE_URL"> & {
  TURSO_DATABASE_URL: string;
};

/** Parse toàn bộ env server; ném lỗi liệt kê biến sai (không in giá trị). */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `- ${i.path.join(".") || "(env)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Biến môi trường không hợp lệ:\n${details}`);
  }
  return {
    ...result.data,
    TURSO_DATABASE_URL: result.data.TURSO_DATABASE_URL ?? DEFAULT_LOCAL_DATABASE_URL,
  };
}
