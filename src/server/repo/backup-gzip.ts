/**
 * Nhận nội dung sao lưu ở dạng văn bản hoặc gzip+base64 (D17) và trả về văn bản JSON đã giải nén.
 * Chống bom nén: giải nén dừng khi vượt 50 MB. Hash (`previewHash`) luôn tính trên nội dung đã giải nén.
 */
import { gunzip, gzip } from "node:zlib";
import { promisify } from "node:util";
import { AppError } from "@/contracts/result";
import { MAX_RESTORE_DECOMPRESSED_BYTES, MAX_RESTORE_WIRE_BYTES } from "@/contracts/wave3/backup";

const gunzipAsync = promisify(gunzip);
const gzipAsync = promisify(gzip);
const BASE64 = /^[A-Za-z0-9+/\s]*={0,2}\s*$/;

const mb = (n: number) => Math.floor(n / 1024 / 1024);

export const wireTooLargeError = () =>
  new AppError(
    "VALIDATION",
    `Tệp sao lưu nén vẫn quá lớn để gửi (tối đa ${mb(MAX_RESTORE_WIRE_BYTES)} MB trên đường truyền, khoảng 3 MB gzip). Hãy xóa bớt dữ liệu cũ hoặc khôi phục từng phần.`,
  );

/** Nén gzip (dùng khi tải về `.json.gz` và trong test). */
export async function gzipText(text: string): Promise<Buffer> {
  return gzipAsync(Buffer.from(text, "utf8"));
}

export interface RestoreContentInput {
  content?: string | undefined;
  contentGzipBase64?: string | undefined;
}

export async function resolveRestoreContent(input: RestoreContentInput): Promise<string> {
  if (input.contentGzipBase64 !== undefined) {
    const b64 = input.contentGzipBase64;
    if (b64.length > MAX_RESTORE_WIRE_BYTES) throw wireTooLargeError();
    if (!BASE64.test(b64)) {
      throw new AppError(
        "VALIDATION",
        "Không đọc được tệp nén: dữ liệu không đúng định dạng base64.",
      );
    }
    const bytes = Buffer.from(b64, "base64");
    if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
      throw new AppError("VALIDATION", "Không phải tệp .json.gz hợp lệ.");
    }
    try {
      const out = await gunzipAsync(bytes, { maxOutputLength: MAX_RESTORE_DECOMPRESSED_BYTES });
      return out.toString("utf8");
    } catch (error) {
      if (
        (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ||
        error instanceof RangeError
      ) {
        throw new AppError(
          "VALIDATION",
          `Tệp giải nén vượt giới hạn ${mb(MAX_RESTORE_DECOMPRESSED_BYTES)} MB nên bị từ chối.`,
        );
      }
      throw new AppError("VALIDATION", "Không giải nén được tệp .json.gz. Tệp có thể bị hỏng.");
    }
  }
  const content = input.content ?? "";
  if (content.length > MAX_RESTORE_WIRE_BYTES) {
    throw new AppError(
      "VALIDATION",
      `Tệp .json lớn hơn ${mb(MAX_RESTORE_WIRE_BYTES)} MB. Hãy nén gzip (.json.gz) rồi gửi lại.`,
    );
  }
  return content;
}
