import { describe, expect, it } from "vitest";
import {
  BACKUP_FORMAT,
  MigratorRegistryError,
  createBackupEnvelope,
  createMigratorRegistry,
  findBackupIssues,
  parseBackup,
  previewRestore,
  serializeBackup,
  summarizeBackup,
  type BackupData,
  type BackupSpec,
  type ReferenceRule,
} from "./index";

const references: ReferenceRule[] = [
  { table: "transactions", field: "accountId", refTable: "accounts" },
  { table: "transactions", field: "toAccountId", refTable: "accounts", nullable: true },
  { table: "transactionSplits", field: "transactionId", refTable: "transactions" },
  { table: "transactionSplits", field: "categoryId", refTable: "categories" },
];

const fixtureData = (): BackupData => ({
  accounts: [
    { id: "acc-bank", name: "Ngân hàng chính", type: "bank", archivedAt: null },
    { id: "acc-cash", name: "Tiền mặt", type: "cash", archivedAt: 1_765_000_000_000 },
  ],
  categories: [{ id: "cat-food", name: "Ăn ngoài", spendingGroup: "flexible" }],
  transactions: [
    {
      id: "tx1",
      type: "expense",
      date: "2026-12-13",
      amount: 6000,
      accountId: "acc-cash",
      toAccountId: null,
      merchant: "Quán cơm A 銀行",
    },
    {
      id: "tx2",
      type: "transfer",
      date: "2026-12-14",
      amount: 3000,
      accountId: "acc-bank",
      toAccountId: "acc-cash",
    },
  ],
  transactionSplits: [{ id: "sp1", transactionId: "tx1", categoryId: "cat-food", amount: 6000 }],
  plannedItems: [],
});

const v1to2 = {
  from: 1,
  to: 2,
  description: "đổi tên merchant → payee",
  migrate: (d: BackupData): BackupData => ({
    ...d,
    transactions: d.transactions!.map((t) => {
      const { merchant, ...rest } = t as Record<string, unknown>;
      return { ...rest, payee: merchant };
    }),
  }),
};

const spec = (over: Partial<BackupSpec> = {}): BackupSpec => ({
  currentVersion: 1,
  registry: createMigratorRegistry(),
  requiredTables: ["accounts", "categories", "transactions", "transactionSplits", "plannedItems"],
  references,
  ...over,
});

const file = (over: Record<string, unknown> = {}, data: BackupData = fixtureData()) =>
  JSON.stringify({
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    exportedAt: "2026-12-13T09:30:00.000Z",
    appVersion: "0.1.0",
    data,
    ...over,
  });

describe("envelope", () => {
  it("creates an envelope with ISO exportedAt from a Date", () => {
    const env = createBackupEnvelope({
      schemaVersion: 1,
      exportedAt: new Date("2026-12-13T09:30:00Z"),
      appVersion: "0.1.0",
      data: fixtureData(),
    });
    expect(env).toMatchObject({
      format: "so-tien-backup",
      schemaVersion: 1,
      exportedAt: "2026-12-13T09:30:00.000Z",
      appVersion: "0.1.0",
    });
  });
  it("rejects bad inputs", () => {
    const mk = (o: object) => () =>
      createBackupEnvelope({
        schemaVersion: 1,
        exportedAt: "2026-12-13T00:00:00Z",
        appVersion: "1",
        data: {},
        ...o,
      });
    expect(mk({ schemaVersion: 0 })).toThrow();
    expect(mk({ schemaVersion: 1.5 })).toThrow();
    expect(mk({ exportedAt: "yesterday" })).toThrow();
    expect(mk({ appVersion: "" })).toThrow();
    expect(mk({ data: { t: "x" } })).toThrow();
  });
});

describe("round trip", () => {
  it("serialize → parse yields identical data, summary and no issues (Vietnamese/Japanese intact)", () => {
    const env = createBackupEnvelope({
      schemaVersion: 1,
      exportedAt: new Date("2026-12-13T09:30:00Z"),
      appVersion: "0.1.0",
      data: fixtureData(),
    });
    const r = parseBackup(serializeBackup(env), spec());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.envelope).toEqual(env);
    expect(r.restorable).toBe(true);
    expect(r.issues).toEqual([]);
    expect(r.migrations).toEqual([]);
    expect(r.summary.totalRecords).toBe(2 + 1 + 2 + 1 + 0);
    expect(r.summary.tables).toEqual([
      { table: "accounts", count: 2 },
      { table: "categories", count: 1 },
      { table: "plannedItems", count: 0 },
      { table: "transactionSplits", count: 1 },
      { table: "transactions", count: 2 },
    ]);
    expect((r.envelope.data.transactions![0] as { merchant: string }).merchant).toBe(
      "Quán cơm A 銀行",
    );
    // Chu trình thứ hai ổn định
    const again = parseBackup(serializeBackup(r.envelope), spec());
    expect(again.ok && again.envelope).toEqual(env);
  });
  it("accepts a BOM-prefixed file and an already-parsed object", () => {
    expect(parseBackup("﻿" + file(), spec()).ok).toBe(true);
    expect(parseBackup(JSON.parse(file()), spec()).ok).toBe(true);
  });
});

describe("corrupt files", () => {
  it("invalid JSON", () => {
    expect(parseBackup("{nope", spec())).toEqual({
      ok: false,
      error: { code: "invalid_json", message: "Không đọc được tệp JSON." },
    });
    expect(parseBackup("", spec())).toMatchObject({ ok: false, error: { code: "invalid_json" } });
  });
  it("wrong format", () => {
    for (const input of [file({ format: "other" }), "[]", "null", "42", '"x"']) {
      expect(parseBackup(input, spec())).toMatchObject({
        ok: false,
        error: { code: "wrong_format" },
      });
    }
  });
  it("invalid envelope names the field", () => {
    const r = parseBackup(file({ exportedAt: "hôm qua" }), spec());
    expect(r).toMatchObject({ ok: false, error: { code: "invalid_envelope" } });
    expect(!r.ok && r.error.message).toContain("exportedAt");
    expect(parseBackup(file({ schemaVersion: "1" }), spec())).toMatchObject({
      ok: false,
      error: { code: "invalid_envelope" },
    });
    expect(parseBackup(file({ data: null }), spec())).toMatchObject({
      ok: false,
      error: { code: "invalid_envelope" },
    });
    const noApp = JSON.parse(file());
    delete noApp.appVersion;
    expect(parseBackup(noApp, spec())).toMatchObject({
      ok: false,
      error: { code: "invalid_envelope" },
    });
  });
  it("missing table", () => {
    const d = fixtureData();
    delete d.categories;
    const r = parseBackup(file({}, d), spec());
    expect(r).toEqual({
      ok: false,
      error: {
        code: "missing_table",
        table: "categories",
        message: "Tệp thiếu nhóm dữ liệu categories.",
      },
    });
  });
  it("records without id or non-object records", () => {
    const d = fixtureData();
    d.accounts = [{ id: "a" }, { name: "no id" }];
    expect(parseBackup(file({}, d), spec())).toMatchObject({
      ok: false,
      error: { code: "invalid_records", table: "accounts", recordIndex: 1 },
    });
    d.accounts = ["str"];
    expect(parseBackup(file({}, d), spec())).toMatchObject({
      ok: false,
      error: { code: "invalid_records", recordIndex: 0 },
    });
  });
});

describe("cross references", () => {
  it("reports dangling references and keeps the preview (restorable=false)", () => {
    const d = fixtureData();
    d.transactionSplits = [
      { id: "sp1", transactionId: "ghost", categoryId: "cat-food", amount: 1 },
    ];
    d.transactions![1] = { ...(d.transactions![1] as object), toAccountId: "nope" };
    const r = parseBackup(file({}, d), spec());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.restorable).toBe(false);
    expect(r.issues.map((i) => [i.table, i.recordId, i.field, i.refId])).toEqual([
      ["transactions", "tx2", "toAccountId", "nope"],
      ["transactionSplits", "sp1", "transactionId", "ghost"],
    ]);
    expect(r.issues[1]?.message).toBe(
      "Bản ghi sp1 tham chiếu tới transactions ghost không tồn tại.",
    );
    expect(r.summary.totalRecords).toBeGreaterThan(0);
  });
  it("nullable references may be null/undefined; non-nullable may not", () => {
    const d = fixtureData();
    delete (d.transactions![0] as Record<string, unknown>).accountId;
    const issues = findBackupIssues(d, references);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      recordId: "tx1",
      field: "accountId",
      message: "Tệp thiếu accountId trong transactions (bản ghi tx1).",
    });
  });
  it("non-string reference values are dangling", () => {
    const d = fixtureData();
    (d.transactions![0] as Record<string, unknown>).accountId = 7;
    expect(findBackupIssues(d, references)[0]).toMatchObject({ refId: "7" });
  });
  it("reports duplicate ids", () => {
    const d = fixtureData();
    d.accounts!.push({ id: "acc-bank" });
    expect(findBackupIssues(d)).toEqual([
      {
        code: "duplicate_id",
        table: "accounts",
        recordId: "acc-bank",
        message: "Bản ghi acc-bank trong accounts bị trùng id.",
      },
    ]);
  });
});

describe("versions and migrators", () => {
  it("rejects newer files with the supported range", () => {
    const r = parseBackup(
      file({ schemaVersion: 5 }),
      spec({ currentVersion: 2, registry: createMigratorRegistry([v1to2]) }),
    );
    expect(r).toEqual({
      ok: false,
      error: {
        code: "version_too_new",
        fileVersion: 5,
        supported: { min: 1, max: 2 },
        message: "Phiên bản tệp 5 chưa được hỗ trợ. Có thể khôi phục các phiên bản 1–2.",
      },
    });
    const single = parseBackup(file({ schemaVersion: 2 }), spec());
    expect(!single.ok && single.error.message).toBe(
      "Phiên bản tệp 2 chưa được hỗ trợ. Có thể khôi phục các phiên bản 1.",
    );
  });
  it("accepts equal version without touching data", () => {
    const r = parseBackup(
      file({ schemaVersion: 2 }),
      spec({ currentVersion: 2, registry: createMigratorRegistry([v1to2]) }),
    );
    expect(r.ok && r.migrations).toEqual([]);
  });
  it("runs a migrator chain for older files and reports the steps", () => {
    const v2to3 = {
      from: 2,
      to: 3,
      migrate: (d: BackupData): BackupData => ({ ...d, extra: [{ id: "e1" }] }),
    };
    const registry = createMigratorRegistry([v2to3, v1to2]);
    const input = file({ schemaVersion: 1 });
    const r = parseBackup(
      input,
      spec({
        currentVersion: 3,
        registry,
        requiredTables: ["transactions", "extra"],
        references: [],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.envelope.schemaVersion).toBe(3);
    expect(r.fileVersion).toBe(1);
    expect(r.migrations).toEqual([
      { from: 1, to: 2, description: "đổi tên merchant → payee" },
      { from: 2, to: 3 },
    ]);
    expect((r.envelope.data.transactions![0] as Record<string, unknown>).payee).toBe(
      "Quán cơm A 銀行",
    );
    expect(r.envelope.data.extra).toEqual([{ id: "e1" }]);
    // dữ liệu đầu vào không bị sửa
    expect(JSON.parse(input).data.transactions[0].merchant).toBe("Quán cơm A 銀行");
  });
  it("rejects older files with no migration path (gap) and states the supported range", () => {
    const registry = createMigratorRegistry([{ from: 2, to: 3, migrate: (d) => d }]);
    const r = parseBackup(file({ schemaVersion: 1 }), spec({ currentVersion: 3, registry }));
    expect(r).toMatchObject({
      ok: false,
      error: {
        code: "version_too_old",
        fileVersion: 1,
        supported: { min: 2, max: 3 },
        message: "Phiên bản tệp 1 chưa được hỗ trợ. Có thể khôi phục các phiên bản 2–3.",
      },
    });
  });
  it("reports a failing migrator without throwing", () => {
    const registry = createMigratorRegistry([
      {
        from: 1,
        to: 2,
        migrate: () => {
          throw new Error("boom");
        },
      },
    ]);
    expect(parseBackup(file(), spec({ currentVersion: 2, registry }))).toMatchObject({
      ok: false,
      error: { code: "migration_failed", fileVersion: 1 },
    });
  });
  it("validates the registry", () => {
    const id = (d: BackupData) => d;
    expect(() => createMigratorRegistry([{ from: 2, to: 2, migrate: id }])).toThrow(
      MigratorRegistryError,
    );
    expect(() => createMigratorRegistry([{ from: 0, to: 1, migrate: id }])).toThrow(
      MigratorRegistryError,
    );
    expect(() =>
      createMigratorRegistry([
        { from: 1, to: 2, migrate: id },
        { from: 1, to: 3, migrate: id },
      ]),
    ).toThrow(MigratorRegistryError);
    const reg = createMigratorRegistry([
      { from: 1, to: 3, migrate: id },
      { from: 3, to: 4, migrate: id },
    ]);
    expect(reg.plan(1, 4)?.map((m) => m.to)).toEqual([3, 4]);
    expect(reg.plan(1, 3)?.map((m) => m.to)).toEqual([3]);
    expect(reg.plan(2, 4)).toBeNull();
    expect(reg.plan(4, 1)).toBeNull();
    expect(reg.plan(4, 4)).toEqual([]);
    expect(reg.oldestSupported(4)).toBe(1);
    expect(createMigratorRegistry().oldestSupported(3)).toBe(3);
  });
});

describe("previews", () => {
  it("summarizeBackup counts records per table sorted by name", () => {
    const env = createBackupEnvelope({
      schemaVersion: 1,
      exportedAt: "2026-12-13T00:00:00Z",
      appVersion: "0.1.0",
      data: fixtureData(),
    });
    const s = summarizeBackup(env);
    expect(s.tables[0]).toEqual({ table: "accounts", count: 2 });
    expect(s.totalRecords).toBe(6);
  });
  it("previewRestore shows added/replaced/removed per table, including tables missing on either side", () => {
    const env = createBackupEnvelope({
      schemaVersion: 1,
      exportedAt: "2026-12-13T00:00:00Z",
      appVersion: "0.1.0",
      data: fixtureData(),
    });
    const diff = previewRestore(env, {
      accounts: ["acc-bank", "old-acc"],
      transactions: [],
      legacy: ["l1", "l2"],
    });
    expect(diff.find((d) => d.table === "accounts")).toEqual({
      table: "accounts",
      current: 2,
      after: 2,
      added: 1,
      replaced: 1,
      removed: 1,
    });
    expect(diff.find((d) => d.table === "transactions")).toEqual({
      table: "transactions",
      current: 0,
      after: 2,
      added: 2,
      replaced: 0,
      removed: 0,
    });
    expect(diff.find((d) => d.table === "legacy")).toEqual({
      table: "legacy",
      current: 2,
      after: 0,
      added: 0,
      replaced: 0,
      removed: 2,
    });
    expect(diff.find((d) => d.table === "plannedItems")).toMatchObject({ current: 0, after: 0 });
    expect(diff.map((d) => d.table)).toEqual([...diff.map((d) => d.table)].sort());
  });
});
