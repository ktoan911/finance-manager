import { Skeleton } from "@/components/ui/skeleton";

/** Khung đang tải dùng trong `loading.tsx`: giữ chiều cao các vùng để không nhảy bố cục. */
export function PageSkeleton({
  part,
  variant = "dashboard",
}: {
  part: string;
  variant?: "dashboard" | "list" | "table";
}) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <p role="status" className="sr-only">
        Đang tải {part}…
      </p>
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-11 w-full max-w-md" />
      {variant === "dashboard" ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-12">
            <Skeleton className="col-span-2 h-40 lg:col-span-6" />
            <Skeleton className="h-40 lg:col-span-3" />
            <Skeleton className="h-40 lg:col-span-3" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-80 lg:col-span-8" />
            <Skeleton className="h-80 lg:col-span-4" />
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      )}
    </div>
  );
}
