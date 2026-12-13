"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import type { Result } from "@/contracts";
import type {
  ArchivePersonInput,
  CreatePersonInput,
  PeopleBalancesVM,
  PersonRef,
} from "@/contracts/wave3";
import { KpiCard } from "@/components/common/kpi-card";
import { TextLink } from "@/components/common/text-link";
import { Field, FormError } from "@/components/forms/field";
import { EmptyState } from "@/components/states/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { firstError, focusFirstInvalid, useActionForm } from "@/hooks/use-action-form";
import { personStatus } from "./sharing-labels";

export interface PeopleActions {
  createPerson: (input: CreatePersonInput) => Promise<Result<PersonRef>>;
  archivePerson: (input: ArchivePersonInput) => Promise<Result<PersonRef>>;
}

/** Danh sách người chi hộ/chia tiền và số còn cần nhận (wave3-spec §4). */
export function PeopleView({ vm, actions }: { vm: PeopleBalancesVM; actions: PeopleActions }) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  const [localError, setLocalError] = useState<string | undefined>();
  const active = vm.people.filter((p) => !p.archived);
  const archived = vm.people.filter((p) => p.archived);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setLocalError("Nhập tên");
      return focusFirstInvalid(formRef.current);
    }
    setLocalError(undefined);
    const r = await form.run(() => actions.createPerson({ name: name.trim() }));
    if (r?.ok) {
      toast.success(`Đã thêm ${r.data.name}.`);
      setName("");
      router.refresh();
    } else focusFirstInvalid(formRef.current);
  };

  const archive = async (p: PersonRef, archivedNext: boolean) => {
    try {
      const r = await actions.archivePerson({ id: p.id, archived: archivedNext });
      if (r.ok) {
        toast.success(archivedNext ? `Đã lưu trữ ${p.name}.` : `Đã đưa ${p.name} vào sử dụng lại.`);
        router.refresh();
      } else toast.error(`Chưa lưu được thay đổi. ${r.error.message}`);
    } catch {
      toast.error("Chưa lưu được thay đổi.");
    }
  };

  const row = (p: PeopleBalancesVM["people"][number]) => {
    const status = personStatus(p.owed, p.received, p.outstanding, p.name, money.currency);
    return (
      <li
        key={p.id}
        className="flex flex-col gap-1 px-4 py-3 md:grid md:grid-cols-[1.5fr_1fr_1fr_1fr_auto] md:items-center md:gap-3"
      >
        <span className="flex items-center gap-2 font-medium">
          {p.name}
          {p.archived ? <Badge variant="outline">Đã lưu trữ</Badge> : null}
        </span>
        <span className="num text-sm md:text-right">
          <span className="text-muted-foreground md:sr-only">Phải trả </span>
          {money.format(p.owed)}
        </span>
        <span className="num text-sm md:text-right">
          <span className="text-muted-foreground md:sr-only">Đã nhận </span>
          {money.format(p.received)}
        </span>
        <span className="num text-sm font-semibold md:text-right">
          <span className="font-normal text-muted-foreground md:sr-only">Còn cần nhận </span>
          {money.format(Math.max(0, p.outstanding))}
          <span className="block text-caption font-medium text-muted-foreground">{status}</span>
        </span>
        <Button
          type="button"
          variant="ghost"
          className="self-start md:self-auto"
          onClick={() => archive(p, !p.archived)}
        >
          {p.archived ? "Đưa vào sử dụng lại" : "Lưu trữ"}
          <span className="sr-only"> {p.name}</span>
        </Button>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          testId="people-outstanding"
          label="Còn cần nhận"
          value={money.format(vm.people.reduce((a, p) => a + Math.max(0, p.outstanding), 0))}
          caption={(() => {
            const back = vm.people.reduce((a, p) => a + Math.max(0, -p.outstanding), 0);
            return back > 0
              ? `Tổng các phần người khác còn phải trả bạn. Cần trả lại ${money.format(back)} cho người đã trả dư sau hoàn tiền.`
              : "Tổng các phần người khác còn phải trả bạn.";
          })()}
        />
        <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-sm lg:col-span-2">
          <h2 className="font-semibold">Ghi chi hộ hoặc chia tiền</h2>
          <p className="text-muted-foreground">
            Mở một khoản chi trong Giao dịch, chọn Chi tiết rồi chọn Chi hộ, Chia tiền hoặc Ghi hoàn
            tiền. Khoản nhận lại làm giảm số đang chờ nhận của người đó, không giảm phần của bạn lần
            thứ hai.
          </p>
          <TextLink href="/giao-dich?type=expense" className="self-start">
            Chọn khoản chi
          </TextLink>
        </section>
      </div>

      <form
        ref={formRef}
        noValidate
        onSubmit={add}
        aria-label="Thêm người"
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
      >
        <Field
          label="Người"
          error={localError ?? firstError(form.fieldErrors, "name")}
          className="sm:w-72"
        >
          {(p) => (
            <Input
              {...p}
              value={name}
              maxLength={40}
              placeholder="Ví dụ: Bạn A"
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" disabled={form.pending}>
          <Plus aria-hidden="true" />
          {form.pending ? "Đang lưu…" : "Thêm người"}
        </Button>
      </form>
      <FormError message={form.formError} />

      {vm.people.length === 0 ? (
        <EmptyState
          title="Chưa có ai trong danh sách chi hộ."
          action={
            <Button asChild variant="outline">
              <Link href="/giao-dich?type=expense">Chọn khoản chi</Link>
            </Button>
          }
        />
      ) : (
        <section aria-labelledby="people-heading" className="flex flex-col gap-2">
          <h2 id="people-heading" className="text-block font-[650] lg:text-block-lg">
            Người tham gia
          </h2>
          <ul
            className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
            data-testid="people-list"
          >
            <li
              className="hidden grid-cols-[1.5fr_1fr_1fr_1fr_auto] gap-3 bg-muted px-4 py-2 text-sm font-semibold md:grid"
              aria-hidden="true"
            >
              <span>Người</span>
              <span className="text-right">Phải trả</span>
              <span className="text-right">Đã nhận</span>
              <span className="text-right">Còn cần nhận</span>
              <span className="w-20" />
            </li>
            {active.map(row)}
            {archived.map(row)}
          </ul>
        </section>
      )}
    </div>
  );
}
