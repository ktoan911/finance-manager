import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyDuplicates,
  decodeCsvBytes,
  detectDelimiter,
  detectHeader,
  fingerprint,
  importIdempotencyKey,
  normalizeDescription,
  parseAmountCell,
  parseCsv,
  parseDateCell,
  parseMappingProfile,
  previewImport,
  readCsv,
  rebindMappingToHeader,
  serializeMapping,
  suggestMapping,
  validateMapping,
  validateRows,
  type ExistingTransaction,
  type ImportedRow,
  type ImportMapping,
} from "./index";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures/csv", name)));
const enc = (s: string) => new TextEncoder().encode(s);

describe("decodeCsvBytes", () => {
  it("strips a UTF-8 BOM and reports utf-8-bom with certainty", () => {
    const r = decodeCsvBytes(fixture("bank-utf8-bom.csv"));
    expect(r.encoding).toBe("utf-8-bom");
    expect(r.hadBom).toBe(true);
    expect(r.confidence).toBe("certain");
    expect(r.text.startsWith("取引日")).toBe(true);
    expect(r.text.charCodeAt(0)).not.toBe(0xfeff);
  });

  it("decodes UTF-8 with Japanese and Vietnamese text", () => {
    const r = decodeCsvBytes(fixture("bank-utf8.csv"));
    expect(r.encoding).toBe("utf-8");
    expect(r.confidence).toBe("high");
    expect(r.text).toContain("Phở Hà Nội – Ăn tối");
    expect(r.text).toContain("セブンイレブン");
    expect(r.replacementCount).toBe(0);
    // Có thể thử Shift-JIS? Byte tiếng Việt không hợp lệ CP932 nên không có đề xuất thay thế sai.
  });

  it("detects Shift-JIS/CP932 from real bytes", () => {
    const bytes = fixture("bank-sjis.csv");
    // 取引日 = 8E E6 88 F8 93 FA trong CP932
    expect(Array.from(bytes.subarray(0, 6))).toEqual([0x8e, 0xe6, 0x88, 0xf8, 0x93, 0xfa]);
    const r = decodeCsvBytes(bytes);
    expect(r.encoding).toBe("shift_jis");
    expect(r.detected).toBe(true);
    expect(r.text).toContain("取引日,摘要,出金,入金,残高,取引番号");
    expect(r.text).toContain("セブンイレブン 渋谷店");
    expect(r.text).toContain("給与 シロクマ商事(株)");
    expect(r.replacementCount).toBe(0);
    expect(["high", "medium"]).toContain(r.confidence);
  });

  it("lets the user force an encoding and reports replacement characters", () => {
    const sjis = fixture("bank-sjis.csv");
    const wrong = decodeCsvBytes(sjis, { encoding: "utf-8" });
    expect(wrong.detected).toBe(false);
    expect(wrong.encoding).toBe("utf-8");
    expect(wrong.replacementCount).toBeGreaterThan(0);
    const right = decodeCsvBytes(sjis, { encoding: "shift_jis" });
    expect(right.text).toContain("摘要");
    expect(right.replacementCount).toBe(0);
    expect(right.confidence).toBe("certain");
  });

  it("forcing shift_jis on UTF-8 bytes yields mojibake and offers utf-8 as alternative", () => {
    const r = decodeCsvBytes(fixture("bank-utf8.csv"), { encoding: "shift_jis" });
    expect(r.text).not.toContain("取引日");
    expect(r.alternatives).toContain("utf-8");
  });

  it("treats pure ASCII as utf-8 with medium confidence", () => {
    const r = decodeCsvBytes(enc("a,b\n1,2\n"));
    expect(r.encoding).toBe("utf-8");
    expect(r.confidence).toBe("medium");
    expect(r.alternatives).toEqual([]);
  });

  it("falls back to low confidence when neither encoding is clean", () => {
    // 0xFF không hợp lệ ở UTF-8 lẫn CP932 (lead byte 0xFF).
    const r = decodeCsvBytes(new Uint8Array([0x61, 0xff, 0xff, 0x62]));
    expect(r.confidence).toBe("low");
    expect(r.replacementCount).toBeGreaterThan(0);
  });

  it("handles empty input", () => {
    const r = decodeCsvBytes(new Uint8Array());
    expect(r.text).toBe("");
  });

  it("decodes Vietnamese UTF-8 bytes byte-exactly", () => {
    // "Đà Nẵng" = C4 90 C3 A0 20 4E E1 BA B5 6E 67
    const bytes = new Uint8Array([
      0xc4, 0x90, 0xc3, 0xa0, 0x20, 0x4e, 0xe1, 0xba, 0xb5, 0x6e, 0x67,
    ]);
    expect(decodeCsvBytes(bytes).text).toBe("Đà Nẵng");
  });
});

describe("parseCsv maxRecords", () => {
  it("dừng sớm khi vượt giới hạn", () => {
    const r = parseCsv("1\n".repeat(1000), { maxRecords: 10 });
    expect(r.truncated).toBe(true);
    expect(r.records.length).toBe(11);
    expect(parseCsv("1\n2\n", { maxRecords: 10 }).truncated).toBe(false);
  });
});

describe("parseCsv (RFC 4180)", () => {
  it("parses quoted fields, escaped quotes and multi-line cells", () => {
    const r = parseCsv('a,b,c\n1,"x, y","he said ""hi"""\n2,"line1\nline2",z\n');
    expect(r.errors).toEqual([]);
    expect(r.records.map((x) => x.cells)).toEqual([
      ["a", "b", "c"],
      ["1", "x, y", 'he said "hi"'],
      ["2", "line1\nline2", "z"],
    ]);
  });

  it("tracks physical start line across multi-line cells", () => {
    const r = parseCsv('a,b\n"x\ny",1\nz,2\n');
    expect(r.records.map((x) => x.line)).toEqual([1, 2, 4]);
  });

  it("handles CRLF, lone CR, missing final newline and blank lines", () => {
    expect(parseCsv("a,b\r\n1,2\r\n\r\n3,4").records.map((x) => x.cells)).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(parseCsv("a,b\r1,2\r").records).toHaveLength(2);
  });

  it("keeps empty cells and distinguishes empty quoted cell from blank line", () => {
    const r = parseCsv('a,,c\n"",x,\n');
    expect(r.records.map((x) => x.cells)).toEqual([
      ["a", "", "c"],
      ["", "x", ""],
    ]);
  });

  it("normalizes CRLF inside quoted cells to LF", () => {
    expect(parseCsv('"a\r\nb",c\r\n').records[0]?.cells[0]).toBe("a\nb");
  });

  it("reports an unterminated quote with its line", () => {
    const r = parseCsv('a,b\n1,"oops\n2,3\n');
    expect(r.errors[0]).toMatchObject({ code: "unterminated_quote", line: 2 });
  });

  it("reports empty files", () => {
    expect(parseCsv("").errors[0]?.code).toBe("empty");
    expect(parseCsv("\n\n").errors[0]?.code).toBe("empty");
  });

  it("detects , ; and tab delimiters", () => {
    expect(detectDelimiter("a,b,c\n1,2,3\n")).toBe(",");
    expect(detectDelimiter("a;b;c\n1;2;3\n")).toBe(";");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3\n")).toBe("\t");
    // Dấu phẩy trong ô ngoặc kép không làm lệch: dùng ;
    expect(detectDelimiter('a;b\n"1,2,3";x\n"4,5,6";y\n')).toBe(";");
    // Số tiền kiểu 1,200 trong tệp tab
    expect(detectDelimiter("d\tamt\n2026-12-01\t1,200\n")).toBe("\t");
  });

  it("honors an explicit delimiter", () => {
    expect(parseCsv("a;b,c\n", { delimiter: "," }).records[0]?.cells).toEqual(["a;b", "c"]);
  });

  it("parses the semicolon and tab fixtures", () => {
    const semi = parseCsv(decodeCsvBytes(fixture("card-semicolon.csv")).text);
    expect(semi.delimiter).toBe(";");
    expect(semi.records[1]?.cells).toEqual(["13/12/2026", "Cửa hàng Nhật Bản", "¥1.200"]);
    const tab = parseCsv(decodeCsvBytes(fixture("tab.csv")).text);
    expect(tab.delimiter).toBe("\t");
    expect(tab.records).toHaveLength(3);
  });

  it("parses the bank fixture with a quoted multi-line cell", () => {
    const r = parseCsv(decodeCsvBytes(fixture("bank-utf8.csv")).text);
    const multi = r.records.find((x) => x.cells[5] === "T0005");
    expect(multi?.cells[1]).toBe('スーパー "ライフ"\n新宿店');
    expect(multi?.line).toBe(6);
    expect(r.records.at(-1)?.line).toBe(8);
  });
});

describe("parseDateCell", () => {
  const ok = (s: string, order?: Parameters<typeof parseDateCell>[1]) => {
    const r = parseDateCell(s, order);
    return r.ok ? r.value : r.error;
  };
  it("reads YYYY/MM/DD, YYYY-MM-DD, YYYY.M.D", () => {
    expect(ok("2026/12/13")).toBe("2026-12-13");
    expect(ok("2026-12-13")).toBe("2026-12-13");
    expect(ok("2026/1/5")).toBe("2026-01-05");
    expect(ok("2026.01.05")).toBe("2026-01-05");
    expect(ok("20261213")).toBe("2026-12-13");
  });
  it("reads 年月日 and full-width digits", () => {
    expect(ok("2026年12月13日")).toBe("2026-12-13");
    expect(ok("2026年1月5日")).toBe("2026-01-05");
    expect(ok("２０２６年１２月１３日")).toBe("2026-12-13");
    expect(ok("２０２６／１２／１３")).toBe("2026-12-13");
  });
  it("reads Japanese era years", () => {
    expect(ok("令和8年12月13日")).toBe("2026-12-13");
    expect(ok("令和元年5月1日")).toBe("2019-05-01");
    expect(ok("平成31年4月30日")).toBe("2019-04-30");
    expect(ok("R8.12.13")).toBe("2026-12-13");
  });
  it("strips a time part", () => {
    expect(ok("2026/12/13 10:30")).toBe("2026-12-13");
    expect(ok("2026-12-13T10:30:00")).toBe("2026-12-13");
    expect(ok("2026-12-13T10:30:00+09:00")).toBe("2026-12-13");
  });
  it("D46: converts zoned ISO timestamps to the Tokyo date", () => {
    expect(ok("2026-12-13T20:30:00Z")).toBe("2026-12-14");
    expect(ok("2026-12-13T14:59:59Z")).toBe("2026-12-13");
    expect(ok("2026-12-13T15:00:00.000Z")).toBe("2026-12-14");
    expect(ok("2026-12-31T23:30:00-05:00")).toBe("2027-01-01");
    expect(ok("2026-12-14T08:59:00+0900")).toBe("2026-12-14");
    expect(ok("2027-02-29T10:00:00Z")).toBe("invalid");
  });
  it("handles 2-digit years only with an explicit order", () => {
    expect(ok("26/12/13")).toBe("ambiguous");
    expect(ok("26/12/13", "ymd")).toBe("2026-12-13");
    expect(ok("13/12/26", "dmy")).toBe("2026-12-13");
    expect(ok("12/13/26", "mdy")).toBe("2026-12-13");
    expect(ok("26年12月13日")).toBe("2026-12-13");
  });
  it("auto-resolves DD/MM/YYYY only when unambiguous", () => {
    expect(ok("13/12/2026")).toBe("2026-12-13");
    expect(ok("12/13/2026")).toBe("2026-12-13");
    expect(ok("01/02/2026")).toBe("ambiguous");
    expect(ok("01/02/2026", "dmy")).toBe("2026-02-01");
    expect(ok("01/02/2026", "mdy")).toBe("2026-01-02");
  });
  it("rejects impossible dates and garbage", () => {
    expect(ok("2026/12/32")).toBe("invalid");
    expect(ok("2026/02/29")).toBe("invalid");
    expect(ok("2024/02/29")).toBe("2024-02-29");
    expect(ok("2026/13/01")).toBe("invalid");
    expect(ok("abc")).toBe("invalid");
    expect(ok("")).toBe("empty");
    expect(ok("   ")).toBe("empty");
    expect(ok("26/12/13", "dmy")).toBe("2013-12-26");
    expect(ok("2026/12/13", "dmy")).toBe("invalid");
  });
});

describe("ngày ngoài D4b và niên hiệu (IMP-6)", () => {
  it("từ chối năm ngoài 2000–2100 và ngày không thuộc niên hiệu", () => {
    for (const d of [
      "2150-01-01",
      "1950-06-01",
      "1999/12/31",
      "2101-01-01",
      "平成40年1月1日",
      "平成31年5月1日",
      "令和元年4月30日",
      "昭和60年1月1日",
    ]) {
      expect(parseDateCell(d).ok, d).toBe(false);
    }
    for (const d of [
      "2000-01-01",
      "2100-12-31",
      "平成31年4月30日",
      "令和元年5月1日",
      "平成12年1月1日",
    ]) {
      expect(parseDateCell(d).ok, d).toBe(true);
    }
  });
});

describe("parseAmountCell", () => {
  const v = (s: string) => {
    const r = parseAmountCell(s);
    return r.ok ? r.value : r.error;
  };
  it("reads ¥, commas, 円, signs and full-width digits", () => {
    expect(v("1200")).toBe(1200);
    expect(v("1,200")).toBe(1200);
    expect(v("¥1,200")).toBe(1200);
    expect(v("￥３，２００")).toBe(3200);
    expect(v("1,200円")).toBe(1200);
    expect(v("-1,200")).toBe(-1200);
    expect(v("−1.200")).toBe(-1200);
    expect(v("－１２００")).toBe(-1200);
    expect(v("¥-1,200")).toBe(-1200);
    expect(v(" ¥ 1,200 ")).toBe(1200);
  });
  it("reads accounting negatives: △ ▲ (parentheses) trailing minus", () => {
    expect(v("△1,200")).toBe(-1200);
    expect(v("▲1,200円")).toBe(-1200);
    expect(v("(1,200)")).toBe(-1200);
    expect(v("1,200-")).toBe(-1200);
  });
  it("normalizes zero and rejects decimals/garbage/out of range", () => {
    expect(Object.is(v("-0"), 0)).toBe(true);
    expect(v("0")).toBe(0);
    expect(v("1,200.50")).toBe("decimal");
    expect(v("12.5")).toBe("decimal");
    expect(v("abc")).toBe("invalid");
    expect(v("")).toBe("empty");
    expect(v("--5")).toBe("invalid");
    expect(v("△-5")).toBe("invalid");
    expect(v("9,999,999,999,999")).toBe("out_of_range");
  });
});

const signedMapping: ImportMapping = {
  version: 1,
  hasHeader: true,
  dateOrder: "auto",
  dateColumn: 0,
  amount: { kind: "signed", column: 2, negativeIs: "outflow" },
  descriptionColumn: 1,
};

describe("mapping", () => {
  it("suggests a mapping from Japanese headers (split columns)", () => {
    const m = suggestMapping(["取引日", "摘要", "出金", "入金", "残高", "取引番号"]);
    expect(m).toMatchObject({
      dateColumn: 0,
      descriptionColumn: 1,
      amount: { kind: "split", outColumn: 2, inColumn: 3 },
      balanceColumn: 4,
      externalIdColumn: 5,
    });
  });
  it("suggests from English and Vietnamese headers (signed)", () => {
    expect(suggestMapping(["Date", "Description", "Amount"])).toMatchObject({
      dateColumn: 0,
      descriptionColumn: 1,
      amount: { kind: "signed", column: 2, negativeIs: "outflow" },
    });
    expect(suggestMapping(["Ngày", "Nội dung", "Số tiền", "Ghi chú"])).toMatchObject({
      dateColumn: 0,
      descriptionColumn: 1,
      amount: { kind: "signed", column: 2 },
      noteColumn: 3,
    });
  });
  it("returns null when date or amount columns can't be found", () => {
    expect(suggestMapping(["foo", "bar"])).toBeNull();
    expect(suggestMapping(["date", "memo"])).toBeNull();
  });
  it("validates missing, duplicate and out-of-range columns", () => {
    expect(validateMapping(signedMapping, 3)).toEqual([]);
    expect(
      validateMapping({ ...signedMapping, descriptionColumn: 0 }, 3).map((i) => i.code),
    ).toEqual(["duplicate_column"]);
    expect(validateMapping({ ...signedMapping, noteColumn: 9 }, 3).map((i) => i.code)).toEqual([
      "column_out_of_range",
    ]);
    const missing = { ...signedMapping, dateColumn: -1 } as ImportMapping;
    expect(validateMapping(missing).map((i) => i.code)).toContain("missing_date");
    const noAmount = {
      ...signedMapping,
      amount: { kind: "split", outColumn: 1.5, inColumn: 2 },
    } as ImportMapping;
    expect(validateMapping(noAmount).map((i) => i.code)).toContain("missing_amount");
    expect(
      validateMapping({ ...signedMapping, version: 2 } as unknown as ImportMapping)[0]?.code,
    ).toBe("bad_version");
  });
  it("round-trips a profile through versioned JSON", () => {
    const m: ImportMapping = {
      ...signedMapping,
      encoding: "shift_jis",
      delimiter: ";",
      headers: ["a", "b", "c"],
      externalIdColumn: 3,
      balanceColumn: 4,
    };
    const json = serializeMapping(m);
    expect(JSON.parse(json).version).toBe(1);
    expect(parseMappingProfile(json)).toEqual({ ok: true, mapping: m });
    expect(parseMappingProfile(JSON.parse(json))).toEqual({ ok: true, mapping: m });
  });
  it("rejects bad profiles", () => {
    expect(parseMappingProfile("{nope")).toMatchObject({ ok: false, error: "invalid_json" });
    expect(parseMappingProfile({ version: 99 })).toMatchObject({ ok: false, error: "bad_version" });
    expect(parseMappingProfile(null)).toMatchObject({ ok: false, error: "invalid_shape" });
    expect(parseMappingProfile({ ...signedMapping, dateColumn: "x" })).toMatchObject({
      ok: false,
      error: "invalid_shape",
    });
    expect(
      parseMappingProfile({
        ...signedMapping,
        amount: { kind: "signed", column: 1, negativeIs: "meh" },
      }),
    ).toMatchObject({ ok: false });
    expect(parseMappingProfile({ ...signedMapping, encoding: "latin1" })).toMatchObject({
      ok: false,
    });
    expect(parseMappingProfile({ ...signedMapping, delimiter: "|" })).toMatchObject({ ok: false });
    expect(parseMappingProfile({ ...signedMapping, noteColumn: -1 })).toMatchObject({ ok: false });
  });
  it("rebinds a saved profile when column order changed", () => {
    const saved: ImportMapping = {
      ...signedMapping,
      headers: ["date", "memo", "amount"],
    };
    const r = rebindMappingToHeader(saved, ["amount", "date", "memo", "extra"]);
    expect(r.ok && r.mapping).toMatchObject({
      dateColumn: 1,
      descriptionColumn: 2,
      amount: { kind: "signed", column: 0 },
    });
    expect(rebindMappingToHeader(saved, ["date", "amount"])).toEqual({
      ok: false,
      missing: ["memo"],
    });
    expect(rebindMappingToHeader(saved, ["date", "memo", "amount"])).toEqual({
      ok: true,
      mapping: saved,
    });
  });
  it("detects header rows", () => {
    expect(detectHeader(parseCsv("date,memo,amount\n2026-12-01,x,100\n").records)).toBe(true);
    expect(detectHeader(parseCsv("2026-12-01,x,100\n2026-12-02,y,200\n").records)).toBe(false);
    expect(detectHeader(parseCsv("取引日,摘要,出金\n2026/12/01,x,100\n").records)).toBe(true);
    expect(detectHeader(parseCsv("13/12/2026,x,¥100\n").records)).toBe(false);
    expect(detectHeader([])).toBe(false);
  });
});

describe("validateRows", () => {
  const run = (csv: string, mapping: ImportMapping) => {
    const parsed = parseCsv(csv);
    const header = mapping.hasHeader ? parsed.records[0] : undefined;
    const data = mapping.hasHeader ? parsed.records.slice(1) : parsed.records;
    return validateRows(data, mapping, header ? { expectedColumns: header.cells.length } : {});
  };

  it("accepts good rows with signed amounts (negative = outflow)", () => {
    const r = run(
      "date,memo,amt\n2026/12/03,Lawson,-450\n2026/12/04,Lương,¥280,000\n",
      signedMapping,
    );
    // dòng 2 có số cột lệch (¥280,000 bị tách) → lỗi, không dừng cả tệp
    expect(r[0]).toMatchObject({
      ok: true,
      row: { direction: "out", amount: 450, signedAmount: -450, date: "2026-12-03" },
    });
    expect(r[1]).toMatchObject({ ok: false });
    const issue = r[1] && !r[1].ok ? r[1].issues[0] : undefined;
    expect(issue).toMatchObject({ line: 3, column: null, code: "column_count_mismatch" });
    expect(issue?.message).toBe("Dòng 3: số cột không khớp tiêu đề.");
  });

  it("inverts sign convention for card statements (positive = outflow)", () => {
    const m: ImportMapping = {
      ...signedMapping,
      amount: { kind: "signed", column: 2, negativeIs: "inflow" },
    };
    const r = run('d,m,a\n2026-12-13,Shop,"¥1,200"\n2026-12-14,Refund,-800\n', m);
    expect(r[0]).toMatchObject({ ok: true, row: { direction: "out", signedAmount: -1200 } });
    expect(r[1]).toMatchObject({ ok: true, row: { direction: "in", signedAmount: 800 } });
  });

  it("reads split debit/credit columns", () => {
    const m: ImportMapping = {
      ...signedMapping,
      amount: { kind: "split", outColumn: 2, inColumn: 3 },
    };
    const r = run(
      'd,m,out,in\n2026-12-01,Pay,,"280,000"\n2026-12-02,Shop,"1,280",\n2026-12-03,Both,10,20\n2026-12-04,None,,\n2026-12-05,Zero,0,\n2026-12-06,Neg,-5,\n',
      m,
    );
    expect(r[0]).toMatchObject({ ok: true, row: { direction: "in", amount: 280000 } });
    expect(r[1]).toMatchObject({ ok: true, row: { direction: "out", amount: 1280 } });
    const code = (i: number) => (r[i] && !r[i].ok ? r[i].issues.map((x) => x.code) : []);
    expect(code(2)).toEqual(["amount_both_sides"]);
    expect(code(3)).toEqual(["amount_missing"]);
    expect(code(4)).toEqual(["amount_zero"]);
    expect(code(5)).toEqual(["amount_invalid"]);
  });

  it("reports several errors on one row with line, column and Vietnamese messages", () => {
    const r = run(
      "d,m,a\n2026/12/32,X,abc\n,Y,\n01/02/2026,Z,5.5\n2026-12-13,W,0\n2026-12-13,V,9999999999999\n",
      signedMapping,
    );
    const issues = (i: number) => (r[i] && !r[i].ok ? r[i].issues : []);
    expect(issues(0)).toEqual([
      expect.objectContaining({
        line: 2,
        column: 0,
        field: "date",
        code: "date_invalid",
        value: "2026/12/32",
        message: "Dòng 2: ngày 2026/12/32 chưa hợp lệ.",
      }),
      expect.objectContaining({
        line: 2,
        column: 2,
        field: "amount",
        code: "amount_invalid",
        message: "Dòng 2: nhập số nguyên.",
      }),
    ]);
    expect(issues(1).map((i) => i.code)).toEqual(["date_missing", "amount_missing"]);
    expect(issues(2).map((i) => i.code)).toEqual(["date_ambiguous", "amount_invalid"]);
    expect(issues(3).map((i) => i.code)).toEqual(["amount_zero"]);
    expect(issues(4).map((i) => i.code)).toEqual(["amount_out_of_range"]);
  });

  it("does not stop at the first bad row and keeps physical line numbers", () => {
    const parsed = readCsv(fixture("bank-utf8.csv"));
    const mapping = suggestMapping(parsed.header!.cells)!;
    const p = previewImport(parsed, mapping, "acc-1");
    expect(p.mappingIssues).toEqual([]);
    expect(p.rows).toHaveLength(6);
    expect(p.valid).toHaveLength(5);
    expect(p.invalid).toHaveLength(1);
    expect(p.invalid[0]?.issues[0]).toMatchObject({ line: 8, column: 0, code: "date_invalid" });
    const multi = p.valid.find((r) => r.externalId === "T0005");
    expect(multi).toMatchObject({ date: "2026-12-07", amount: 3200, direction: "out", line: 6 });
    expect(multi?.description).toBe('スーパー "ライフ"\n新宿店');
  });

  it("reads balance column and flags a bad balance", () => {
    const m: ImportMapping = { ...signedMapping, balanceColumn: 3 };
    const r = run('d,m,a,b\n2026-12-01,x,-5,"1,000"\n2026-12-02,y,-5,zz\n2026-12-03,y,-5,\n', m);
    expect(r[0]).toMatchObject({ ok: true, row: { balance: 1000 } });
    expect(r[1] && !r[1].ok && r[1].issues[0]?.code).toBe("balance_invalid");
    expect(r[2]).toMatchObject({ ok: true, row: { balance: null } });
  });

  it("parses the Shift-JIS fixture end to end", () => {
    const read = readCsv(fixture("bank-sjis.csv"));
    expect(read.decoded.encoding).toBe("shift_jis");
    expect(read.hasHeader).toBe(true);
    const mapping = suggestMapping(read.header!.cells)!;
    const p = previewImport(read, mapping, "acc-1");
    expect(p.valid.map((r) => r.description)).toContain("セブンイレブン 渋谷店");
    expect(p.valid.find((r) => r.externalId === "T0001")).toMatchObject({
      direction: "in",
      amount: 280000,
      balance: 380000,
    });
  });

  it("previewImport short-circuits on a bad mapping", () => {
    const read = readCsv(fixture("bank-utf8.csv"));
    const p = previewImport(read, { ...signedMapping, noteColumn: 40 }, "a");
    expect(p.mappingIssues.map((i) => i.code)).toEqual(["column_out_of_range"]);
    expect(p.rows).toEqual([]);
  });

  it("applies the card fixture with dmy order", () => {
    const read = readCsv(fixture("card-semicolon.csv"));
    const mapping = suggestMapping(read.header!.cells, { dateOrder: "dmy" })!;
    const mapped = {
      ...mapping,
      amount: { kind: "signed", column: 2, negativeIs: "inflow" },
    } as ImportMapping;
    const p = previewImport(read, mapped, "card");
    expect(p.valid.map((r) => [r.date, r.signedAmount])).toEqual([
      ["2026-12-13", -1200],
      ["2026-12-14", 800],
    ]);
  });
});

describe("duplicates (D13.5)", () => {
  const row = (
    over: Partial<Omit<ImportedRow, "amount" | "signedAmount">> & {
      line: number;
      amount?: number;
      signedAmount?: number;
    },
  ) =>
    ({
      date: "2026-12-05",
      direction: "out",
      amount: 1500,
      signedAmount: -1500,
      description: "Phở Hà Nội",
      externalId: null,
      note: "",
      categoryName: null,
      balance: null,
      ...over,
    }) as Parameters<typeof classifyDuplicates>[0][number];
  const ex = (over: Partial<ExistingTransaction> & { id: string }): ExistingTransaction => ({
    externalId: null,
    date: "2026-12-05",
    signedAmount: -1500,
    description: "Phở Hà Nội",
    ...over,
  });

  it("normalizes descriptions with NFKC and whitespace", () => {
    expect(normalizeDescription("  ＡＢＣ　ｾﾌﾞﾝ   イレブン \n")).toBe("ABC セブン イレブン");
    expect(
      fingerprint({ accountId: "a", date: "2026-12-05", signedAmount: -1, description: "ＡＢ  C" }),
    ).toBe(
      fingerprint({ accountId: "a", date: "2026-12-05", signedAmount: -1, description: " AB C " }),
    );
  });

  it("fingerprint differs by account, date, amount sign and description", () => {
    const base = {
      accountId: "a",
      date: "2026-12-05",
      signedAmount: -1500,
      description: "x",
    } as const;
    const f = fingerprint(base);
    expect(f).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint({ ...base, accountId: "b" })).not.toBe(f);
    expect(fingerprint({ ...base, date: "2026-12-06" })).not.toBe(f);
    expect(fingerprint({ ...base, signedAmount: 1500 })).not.toBe(f);
    expect(fingerprint({ ...base, description: "y" })).not.toBe(f);
  });

  it("flags two identical valid rows in the same file as possible duplicates (first is kept clean)", () => {
    const r = classifyDuplicates(
      [row({ line: 4 }), row({ line: 5 }), row({ line: 6, amount: 1600, signedAmount: -1600 })],
      "a",
      [],
    );
    expect(r.map((x) => x.verdict)).toEqual(["new", "possible_duplicate", "new"]);
    expect(r[1]?.matches).toEqual([{ source: "file", line: 4, by: "fingerprint" }]);
  });

  it("does not flag rows with different external ids even if the fingerprint is identical", () => {
    const r = classifyDuplicates(
      [row({ line: 4, externalId: "T3" }), row({ line: 5, externalId: "T4" })],
      "a",
      [],
    );
    expect(r.map((x) => x.verdict)).toEqual(["new", "new"]);
  });

  it("treats an existing external id with matching details as already_exists", () => {
    const r = classifyDuplicates([row({ line: 2, externalId: "T1" })], "a", [
      ex({ id: "t1", externalId: "T1" }),
    ]);
    expect(r[0]).toMatchObject({
      verdict: "already_exists",
      matches: [{ source: "existing", transactionId: "t1", by: "external_id" }],
    });
  });

  it("flags a same external id with different details as external_id_conflict", () => {
    const r = classifyDuplicates(
      [row({ line: 2, externalId: "T1", amount: 999, signedAmount: -999 })],
      "a",
      [ex({ id: "t1", externalId: "T1" })],
    );
    expect(r[0]?.verdict).toBe("external_id_conflict");
  });

  it("handles repeated external ids inside the file", () => {
    const same = classifyDuplicates(
      [row({ line: 2, externalId: "T1" }), row({ line: 3, externalId: "T1" })],
      "a",
      [],
    );
    expect(same.map((x) => x.verdict)).toEqual(["new", "already_exists"]);
    expect(same[1]?.matches).toEqual([{ source: "file", line: 2, by: "external_id" }]);
    const diff = classifyDuplicates(
      [
        row({ line: 2, externalId: "T1" }),
        row({ line: 3, externalId: "T1", amount: 7, signedAmount: -7 }),
      ],
      "a",
      [],
    );
    expect(diff[1]?.verdict).toBe("external_id_conflict");
  });

  it("only suggests (possible_duplicate) when fingerprint matches an existing row without id", () => {
    const r = classifyDuplicates([row({ line: 2 })], "a", [
      ex({ id: "t9", description: "Phở  Hà Nội " }),
    ]);
    expect(r[0]).toMatchObject({
      verdict: "possible_duplicate",
      matches: [{ source: "existing", transactionId: "t9", by: "fingerprint" }],
    });
  });

  it("suggests a duplicate for a new external id that matches a hand-entered transaction", () => {
    const r = classifyDuplicates([row({ line: 2, externalId: "NEW" })], "a", [ex({ id: "t9" })]);
    expect(r[0]?.verdict).toBe("possible_duplicate");
  });

  it("reports new rows with no matches", () => {
    const r = classifyDuplicates([row({ line: 2 })], "a", [ex({ id: "t9", date: "2026-12-06" })]);
    expect(r[0]).toMatchObject({ verdict: "new", matches: [] });
  });

  it("previews duplicates from the fixture (T0003/T0004 are legitimately identical purchases)", () => {
    const read = readCsv(fixture("bank-utf8.csv"));
    const noId = {
      ...suggestMapping(read.header!.cells)!,
      externalIdColumn: undefined,
    } as ImportMapping;
    delete (noId as { externalIdColumn?: number }).externalIdColumn;
    const p = previewImport(read, noId, "acc");
    expect(
      p.duplicates.filter((d) => d.verdict === "possible_duplicate").map((d) => d.line),
    ).toEqual([5]);
  });
});

describe("importIdempotencyKey", () => {
  const bytes = fixture("bank-utf8.csv");
  it("is a stable sha256 hex", () => {
    const k = importIdempotencyKey(bytes, "acc-1", signedMapping);
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(importIdempotencyKey(bytes, "acc-1", signedMapping)).toBe(k);
  });
  it("ignores key order and the headers snapshot in the mapping", () => {
    const reordered = {
      descriptionColumn: 1,
      amount: { negativeIs: "outflow", column: 2, kind: "signed" },
      dateColumn: 0,
      dateOrder: "auto",
      hasHeader: true,
      version: 1,
    } as ImportMapping;
    expect(importIdempotencyKey(bytes, "a", reordered)).toBe(
      importIdempotencyKey(bytes, "a", signedMapping),
    );
    expect(importIdempotencyKey(bytes, "a", { ...signedMapping, headers: ["x"] })).toBe(
      importIdempotencyKey(bytes, "a", signedMapping),
    );
  });
  it("changes with file content, account and mapping", () => {
    const k = importIdempotencyKey(bytes, "a", signedMapping);
    const other = new Uint8Array(bytes);
    other[other.length - 2] = (other[other.length - 2] ?? 0) ^ 1;
    expect(importIdempotencyKey(other, "a", signedMapping)).not.toBe(k);
    expect(importIdempotencyKey(bytes, "b", signedMapping)).not.toBe(k);
    expect(importIdempotencyKey(bytes, "a", { ...signedMapping, dateOrder: "dmy" })).not.toBe(k);
    expect(importIdempotencyKey(bytes, "a", { ...signedMapping, encoding: "shift_jis" })).not.toBe(
      k,
    );
  });
  it("does not collide on field boundary shifts", () => {
    expect(importIdempotencyKey(enc("x"), "ab", signedMapping)).not.toBe(
      importIdempotencyKey(enc("x"), "a", signedMapping),
    );
  });
});
