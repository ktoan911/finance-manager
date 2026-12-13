/** "Bỏ qua điều hướng" tới nội dung chính (typography-layout.md). */
export function SkipLink() {
  return (
    <a
      href="#noi-dung"
      className="sr-only z-[60] rounded-lg bg-primary px-4 py-3 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
    >
      Bỏ qua điều hướng
    </a>
  );
}
