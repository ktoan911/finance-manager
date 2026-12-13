import { Skeleton } from "@/components/ui/skeleton";

/** Đang tải báo cáo: giữ tiêu đề, hàng bộ lọc và cấu trúc thẻ (wave3-spec §1). */
export default function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      <p role="status" className="sr-only">
        Đang tải báo cáo…
      </p>
      <h1 className="text-page font-bold tracking-tight lg:text-page-lg">Báo cáo</h1>
      <Skeleton className="h-11 w-full max-w-xl" />
      <Skeleton className="h-11 w-full max-w-2xl" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4">
        <Skeleton className="col-span-2 h-32 lg:col-span-1" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <Skeleton className="h-72 lg:col-span-7" />
        <Skeleton className="h-72 lg:col-span-5" />
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
