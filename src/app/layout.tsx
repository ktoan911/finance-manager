import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { headers } from "next/headers";
import { AppProviders } from "@/components/providers/app-providers";
import { cn } from "@/lib/utils";
import "./globals.css";

// typography-layout.md: Inter biến thiên, đủ dấu tiếng Việt, chữ số tabular.
const inter = Inter({
  subsets: ["latin", "vietnamese"],
  display: "swap",
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: { default: "Sổ Tiền", template: "%s · Sổ Tiền" },
  description: "Quản lý tài chính cá nhân",
  robots: { index: false, follow: false },
  // D42: mở từ màn hình chính iPhone như ứng dụng, thanh trạng thái đặc (nội dung không chui dưới).
  appleWebApp: { capable: true, title: "Sổ Tiền", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f0" },
    { media: "(prefers-color-scheme: dark)", color: "#141d1a" },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // CSP có nonce (src/proxy.ts): script chống nháy giao diện của next-themes cần nonce.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="vi" className={cn("font-sans", inter.variable)} suppressHydrationWarning>
      <body>
        <AppProviders nonce={nonce}>{children}</AppProviders>
      </body>
    </html>
  );
}
