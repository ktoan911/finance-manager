import { describe, expect, it } from "vitest";
import { parseCsv } from "../import";
import {
  EXPORT_COLUMNS,
  UTF8_BOM,
  escapeCsvField,
  exportFileName,
  exportTransactionsCsv,
  formatCsvInteger,
  integer,
  neutralizeFormula,
  previewExport,
  renderCell,
  startsWithFormulaTrigger,
  text,
  writeCsv,
  type ExportTransaction,
} from "./index";

describe("formula injection", () => {
  it.each([
    "=1+1",
    "+1",
    "-1",
    "@SUM(A1)",
    "\tx",
    "\rx",
    "\nx",
    "＝1+1",
    "＋1",
    "－1",
    "＠x",
    '=HYPERLINK("http://evil","x")',
    "-500円",
  ])("neutralizes %j", (v) => {
    expect(startsWithFormulaTrigger(v)).toBe(true);
    expect(neutralizeFormula(v)).toBe(`'${v}`);
  });
  it.each(["", "abc", "a=b", " =1", "1+1", "'=1", "Phở", "¥100", "#1", "(x)"])("leaves %j", (v) => {
    expect(neutralizeFormula(v)).toBe(v);
  });
  it("text cells are neutralized, integer cells are not (negative numbers stay numeric)", () => {
    expect(renderCell(text("=cmd|' /C calc'!A0"))).toBe("'=cmd|' /C calc'!A0");
    expect(renderCell(integer(-500))).toBe("-500");
    expect(renderCell(integer(0))).toBe("0");
    expect(renderCell(integer(1234567))).toBe("1234567");
    expect(renderCell(text("-500"))).toBe("'-500");
    expect(renderCell(text(null))).toBe("");
    expect(renderCell(integer(undefined))).toBe("");
  });
  it("neutralizes before quoting so a quoted cell with a leading '=' is safe", () => {
    expect(renderCell(text('=A1,"x"'))).toBe(`"'=A1,""x"""`);
  });
  it("integer formatting rejects floats and out-of-range values", () => {
    expect(() => formatCsvInteger(1.5)).toThrow(RangeError);
    expect(() => formatCsvInteger(2e12)).toThrow(RangeError);
    expect(() => formatCsvInteger(NaN)).toThrow(RangeError);
    expect(formatCsvInteger(-0)).toBe("0");
  });
});

describe("RFC 4180", () => {
  it("quotes commas, quotes and line breaks; doubles quotes", () => {
    expect(escapeCsvField("a,b")).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField("l1\nl2")).toBe('"l1\nl2"');
    expect(escapeCsvField("l1\r\nl2")).toBe('"l1\r\nl2"');
    expect(escapeCsvField("plain")).toBe("plain");
    expect(escapeCsvField("a;b", ";")).toBe('"a;b"');
    expect(escapeCsvField("a,b", ";")).toBe("a,b");
  });
  it("uses CRLF, optional BOM and a trailing newline", () => {
    const out = writeCsv(["A", "B"], [[text("x"), integer(1)]], { bom: true });
    expect(out).toBe(`${UTF8_BOM}A,B\r\nx,1\r\n`);
    expect(writeCsv(["A"], [], {})).toBe("A\r\n");
    expect(writeCsv(["A", "B"], [[text("x"), text("y")]], { delimiter: "\t" })).toBe(
      "A\tB\r\nx\ty\r\n",
    );
  });
});

const sample: ExportTransaction[] = [
  {
    id: "t1",
    date: "2026-12-13",
    typeLabel: "Chi tiêu",
    accountName: "Tiền mặt",
    amount: 6000,
    merchant: 'Quán "cơm" A, Shibuya',
    note: "ăn tối\nvới nhóm",
    splits: [
      { categoryName: "Ăn ngoài", amount: 4000 },
      { categoryName: "Đồ uống", amount: 2000, note: "bia" },
    ],
  },
  {
    id: "t2",
    date: "2026-12-14",
    typeLabel: "Chuyển khoản",
    accountName: "Ngân hàng",
    toAccountName: "PASMO",
    amount: 3000,
    externalId: "X-9",
  },
  {
    id: "t3",
    date: "2026-12-15",
    typeLabel: "Điều chỉnh",
    accountName: "Ngân hàng",
    amount: -500,
    note: "=1+1",
    merchant: "-evil",
    linkedTransactionId: "t1",
  },
];

describe("exportTransactionsCsv", () => {
  it("round-trips through the CSV parser: one row per split, same id, integers without ¥", () => {
    const csv = exportTransactionsCsv(sample, { bom: true });
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    const parsed = parseCsv(csv.slice(1));
    expect(parsed.errors).toEqual([]);
    const rows = parsed.records.map((r) => r.cells);
    expect(rows[0]).toEqual([...EXPORT_COLUMNS]);
    expect(rows).toHaveLength(1 + 2 + 1 + 1);
    expect(rows[1]).toEqual([
      "t1",
      "2026-12-13",
      "Chi tiêu",
      "Tiền mặt",
      "",
      "Ăn ngoài",
      "4000",
      "6000",
      'Quán "cơm" A, Shibuya',
      "ăn tối\nvới nhóm",
      "",
      "",
    ]);
    expect(rows[2]?.[0]).toBe("t1");
    expect(rows[2]?.[5]).toBe("Đồ uống");
    expect(rows[2]?.[9]).toBe("ăn tối\nvới nhóm · bia");
    expect(rows[3]).toEqual([
      "t2",
      "2026-12-14",
      "Chuyển khoản",
      "Ngân hàng",
      "PASMO",
      "",
      "3000",
      "3000",
      "",
      "",
      "X-9",
      "",
    ]);
    // Số âm của điều chỉnh vẫn là số; văn bản độc hại bị vô hiệu hóa.
    expect(rows[4]?.[6]).toBe("-500");
    expect(rows[4]?.[7]).toBe("-500");
    expect(rows[4]?.[8]).toBe("'-evil");
    expect(rows[4]?.[9]).toBe("'=1+1");
    expect(rows[4]?.[11]).toBe("t1");
    expect(csv).not.toContain("¥");
  });

  it("sum of split rows equals the transaction total", () => {
    const rows = parseCsv(exportTransactionsCsv(sample))
      .records.slice(1)
      .map((r) => r.cells);
    const t1 = rows.filter((r) => r[0] === "t1");
    expect(t1.reduce((n, r) => n + Number(r[6]), 0)).toBe(Number(t1[0]?.[7]));
  });

  it("headers are Vietnamese and unaffected by BOM option; no BOM by default", () => {
    expect(exportTransactionsCsv([]).startsWith("Mã giao dịch,Ngày,Loại")).toBe(true);
    expect(exportTransactionsCsv([], { bom: true }).charCodeAt(0)).toBe(0xfeff);
  });

  it("preview counts rows and transactions", () => {
    expect(previewExport(sample)).toEqual({
      columns: EXPORT_COLUMNS,
      transactionCount: 3,
      rowCount: 4,
      hasSplitRows: true,
    });
    expect(previewExport([])).toMatchObject({
      transactionCount: 0,
      rowCount: 0,
      hasSplitRows: false,
    });
  });

  it("rejects non-integer money", () => {
    expect(() => exportTransactionsCsv([{ ...sample[1]!, amount: 10.5 }])).toThrow(RangeError);
  });

  it("builds a safe file name", () => {
    expect(exportFileName("2026-11-25", "2026-12-24")).toBe(
      "so-tien-giao-dich_2026-11-25_2026-12-24.csv",
    );
  });

  it("encodes to UTF-8 bytes that decode back (Vietnamese + Japanese)", () => {
    const csv = exportTransactionsCsv(
      [
        {
          id: "j",
          date: "2026-12-01",
          typeLabel: "Chi tiêu",
          accountName: "銀行",
          amount: 100,
          merchant: "セブン Phở",
        },
      ],
      { bom: true },
    );
    const bytes = new TextEncoder().encode(csv);
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.subarray(3))).toContain("セブン Phở");
  });
});
