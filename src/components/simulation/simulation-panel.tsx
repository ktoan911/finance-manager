"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { AccountRef, CategoryRef } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/cashflow/w2-ui";
import { DiscardSimulationDialog, SimulationForm, type SimulationActions } from "./simulation-form";

interface Common {
  today: LocalDate;
  nextPayday: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  cardsWithSchedule: string[];
  actions: SimulationActions;
}

/** Ngăn mô phỏng cạnh biểu đồ (desktop). Đóng trả focus cho nút mở; nháp mất khi đóng. */
export function SimulationPanel({
  open,
  onOpenChange,
  ...props
}: Common & { open: boolean; onOpenChange: (o: boolean) => void }) {
  const dirty = useRef(false);
  const [discard, setDiscard] = useState(false);
  return (
    <>
      <SidePanel
        open={open}
        onOpenChange={onOpenChange}
        title="Nếu mua món này?"
        testId="simulation-panel"
        wide
        guardClose={() => {
          if (dirty.current) setDiscard(true);
          return dirty.current;
        }}
      >
        {open ? (
          <SimulationForm
            {...props}
            onDirtyChange={(d) => {
              dirty.current = d;
            }}
            onClose={() => {
              if (dirty.current) setDiscard(true);
              else onOpenChange(false);
            }}
          />
        ) : null}
      </SidePanel>
      <DiscardSimulationDialog
        open={discard}
        onOpenChange={setDiscard}
        onDiscard={() => {
          dirty.current = false;
          setDiscard(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}

/** Màn hình riêng trên mobile: `/dong-tien/mo-phong`. */
export function SimulationScreen(props: Common) {
  const router = useRouter();
  const dirty = useRef(false);
  const [discard, setDiscard] = useState(false);
  const back = () => router.push("/dong-tien?tab=ke-hoach");
  const requestBack = () => (dirty.current ? setDiscard(true) : back());
  return (
    // UI2-4: toàn màn hình trên mobile (che thanh dưới và nút Thêm giao dịch), nội dung cuộn riêng,
    // thanh Hủy / Tiếp tục có đệm vùng an toàn.
    <div className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-background px-4 pt-4 lg:static lg:z-auto lg:mx-auto lg:w-full lg:max-w-2xl lg:overflow-visible lg:p-0">
      <header className="mb-4 flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Quay lại"
          onClick={requestBack}
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <h1 className="type-page font-bold tracking-tight lg:type-page-lg">Nếu mua món này?</h1>
      </header>
      <SimulationForm
        {...props}
        onDirtyChange={(d) => {
          dirty.current = d;
        }}
        onClose={requestBack}
      />
      <DiscardSimulationDialog
        open={discard}
        onOpenChange={setDiscard}
        onDiscard={() => {
          dirty.current = false;
          setDiscard(false);
          back();
        }}
      />
    </div>
  );
}
