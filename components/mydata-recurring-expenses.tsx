"use client";

import * as React from "react";
import { toast } from "sonner";
import { DownloadIcon, SettingsIcon } from "lucide-react";

import {
  deleteExpenseDocumentAction,
  importExpensesFromMyDataAction,
  listExpenseMonthsAction,
  saveExpenseDraftAction,
  skipExpenseMonthAction,
  updateRecurringExpenseAction,
  type ExpenseMonthsData,
} from "@/app/protected/teacher/expense-mydata-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getErrorMessage } from "@/lib/expected-error";
import { formatEuro } from "@/lib/format-currency";
import {
  buildMonthGrid,
  expensesShown,
  type ExpenseMonthCell,
  type ExpenseMonthStatus,
} from "@/lib/mydata/expense-months";
import { athensToday } from "@/lib/push/athens-time";
import type { MyDataExpenseDocument, RecurringExpense } from "@/lib/types/database";

const STATUS_LABELS: Record<ExpenseMonthStatus, string> = {
  missing: "Missing",
  draft: "Draft",
  skipped: "Skipped",
  sent: "Sent",
  failed: "Failed",
};

const STATUS_CLASSES: Record<ExpenseMonthStatus, string> = {
  missing: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100",
  draft: "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-100",
  skipped: "border-muted bg-muted text-muted-foreground",
  sent: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100",
  failed: "border-red-300 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100",
};

const MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

function monthLabel(period: string): string {
  return MONTH_FORMAT.format(new Date(`${period}T00:00:00Z`));
}

function dateLabel(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

type DraftForm = {
  seq: number;
  amount: string;
  paymentDate: string;
  proofReference: string;
  proofUrl: string;
  notes: string;
};

function draftFormFor(
  expense: RecurringExpense,
  period: string,
  doc: MyDataExpenseDocument | undefined,
  seq: number,
): DraftForm {
  return {
    seq,
    amount: doc?.amount != null ? String(doc.amount) : expense.default_amount != null ? String(expense.default_amount) : "",
    paymentDate: doc?.payment_date ?? period,
    proofReference: doc?.proof_reference ?? "",
    proofUrl: doc?.proof_url ?? "",
    notes: doc?.notes ?? "",
  };
}

type Selected = { expense: RecurringExpense; period: string };

export function MyDataRecurringExpenses({
  initialData,
}: {
  initialData: ExpenseMonthsData | null;
}) {
  const [data, setData] = React.useState(initialData);
  const [selected, setSelected] = React.useState<Selected | null>(null);
  const [form, setForm] = React.useState<DraftForm | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [showSettings, setShowSettings] = React.useState(false);

  const today = athensToday();
  const shown = React.useMemo(
    () => (data ? expensesShown(data.recurring, data.documents) : []),
    [data],
  );
  const rows = React.useMemo(
    () => (data ? buildMonthGrid(shown, data.documents, today) : []),
    [data, shown, today],
  );
  const overdueCount = rows.reduce(
    (count, row) => count + row.cells.filter((cell) => cell?.overdue).length,
    0,
  );

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try {
      await work();
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, fallback));
    } finally {
      setBusy(false);
    }
  };

  const reload = () =>
    run(async () => setData(await listExpenseMonthsAction()), "Failed to load the recurring expenses");

  const replaceDocument = (doc: MyDataExpenseDocument) =>
    setData((prev) =>
      prev
        ? { ...prev, documents: [...prev.documents.filter((d) => d.id !== doc.id), doc] }
        : prev,
    );

  const selectedCell: ExpenseMonthCell | null = React.useMemo(() => {
    if (!selected) return null;
    const row = rows.find((r) => r.period === selected.period);
    const index = shown.findIndex((e) => e.id === selected.expense.id);
    return row && index >= 0 ? row.cells[index] : null;
  }, [rows, selected, shown]);

  const openCell = (expense: RecurringExpense, period: string, cell: ExpenseMonthCell) => {
    const editable = cell.documents.find((doc) => !doc.mark && doc.status !== "skipped");
    const hasActive = cell.documents.some((doc) => doc.status !== "cancelled");
    setSelected({ expense, period });
    if (editable) {
      setForm(draftFormFor(expense, period, editable, editable.seq));
    } else if (!hasActive) {
      // Missing, or only cancelled documents: start a fresh one.
      const nextSeq = cell.documents.reduce((max, doc) => Math.max(max, doc.seq), 0) + 1;
      setForm(draftFormFor(expense, period, undefined, nextSeq));
    } else {
      setForm(null);
    }
  };

  const closeDialog = () => {
    setSelected(null);
    setForm(null);
  };

  const saveDraft = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected || !form) return;
    void run(async () => {
      const doc = await saveExpenseDraftAction({
        recurringExpenseId: selected.expense.id,
        period: selected.period,
        seq: form.seq,
        amount: Number.parseFloat(form.amount.replace(",", ".")),
        paymentDate: form.paymentDate,
        proofReference: form.proofReference,
        proofUrl: form.proofUrl,
        notes: form.notes,
      });
      replaceDocument(doc);
      toast.success("Draft saved");
      closeDialog();
    }, "Failed to save the draft");
  };

  const skipMonth = () => {
    if (!selected) return;
    void run(async () => {
      replaceDocument(await skipExpenseMonthAction(selected.expense.id, selected.period));
      toast.success("Month marked as no payment");
      closeDialog();
    }, "Failed to skip the month");
  };

  const removeDocument = (doc: MyDataExpenseDocument) =>
    void run(async () => {
      await deleteExpenseDocumentAction(doc.id);
      setData((prev) => (prev ? { ...prev, documents: prev.documents.filter((d) => d.id !== doc.id) } : prev));
      toast.success(doc.status === "skipped" ? "Skip undone" : "Draft removed");
      closeDialog();
    }, "Failed to remove it");

  const addPayment = () => {
    if (!selected || !selectedCell) return;
    const nextSeq = selectedCell.documents.reduce((max, doc) => Math.max(max, doc.seq), 0) + 1;
    setForm(draftFormFor(selected.expense, selected.period, undefined, nextSeq));
  };

  const importFromMyData = () =>
    void run(async () => {
      const result = await importExpensesFromMyDataAction();
      setData(result.data);
      const plural = (n: number) => (n === 1 ? "" : "s");
      const parts = [
        result.imported ? `imported ${result.imported} document${plural(result.imported)}` : "",
        result.moved ? `moved ${result.moved} to the month in their AA` : "",
      ].filter(Boolean);
      toast.success(
        parts.length
          ? `myDATA: ${parts.join(", ")}`
          : result.alreadyOnFile
            ? "Everything in myDATA is already here"
            : "No rent, κοινόχρηστα or e-ΕΦΚΑ documents found in myDATA",
      );
    }, "Failed to import from myDATA");

  if (!data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>myDATA: recurring expenses</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-muted-foreground">Couldn&apos;t load the recurring expenses.</p>
          <Button type="button" variant="outline" onClick={() => void reload()} disabled={busy}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <CardTitle>myDATA: recurring expenses</CardTitle>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowSettings((v) => !v)}>
              <SettingsIcon className="size-4" />
              Setup
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={importFromMyData} disabled={busy}>
              <DownloadIcon className="size-4" />
              Import from myDATA
            </Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Rent, κοινόχρηστα and e-ΕΦΚΑ have no supplier reporting them, so you send them yourself. Each
          quarter is due by the end of the following month. Enter them in myAADE for now, then import them
          here.
        </p>
        {overdueCount > 0 ? (
          <p className="text-sm font-medium text-red-700 dark:text-red-400">
            {overdueCount} past the deadline: send them as soon as you can.
          </p>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {showSettings ? (
          <div className="space-y-3">
            {data.recurring.map((expense) => (
              <RecurringExpenseSettings
                key={expense.id}
                expense={expense}
                onSaved={(updated) =>
                  setData((prev) =>
                    prev
                      ? { ...prev, recurring: prev.recurring.map((e) => (e.id === updated.id ? updated : e)) }
                      : prev,
                  )
                }
              />
            ))}
          </div>
        ) : null}

        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No recurring expenses are switched on.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="py-2 pr-3 font-medium">Month</th>
                  {shown.map((expense) => (
                    <th key={expense.id} className="py-2 pr-3 font-medium">
                      {expense.label}
                      <span className="block text-xs font-normal text-muted-foreground">{expense.invoice_type}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.period} className="border-b last:border-0">
                    <td className="py-2 pr-3 align-top">
                      {monthLabel(row.period)}
                      <span className="block text-xs text-muted-foreground">
                        {row.quarter} · due {dateLabel(row.deadline)}
                      </span>
                    </td>
                    {row.cells.map((cell, index) => {
                      const expense = shown[index];
                      if (!cell) {
                        return <td key={expense.id} className="py-2 pr-3 text-muted-foreground">—</td>;
                      }
                      const amounts = cell.documents
                        .filter((doc) => doc.status !== "cancelled" && doc.amount != null)
                        .reduce((sum, doc) => sum + (doc.amount ?? 0), 0);
                      return (
                        <td key={expense.id} className="py-2 pr-3 align-top">
                          <button
                            type="button"
                            className="flex flex-col items-start gap-1 rounded-md text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => openCell(expense, row.period, cell)}
                            aria-label={`${expense.label}, ${monthLabel(row.period)}: ${STATUS_LABELS[cell.status]}${cell.overdue ? ", overdue" : ""}`}
                          >
                            <Badge variant="outline" className={STATUS_CLASSES[cell.status]}>
                              {STATUS_LABELS[cell.status]}
                            </Badge>
                            {cell.overdue ? (
                              <span className="text-xs font-medium text-red-700 dark:text-red-400">Overdue</span>
                            ) : null}
                            {amounts > 0 ? <span className="text-xs text-muted-foreground">{formatEuro(amounts)}</span> : null}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <Dialog open={selected !== null} onOpenChange={(open) => (open ? null : closeDialog())}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          {selected ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selected.expense.label}, {monthLabel(selected.period)}
                </DialogTitle>
                <DialogDescription>
                  Type {selected.expense.invoice_type} · {selected.expense.expense_category} ·{" "}
                  {selected.expense.e3_code}
                </DialogDescription>
              </DialogHeader>

              {selectedCell?.documents.length ? (
                <ul className="space-y-2 text-sm">
                  {selectedCell.documents.map((doc) => (
                    <li key={doc.id} className="rounded-md border p-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          {doc.status === "skipped"
                            ? "No payment this month"
                            : `Payment ${doc.seq}${doc.amount != null ? ` · ${formatEuro(doc.amount)}` : ""}`}
                        </span>
                        <Badge variant="outline">{doc.status}</Badge>
                      </div>
                      {doc.payment_date && doc.status !== "skipped" ? (
                        <p className="text-muted-foreground">Paid {dateLabel(doc.payment_date)}</p>
                      ) : null}
                      {doc.mark ? <p className="text-muted-foreground">MARK {doc.mark}{doc.imported ? " (entered in myAADE)" : ""}</p> : null}
                      {doc.cancellation_mark ? <p className="text-muted-foreground">Cancelled, MARK {doc.cancellation_mark}</p> : null}
                      {doc.proof_reference ? <p className="text-muted-foreground">Bank ref. {doc.proof_reference}</p> : null}
                      {doc.proof_url ? (
                        <a href={doc.proof_url} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                          Proof of payment
                        </a>
                      ) : null}
                      {doc.error ? <p className="text-red-700 dark:text-red-400">{doc.error}</p> : null}
                      {!doc.mark && (doc.status === "skipped" || doc.status === "draft") ? (
                        <Button type="button" variant="ghost" size="sm" className="mt-1" disabled={busy} onClick={() => removeDocument(doc)}>
                          {doc.status === "skipped" ? "Undo skip" : "Remove draft"}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}

              {form ? (
                <form className="space-y-3" onSubmit={saveDraft}>
                  {form.seq > 1 ? <p className="text-sm font-medium">Payment {form.seq} this month</p> : null}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="recurring-amount">Amount (€)</Label>
                      <Input
                        id="recurring-amount"
                        inputMode="decimal"
                        required
                        value={form.amount}
                        onChange={(e) => setForm({ ...form, amount: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="recurring-date">Bank payment date</Label>
                      <Input
                        id="recurring-date"
                        type="date"
                        required
                        value={form.paymentDate}
                        onChange={(e) => setForm({ ...form, paymentDate: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="recurring-reference">Bank reference</Label>
                    <Input
                      id="recurring-reference"
                      value={form.proofReference}
                      onChange={(e) => setForm({ ...form, proofReference: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="recurring-proof">Proof link (e.g. Google Drive)</Label>
                    <Input
                      id="recurring-proof"
                      type="url"
                      placeholder="https://"
                      value={form.proofUrl}
                      onChange={(e) => setForm({ ...form, proofUrl: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="recurring-notes">Notes</Label>
                    <Input
                      id="recurring-notes"
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Sending to myDATA from here comes next. For now, enter it in myAADE and use Import.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" disabled={busy}>Save draft</Button>
                    {form.seq === 1 && !selectedCell?.documents.some((doc) => doc.status === "skipped") ? (
                      <Button type="button" variant="outline" disabled={busy} onClick={skipMonth}>
                        No payment this month
                      </Button>
                    ) : null}
                  </div>
                </form>
              ) : selectedCell && selectedCell.status === "sent" ? (
                <Button type="button" variant="outline" onClick={addPayment}>
                  Add another payment this month
                </Button>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function RecurringExpenseSettings({
  expense,
  onSaved,
}: {
  expense: RecurringExpense;
  onSaved: (expense: RecurringExpense) => void;
}) {
  const [afm, setAfm] = React.useState(expense.counterpart_afm ?? "");
  const [name, setName] = React.useState(expense.counterpart_name ?? "");
  const [amount, setAmount] = React.useState(expense.default_amount != null ? String(expense.default_amount) : "");
  const [active, setActive] = React.useState(expense.active);
  const [saving, setSaving] = React.useState(false);
  const id = `recurring-${expense.kind}`;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      onSaved(
        await updateRecurringExpenseAction(expense.id, {
          counterpartAfm: afm,
          counterpartName: name,
          defaultAmount: amount.trim() ? Number.parseFloat(amount.replace(",", ".")) : null,
          active,
        }),
      );
      toast.success(`${expense.label} saved`);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, "Failed to save"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-2 rounded-md border p-3">
      <p className="text-sm font-medium">
        {expense.label} <span className="font-normal text-muted-foreground">({expense.invoice_type}, from {dateLabel(expense.starts_on)})</span>
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={`${id}-name`}>Paid to</Label>
          <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-afm`}>Their ΑΦΜ</Label>
          <Input id={`${id}-afm`} inputMode="numeric" maxLength={9} value={afm} onChange={(e) => setAfm(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-amount`}>Usual amount (€)</Label>
          <Input id={`${id}-amount`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Track this expense
        </label>
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Saving..." : "Save"}
        </Button>
      </div>
    </form>
  );
}
