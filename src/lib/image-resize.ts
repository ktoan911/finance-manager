/**
 * Thu nhỏ ảnh hóa đơn ngay trong trình duyệt trước khi gửi cho trợ lý: cạnh dài tối đa
 * `maxSide` px, JPEG. Ảnh điện thoại 4–12 MB còn khoảng 200–600 KB, vẫn đủ nét để đọc chữ.
 */
export const RECEIPT_MAX_SIDE = 1600;

export function scaledSize(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide || longest === 0) return { width, height };
  const ratio = maxSide / longest;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

export async function resizeImageToDataUrl(
  file: File,
  maxSide = RECEIPT_MAX_SIDE,
  quality = 0.85,
): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("not-image");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { width, height } = scaledSize(bitmap.width, bitmap.height, maxSide);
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
