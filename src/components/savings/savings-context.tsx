"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Result } from "@/contracts";
import type {
  SavingsCalcInput,
  SavingsCalcVM,
  SavingsSolveInput,
  SavingsSolveVM,
  TaxKind,
} from "@/contracts/savings";
import type { LocalDate } from "@/domain/dates";
import { formatMoney, type Currency } from "@/domain/money";
import { useMoneyEpoch } from "@/components/providers/currency-provider";
import { defaultDraft, inputKey, parseDraft, type SavingsDraft } from "./draft-model";

/** Server action truyền từ page (D2: UI chỉ gọi action qua chữ ký hợp đồng). */
export interface SavingsCalcActions {
  calculate: (input: SavingsCalcInput) => Promise<Result<SavingsCalcVM>>;
  solve: (input: SavingsSolveInput) => Promise<Result<SavingsSolveVM>>;
}

interface SavingsContextValue {
  today: LocalDate;
  /** Đơn vị tiền hiện tại của ứng dụng (D18), cho ô nhập và xem trước. */
  currency: Currency;
  money: (value: number) => string;
  draft: SavingsDraft;
  setDraft: (update: (d: SavingsDraft) => SavingsDraft) => void;
  replaceDraft: (d: SavingsDraft) => void;
  /** Kết quả gần nhất (của phiên) và khóa đầu vào đã dùng. */
  result: SavingsCalcVM | null;
  resultKey: string;
  setResult: (vm: SavingsCalcVM | null, key: string) => void;
  /** Đầu vào đã đổi sau lần tính gần nhất → "Cần tính lại". */
  stale: boolean;
  hydrated: boolean;
}

const Ctx = createContext<SavingsContextValue | null>(null);
const STORAGE_KEY = "so-tien:tiet-kiem:nhap";

/**
 * Giữ đầu vào nháp và kết quả gần nhất trong phiên (sessionStorage) để chuyển giữa các tab
 * Máy tính / So sánh / Tính ngược / Đáo hạn mà không mất dữ liệu (savings-spec "Điều hướng").
 * Tiền, lãi suất và tên quỹ không đưa vào URL.
 */
export function SavingsProvider({
  today,
  currency,
  defaultTaxKind,
  children,
}: {
  today: LocalDate;
  currency: Currency;
  defaultTaxKind: TaxKind;
  children: React.ReactNode;
}) {
  const moneyEpoch = useMoneyEpoch();
  const [draft, setDraftState] = useState<SavingsDraft>(() =>
    defaultDraft(today, defaultTaxKind, currency),
  );
  const [result, setResultState] = useState<SavingsCalcVM | null>(null);
  const [resultKey, setResultKey] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as {
          moneyEpoch?: number;
          currency?: Currency;
          draft?: Partial<SavingsDraft>;
          result?: SavingsCalcVM | null;
          resultKey?: string;
        };
        if (saved.moneyEpoch === moneyEpoch && saved.currency === currency) {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- khôi phục phiên một lần sau hydrate
          if (saved.draft) setDraftState((d) => ({ ...d, legacySchedule: true, ...saved.draft }));
          if (saved.result?.currency === currency) {
            setResultState(saved.result);
            setResultKey(saved.resultKey ?? "");
          }
        }
      }
    } catch {
      /* sessionStorage có thể bị chặn: dùng mặc định */
    }
    setHydrated(true);
  }, [currency, moneyEpoch]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ currency, moneyEpoch, draft, result, resultKey }),
      );
    } catch {
      /* bỏ qua: hết chỗ hoặc bị chặn */
    }
  }, [currency, moneyEpoch, draft, result, resultKey, hydrated]);

  const setDraft = useCallback((update: (d: SavingsDraft) => SavingsDraft) => {
    setDraftState((d) => update(d));
  }, []);
  const setResult = useCallback((vm: SavingsCalcVM | null, key: string) => {
    setResultState(vm);
    setResultKey(key);
  }, []);

  const currentKey = useMemo(() => inputKey(parseDraft(draft, currency).input), [draft, currency]);
  const value = useMemo<SavingsContextValue>(
    () => ({
      today,
      currency,
      money: (value: number) => formatMoney(value, currency),
      draft,
      setDraft,
      replaceDraft: (d) => setDraftState(d),
      result,
      resultKey,
      setResult,
      stale: result !== null && (currentKey !== resultKey || result.currency !== currency),
      hydrated,
    }),
    [today, currency, draft, setDraft, result, resultKey, setResult, currentKey, hydrated],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSavings(): SavingsContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSavings phải nằm trong SavingsProvider");
  return v;
}
