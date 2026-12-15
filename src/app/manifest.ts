import type { MetadataRoute } from "next";
import { PWA_SHORTCUT_PARAM } from "@/lib/ui/pwa-shortcuts";

/**
 * D30 · web manifest (UX đề xuất thêm 3): cài lên màn hình chính, hai lối tắt "Thêm chi" và "Chụp
 * hóa đơn" mở Trang chủ kèm `?mo=…` để `PwaShortcutLauncher` mở đúng hộp thoại. Không service
 * worker. Đường dẫn `/manifest.webmanifest` và `/icon.svg` nằm ngoài `src/proxy.ts` (asset tĩnh).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sổ Tiền",
    short_name: "Sổ Tiền",
    description: "Quản lý tài chính cá nhân",
    lang: "vi",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f7f6f0",
    theme_color: "#1d5f5a",
    // Icon "sổ mặt cười" (2026-12-15). PNG cho Android/iOS (iOS không dùng SVG), SVG cho trình duyệt.
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    shortcuts: [
      {
        name: "Thêm chi",
        short_name: "Thêm chi",
        description: "Ghi một khoản chi",
        url: `/?${PWA_SHORTCUT_PARAM}=them-chi`,
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Chụp hóa đơn",
        short_name: "Hóa đơn",
        description: "Chụp hóa đơn để trợ lý ghi giúp",
        url: `/?${PWA_SHORTCUT_PARAM}=chup-hoa-don`,
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
