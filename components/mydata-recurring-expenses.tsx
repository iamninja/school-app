"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  DownloadIcon,
  Loader2Icon,
  PlusIcon,
  SendIcon,
  SettingsIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";

import {
  cancelExpenseDocumentAction,
  checkProofLinkAction,
  deleteExpenseDocumentAction,
  importExpensesFromMyDataAction,
  listExpenseMonthsAction,
  saveExpenseDraftAction,
  sendExpenseDocumentAction,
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
  EXPENSE_E3_CODES,
  buildMonthGrid,
  documentAa,
  expensesShown,
  type ExpenseMonthCell,
  type ExpenseMonthStatus,
} from "@/lib/mydata/expense-months";
import { expenseLineComment } from "@/lib/mydata/expense-xml";
import { PROOF_LINK_MESSAGES, type ProofLinkCheck } from "@/lib/mydata/proof-link";
import { athensToday } from "@/lib/push/athens-time";
import type { ExpenseDocumentLine, MyDataExpenseDocument, RecurringExpense } from "@/lib/types/database";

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

const E3_LABELS: Record<string, string> = {
  E3_585_014: "E3_585_014 · rent",
  E3_585_016: "E3_585_016 · χαρτόσημο / κοινόχρηστα",
  E3_585_007: "E3_585_007 · e-ΕΦΚΑ",
};

type FormLine = { label: string; e3Code: string; amount: string };

type DraftForm = {
  seq: number;
  lines: FormLine[];
  paymentDate: string;
  proofReference: string;
  proofUrl: string;
  notes: string;
};

function parseAmount(value: string): number {
  return Number.parseFloat(value.replace(",", "."));
}

function formTotal(lines: FormLine[]): number {
  return lines.reduce((sum, line) => {
    const value = parseAmount(line.amount);
    return sum + (Number.isFinite(value) ? Math.round(value * 100) : 0);
  }, 0) / 100;
}

function formLines(lines: ExpenseDocumentLine[]): FormLine[] {
  return lines.map((line) => ({ label: line.label, e3Code: line.e3_code, amount: String(line.amount) }));
}

/**
 * A draft's lines: its own, else the latest document of the same expense
 * (rent's two lines, last month's κοινόχρηστα), else one line with the
 * usual amount.
 */
function draftFormFor(
  expense: RecurringExpense,
  period: string,
  doc: MyDataExpenseDocument | undefined,
  seq: number,
  previous: MyDataExpenseDocument | undefined,
): DraftForm {
  const lines = doc?.lines.length
    ? formLines(doc.lines)
    : doc?.amount != null
      ? [{ label: expense.label, e3Code: expense.e3_code, amount: String(doc.amount) }]
      : previous?.lines.length
        ? formLines(previous.lines)
        : [
            {
              label: expense.label,
              e3Code: expense.e3_code,
              amount: expense.default_amount != null ? String(expense.default_amount) : "",
            },
          ];
  return {
    seq,
    lines,
    paymentDate: doc?.payment_date ?? period,
    proofReference: doc?.proof_reference ?? "",
    proofUrl: doc?.proof_url ?? "",
    notes: doc?.notes ?? "",
  };
}

type Confirm = { kind: "send" | "cancel" | "correct"; doc: MyDataExpenseDocument };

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
  const [confirm, setConfirm] = React.useState<Confirm | null>(null);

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

  // The dashboard's tabs unmount this card, and initialData is from page
  // load: refresh on mount so a document sent earlier isn't shown as missing.
  React.useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => listExpenseMonthsAction())
      .then((fresh) => {
        if (active && fresh) setData(fresh);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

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

  const latestWithLines = (expenseId: string) =>
    data?.documents
      .filter((doc) => doc.recurring_expense_id === expenseId && doc.lines.length > 0)
      .sort((a, b) => b.period.localeCompare(a.period) || b.seq - a.seq)[0];

  const openCell = (expense: RecurringExpense, period: string, cell: ExpenseMonthCell) => {
    setConfirm(null);
    const editable = cell.documents.find((doc) => !doc.mark && doc.status !== "skipped");
    const hasActive = cell.documents.some((doc) => doc.status !== "cancelled");
    setSelected({ expense, period });
    if (editable) {
      // A saved draft (or a failed send) is shown with Send and Edit.
      setForm(null);
    } else if (!hasActive) {
      // Missing, or only cancelled documents: start a fresh one.
      const nextSeq = cell.documents.reduce((max, doc) => Math.max(max, doc.seq), 0) + 1;
      setForm(draftFormFor(expense, period, undefined, nextSeq, latestWithLines(expense.id)));
    } else {
      setForm(null);
    }
  };

  const closeDialog = () => {
    setSelected(null);
    setForm(null);
    setConfirm(null);
  };

  const saveDraft = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected || !form) return;
    void run(async () => {
      const doc = await saveExpenseDraftAction({
        recurringExpenseId: selected.expense.id,
        period: selected.period,
        seq: form.seq,
        lines: form.lines.map((line) => ({
          label: line.label,
          e3Code: line.e3Code,
          amount: parseAmount(line.amount),
        })),
        paymentDate: form.paymentDate,
        proofReference: form.proofReference,
        proofUrl: form.proofUrl,
        notes: form.notes,
      });
      replaceDocument(doc);
      toast.success("Draft saved: check it, then send it to myDATA");
      // Stay open, so the saved draft can be sent straight away.
      setForm(null);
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
    setForm(draftFormFor(selected.expense, selected.period, undefined, nextSeq, latestWithLines(selected.expense.id)));
  };

  const sendDocument = (doc: MyDataExpenseDocument) =>
    void run(async () => {
      const result = await sendExpenseDocumentAction(doc.id);
      setData(result.data);
      setConfirm(null);
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success("Sent to myDATA");
      }
    }, "Failed to send to myDATA");

  const cancelDocument = (doc: MyDataExpenseDocument, correct: boolean) =>
    void run(async () => {
      const fresh = await cancelExpenseDocumentAction(doc.id);
      setData(fresh);
      setConfirm(null);
      toast.success("Cancelled in myDATA");
      if (correct && selected) {
        // Correct = a new document for the month, starting from the old one.
        const nextSeq =
          fresh.documents
            .filter((d) => d.recurring_expense_id === doc.recurring_expense_id && d.period === doc.period)
            .reduce((max, d) => Math.max(max, d.seq), 0) + 1;
        setForm(draftFormFor(selected.expense, selected.period, { ...doc, status: "draft", mark: null }, nextSeq, undefined));
      }
    }, "Failed to cancel in myDATA");

  const updateLine = (index: number, patch: Partial<FormLine>) =>
    setForm((prev) =>
      prev ? { ...prev, lines: prev.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) } : prev,
    );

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
          quarter is due by the end of the following month. Fill in a month and send it from here, or enter
          it in myAADE and import it.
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
                      {doc.lines.length > 1 ? (
                        <ul className="text-muted-foreground">
                          {doc.lines.map((line, index) => (
                            <li key={index}>
                              {line.label}: {formatEuro(line.amount)} ({line.e3_code})
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {doc.environment === "sandbox" && doc.mark ? (
                        <p className="font-medium text-amber-700 dark:text-amber-400">Sandbox (test) MARK, not a real filing</p>
                      ) : null}
                      {confirm ? null : (
                      <div className="mt-1 flex flex-wrap gap-2">
                        {!doc.mark && (doc.status === "draft" || doc.status === "failed") && !form ? (
                          <>
                            <Button type="button" size="sm" disabled={busy} onClick={() => setConfirm({ kind: "send", doc })}>
                              <SendIcon className="size-4" />
                              {doc.status === "failed" ? "Send again" : "Send to myDATA"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => setForm(draftFormFor(selected.expense, selected.period, doc, doc.seq, undefined))}
                            >
                              Edit
                            </Button>
                          </>
                        ) : null}
                        {!doc.mark && (doc.status === "skipped" || doc.status === "draft" || doc.status === "failed") ? (
                          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => removeDocument(doc)}>
                            {doc.status === "skipped" ? "Undo skip" : "Remove draft"}
                          </Button>
                        ) : null}
                        {doc.status === "sent" && doc.mark && doc.environment === (data.environment ?? null) ? (
                          <>
                            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirm({ kind: "correct", doc })}>
                              Correct
                            </Button>
                            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm({ kind: "cancel", doc })}>
                              Cancel in myDATA
                            </Button>
                          </>
                        ) : null}
                      </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}

              {confirm ? (
                <ConfirmPanel
                  confirm={confirm}
                  expense={selected.expense}
                  environment={data.environment ?? null}
                  busy={busy}
                  onBack={() => setConfirm(null)}
                  onConfirm={() =>
                    confirm.kind === "send"
                      ? sendDocument(confirm.doc)
                      : cancelDocument(confirm.doc, confirm.kind === "correct")
                  }
                />
              ) : form ? (
                <form className="space-y-3" onSubmit={saveDraft}>
                  {form.seq > 1 ? <p className="text-sm font-medium">Payment {form.seq} this month</p> : null}
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Lines</legend>
                    {form.lines.map((line, index) => (
                      <div key={index} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1fr_7rem_auto]">
                        <div className="space-y-1">
                          <Label htmlFor={`recurring-line-${index}-label`}>Description</Label>
                          <Input
                            id={`recurring-line-${index}-label`}
                            required
                            maxLength={60}
                            value={line.label}
                            onChange={(e) => updateLine(index, { label: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`recurring-line-${index}-e3`}>E3 code</Label>
                          <select
                            id={`recurring-line-${index}-e3`}
                            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                            value={line.e3Code}
                            onChange={(e) => updateLine(index, { e3Code: e.target.value })}
                          >
                            {EXPENSE_E3_CODES.map((code) => (
                              <option key={code} value={code}>
                                {E3_LABELS[code]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`recurring-line-${index}-amount`}>Amount (€)</Label>
                          <Input
                            id={`recurring-line-${index}-amount`}
                            inputMode="decimal"
                            required
                            value={line.amount}
                            onChange={(e) => updateLine(index, { amount: e.target.value })}
                          />
                        </div>
                        {form.lines.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="self-end"
                            aria-label={`Remove line ${index + 1}`}
                            onClick={() => setForm({ ...form, lines: form.lines.filter((_, i) => i !== index) })}
                          >
                            <Trash2Icon className="size-4" />
                          </Button>
                        ) : null}
                        <p className="text-xs text-muted-foreground sm:col-span-full">
                          myDATA comment:{" "}
                          <span className="text-foreground">
                            {line.label.trim()
                              ? expenseLineComment(line.label, selected.period, form.proofReference || null)
                              : "—"}
                          </span>
                        </p>
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {form.lines.length < 10 ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setForm({
                              ...form,
                              lines: [...form.lines, { label: "", e3Code: selected.expense.e3_code, amount: "" }],
                            })
                          }
                        >
                          <PlusIcon className="size-4" />
                          Add a line
                        </Button>
                      ) : <span />}
                      <span className="text-sm font-medium">Total {formatEuro(formTotal(form.lines))}</span>
                    </div>
                  </fieldset>
                  <div className="space-y-1">
                    <Label htmlFor="recurring-date">Bank payment date</Label>
                    <Input
                      id="recurring-date"
                      type="date"
                      required
                      max={today}
                      value={form.paymentDate}
                      onChange={(e) => setForm({ ...form, paymentDate: e.target.value })}
                    />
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
                    <ProofLinkStatus url={form.proofUrl} />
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
                    The bank reference goes into each line&apos;s comment in myDATA, after the description and the
                    month. Notes stay in Modus. Save the draft, then send it.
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

const PROOF_LINK_STYLES: Record<ProofLinkCheck["status"], { className: string; Icon: typeof CheckCircle2Icon }> = {
  private: { className: "text-emerald-700 dark:text-emerald-400", Icon: CheckCircle2Icon },
  public: { className: "text-amber-700 dark:text-amber-400", Icon: TriangleAlertIcon },
  missing: { className: "text-red-700 dark:text-red-400", Icon: AlertCircleIcon },
  not_drive: { className: "text-muted-foreground", Icon: AlertCircleIcon },
  unreachable: { className: "text-muted-foreground", Icon: AlertCircleIcon },
};

/**
 * Checks the proof link once typing pauses (like the graded-paper link in
 * Assessments), but for a bank statement private is the good outcome.
 */
function ProofLinkStatus({ url }: { url: string }) {
  // Only a finished check is stored, with the URL it was for; "checking" is
  // derived, so the effect never sets state synchronously.
  const [finished, setFinished] = React.useState<{ url: string; result: ProofLinkCheck } | null>(null);
  const trimmed = url.trim();

  React.useEffect(() => {
    if (!trimmed) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const result = await Promise.resolve()
        .then(() => checkProofLinkAction(trimmed))
        .catch((): ProofLinkCheck => ({ status: "unreachable" }));
      if (!cancelled) setFinished({ url: trimmed, result: result ?? { status: "unreachable" } });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed]);

  if (!trimmed) return null;
  if (finished?.url !== trimmed) {
    return (
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
        Checking the link…
      </p>
    );
  }
  const { className, Icon } = PROOF_LINK_STYLES[finished.result.status];
  return (
    <p role="status" className={`flex items-start gap-1 text-xs ${className}`}>
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden />
      {PROOF_LINK_MESSAGES[finished.result.status]}
    </p>
  );
}

const KIND_TEXT: Record<Confirm["kind"], { title: string; action: string }> = {
  send: { title: "Send this to myDATA?", action: "Send to myDATA" },
  cancel: { title: "Cancel this document in myDATA?", action: "Cancel it in myDATA" },
  correct: {
    title: "Correct this document?",
    action: "Cancel it and start a new one",
  },
};

function ConfirmPanel({
  confirm,
  expense,
  environment,
  busy,
  onBack,
  onConfirm,
}: {
  confirm: Confirm;
  expense: RecurringExpense;
  environment: "sandbox" | "production" | null;
  busy: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const { doc, kind } = confirm;
  const text = KIND_TEXT[kind];
  return (
    <div role="group" aria-label={text.title} className="space-y-3 rounded-md border-2 border-primary/40 p-3 text-sm">
      <p className="font-medium">{text.title}</p>
      <p
        className={
          environment === "production"
            ? "font-semibold text-red-700 dark:text-red-400"
            : "font-semibold text-amber-700 dark:text-amber-400"
        }
      >
        {environment === "production"
          ? "myDATA production: a real filing with AADE"
          : environment === "sandbox"
            ? "myDATA sandbox: a test, not a real filing"
            : "myDATA is switched off in the Business tab"}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">Type</dt>
        <dd>
          {expense.invoice_type} · {expense.label}
        </dd>
        <dt className="text-muted-foreground">Issuer ΑΦΜ</dt>
        <dd>{expense.counterpart_afm ?? "none (κοινόχρηστα)"}</dd>
        <dt className="text-muted-foreground">AA</dt>
        <dd>{doc.aa ?? documentAa(doc.period, doc.seq)}</dd>
        <dt className="text-muted-foreground">Payment date</dt>
        <dd>{doc.payment_date ? dateLabel(doc.payment_date) : "—"}</dd>
        {doc.lines.map((line, index) => (
          <React.Fragment key={index}>
            <dt className="text-muted-foreground">{line.label}</dt>
            <dd>
              {formatEuro(line.amount)} · {line.e3_code}
            </dd>
          </React.Fragment>
        ))}
        <dt className="font-medium">Total</dt>
        <dd className="font-medium">{doc.amount != null ? formatEuro(doc.amount) : "—"}</dd>
        {doc.mark ? (
          <>
            <dt className="text-muted-foreground">MARK</dt>
            <dd>{doc.mark}</dd>
          </>
        ) : null}
      </dl>
      {kind !== "send" ? (
        <p className="text-muted-foreground">
          A cancellation can&apos;t be undone: the document stays in myDATA as cancelled.
          {kind === "correct" ? " You then fill in the corrected one, which is sent as a new document." : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={kind === "send" ? "default" : "destructive"}
          disabled={busy || environment === null}
          onClick={onConfirm}
        >
          {busy ? "Working..." : text.action}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onBack}>
          Back
        </Button>
      </div>
    </div>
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
          <Label htmlFor={`${id}-afm`}>Issuer ΑΦΜ{expense.invoice_type === "13.3" ? " (none for κοινόχρηστα)" : ""}</Label>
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
