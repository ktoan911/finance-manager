"use client";

import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ScrollLockGuard } from "./scroll-lock-guard";

/** Giao diện Theo thiết bị / Sáng / Tối (lớp `.dark` trên `<html>`), tooltip và toast. */
export function AppProviders({ children, nonce }: { children: React.ReactNode; nonce?: string }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      nonce={nonce}
    >
      <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
      <Toaster position="top-center" closeButton richColors={false} />
      <ScrollLockGuard />
    </ThemeProvider>
  );
}
