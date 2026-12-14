/**
 * Schema biến môi trường (D9). File này thuần (không `server-only`) để script CLI và test dùng được;
 * code ứng dụng phải đọc env qua `src/server/env.ts`.
 * Không biến nào ở đây được mang tiền tố `NEXT_PUBLIC_`.
 */
import { z } from "zod";

export const DEFAULT_LOCAL_DATABASE_URL = "file:./.data/dev.db";
export const DEFAULT_GROQ_MODEL = "qwen/qwen3.8-27b";
/**
 * D24a: mặc định cho gói Groq miễn phí (đo thật: 7.000 token đầu vào/phút, 1.000 token đầu ra/phút).
 * Gói trả phí thì nâng lên qua env.
 */
export const DEFAULT_GROQ_INPUT_TOKEN_BUDGET = 6_000;
export const DEFAULT_GROQ_MAX_COMPLETION_TOKENS = 900;
export const DEFAULT_GROQ_MAX_WAIT_SECONDS = 60;
/** D24a đợt 2: mức suy nghĩ của model (token suy nghĩ tính vào giới hạn đầu ra/phút). */
export const GROQ_REASONING_EFFORTS = ["none", "low", "medium", "high", "default"] as const;
export const DEFAULT_GROQ_REASONING_EFFORT = "low";
/** D24b: Cloudflare Workers AI (gói Free 10.000 neurons/ngày). */
export const AI_PROVIDERS = ["groq", "cloudflare"] as const;
export const DEFAULT_CLOUDFLARE_AI_MODEL = "@cf/qwen/qwen3.8-27b";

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
    /** Trợ lý AI (Groq). Để trống = tắt trợ lý; không bao giờ gửi xuống trình duyệt. */
    GROQ_API_KEY: optionalString,
    /** Model Groq cho trợ lý (cần hỗ trợ gọi công cụ và đọc ảnh). */
    GROQ_MODEL: z.preprocess(emptyToUndefined, z.string().default(DEFAULT_GROQ_MODEL)),
    /** D24a: trần token đầu vào ước tính của MỘT request Groq; vượt thì cắt lịch sử/kết quả cũ. */
    GROQ_INPUT_TOKEN_BUDGET: intWithDefault(2_000, 1_000_000, DEFAULT_GROQ_INPUT_TOKEN_BUDGET),
    /** D24a: `max_completion_tokens` mỗi request (gói miễn phí giới hạn 1.000 token đầu ra/phút). */
    GROQ_MAX_COMPLETION_TOKENS: intWithDefault(128, 32_768, DEFAULT_GROQ_MAX_COMPLETION_TOKENS),
    /** D24a: tổng thời gian (giây) được chờ giới hạn theo phút của Groq trong một lượt hỏi. */
    GROQ_MAX_WAIT_SECONDS: intWithDefault(0, 90, DEFAULT_GROQ_MAX_WAIT_SECONDS),
    /** D24a: `reasoning_effort` cho vòng trợ lý; đọc hóa đơn luôn dùng "none". */
    GROQ_REASONING_EFFORT: z.preprocess(
      emptyToUndefined,
      z.enum(GROQ_REASONING_EFFORTS).default(DEFAULT_GROQ_REASONING_EFFORT),
    ),
    /**
     * D24b: nhà cung cấp AI. Bỏ trống = Cloudflare nếu có đủ `CLOUDFLARE_ACCOUNT_ID` và
     * `CLOUDFLARE_AI_API_TOKEN`, không thì Groq nếu có `GROQ_API_KEY`.
     */
    AI_PROVIDER: z.preprocess(emptyToUndefined, z.enum(AI_PROVIDERS).optional()),
    /** D24b: Account ID Cloudflare (Workers AI). */
    CLOUDFLARE_ACCOUNT_ID: optionalString,
    /** D24b: API token Workers AI (quyền Workers AI Read + Edit). Chỉ ở server. */
    CLOUDFLARE_AI_API_TOKEN: optionalString,
    CLOUDFLARE_AI_MODEL: z.preprocess(
      emptyToUndefined,
      z.string().default(DEFAULT_CLOUDFLARE_AI_MODEL),
    ),
    /**
     * D24b: cấu hình chung cho mọi nhà cung cấp; bỏ trống thì dùng biến `GROQ_*` cùng tên (giữ tương
     * thích D24a), rồi mặc định.
     */
    AI_INPUT_TOKEN_BUDGET: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(2_000).max(1_000_000).optional(),
    ),
    AI_MAX_COMPLETION_TOKENS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(128).max(32_768).optional(),
    ),
    AI_MAX_WAIT_SECONDS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(90).optional(),
    ),
    AI_REASONING_EFFORT: z.preprocess(emptyToUndefined, z.enum(GROQ_REASONING_EFFORTS).optional()),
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
