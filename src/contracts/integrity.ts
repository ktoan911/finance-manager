/** D46: báo cáo kiểm tra toàn vẹn dữ liệu (chỉ đọc), trang Cài đặt → Dữ liệu. */
export interface DataIntegrityReport {
  /** Dòng có khóa ngoại trỏ tới dòng không tồn tại (`PRAGMA foreign_key_check`). */
  orphanRows: number;
  /** Bảng có dòng mồ côi (tối đa 10 tên). */
  orphanTables: string[];
  /** Giao dịch thu/chi còn hiệu lực có tổng dòng tách khác số tiền. */
  splitMismatches: number;
  /** Cặp kỳ ngân sách chồng lấn nhau. */
  overlappingPeriods: number;
}
