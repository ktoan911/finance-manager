import type { DataIntegrityReport } from "@/contracts/integrity";
import { Notice } from "@/components/states/notice";

/** D46: kết quả kiểm tra toàn vẹn dữ liệu (chỉ đọc) ở Cài đặt → Dữ liệu. */
export function IntegrityCard({ report }: { report: DataIntegrityReport }) {
  const problems = [
    report.orphanRows > 0
      ? `${report.orphanRows} dòng trỏ tới dữ liệu không còn tồn tại (bảng ${report.orphanTables.join(", ")})`
      : null,
    report.splitMismatches > 0
      ? `${report.splitMismatches} giao dịch có tổng các dòng danh mục khác số tiền giao dịch`
      : null,
    report.overlappingPeriods > 0
      ? `${report.overlappingPeriods} cặp kỳ ngân sách chồng lên nhau`
      : null,
  ].filter((p): p is string => p !== null);
  return (
    <section aria-labelledby="integrity-heading" className="flex flex-col gap-2">
      <h2 id="integrity-heading" className="text-base font-semibold">
        Kiểm tra dữ liệu
      </h2>
      {problems.length === 0 ? (
        <Notice tone="info">
          Dữ liệu nhất quán: không có dòng mồ côi, mọi giao dịch khớp tổng các dòng danh mục, các kỳ
          ngân sách không chồng nhau.
        </Notice>
      ) : (
        <Notice tone="warning">
          Phát hiện: {problems.join("; ")}. Hãy tải bản sao lưu trước khi sửa, rồi nhờ trợ lý hoặc
          người phát triển kiểm tra.
        </Notice>
      )}
    </section>
  );
}
