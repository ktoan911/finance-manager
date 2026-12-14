/**
 * Thu nhỏ ảnh hóa đơn ngay trong trình duyệt trước khi gửi cho trợ lý (JPEG).
 *
 * D24a: số token ảnh của model tỷ lệ với SỐ ĐIỂM ẢNH, không phải cạnh dài. Giới hạn theo tổng điểm
 * ảnh (≈1,23 MP, tức 1.280×960 với ảnh 4:3, ~1.300–1.550 token) thay vì cạnh dài cố định, nên hóa
 * đơn dài và hẹp vẫn giữ được bề ngang đủ nét để đọc chữ; cạnh dài vẫn có trần `RECEIPT_MAX_SIDE`.
 */
export const RECEIPT_MAX_SIDE = 2048;
export const RECEIPT_MAX_PIXELS = 1280 * 960;

export function scaledSize(
  width: number,
  height: number,
  maxSide: number,
  maxPixels: number = Number.POSITIVE_INFINITY,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest === 0) return { width, height };
  const ratio = Math.min(1, maxSide / longest, Math.sqrt(maxPixels / (width * height)));
  if (ratio >= 1) return { width, height };
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

export async function resizeImageToDataUrl(
  file: File,
  maxSide = RECEIPT_MAX_SIDE,
  quality = 0.85,
  maxPixels = RECEIPT_MAX_PIXELS,
): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("not-image");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { width, height } = scaledSize(bitmap.width, bitmap.height, maxSide, maxPixels);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no-canvas");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    bitmap.close();
  }
}
