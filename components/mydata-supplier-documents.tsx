"use client";

import * as React from "react";
import { toast } from "sonner";
import { format, subDays } from "date-fns";

import {
  listMyDataDocumentsAction,
  lookUpSupplierNamesAction,
} from "@/app/protected/teacher/mydata-documents-actions";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getErrorMessage } from "@/lib/expected-error";
import { formatEuro } from "@/lib/format-currency";
import {
  needsAttention,
  type ExpenseClassificationStatus,
  type SupplierDocument,
} from "@/lib/mydata/expense-classification";
import { describeInvoiceType } from "@/lib/mydata/invoice-types";
import { athensToday } from "@/lib/push/athens-time";
import type { Expense } from "@/lib/types/database";
// Type-only: lib/vies.ts is server-only.
import type { BusinessName } from "@/lib/vies";

// AADE's own payment-method codes (spec §8.12) - a supplier's document can
// carry any of these, unlike our own receipts which narrow to the ones a
// tutoring centre realistically gets paid by (teacher-receipts.tsx).
const PAYMENT_METHOD_LABELS: Record<number, string> = {
  1: "Επιταγή",
  2: "Τραπεζικό έμβασμα",
  3: "Μετρητά",
  4: "Πιστωτική κάρτα (χωρίς POS)",
  5: "Χρεωστική κάρτα (χωρίς POS)",
  6: "Web Banking",
  7: "POS / e-POS",
  8: "IRIS",
};

const STATUS_LABELS: Record<ExpenseClassificationStatus, string> = {
  needed: "Needs characterization",
  check: "Check on myDATA",
  characterized: "Characterized",
  rejected: "Rejected",
  cancelled: "Cancelled",
  not_needed: "Not needed",
};

const STATUS_VARIANTS: Record<
  ExpenseClassificationStatus,
  BadgeProps["variant"]
> = {
  needed: "default",
  check: "destructive",
  characterized: "secondary",
  rejected: "outline",
  cancelled: "outline",
  not_needed: "outline",
};

function defaultDateRange() {
  const to = new Date();
  return {
    dateFrom: athensToday(subDays(to, 90)),
    dateTo: athensToday(to),
  };
}

function amount(value: number | null): string {
  return value === null ? "—" : formatEuro(value);
}

/** Names logged by hand, which win over the ones from VIES. */
function loggedNames(expenses: Expense[]): Map<string, string> {
  return new Map(
    expenses.flatMap((expense) => {
      const afm = expense.supplier_afm?.trim();
      return afm ? [[afm, expense.supplier_name] as const] : [];
    }),
  );
}

/**
 * Supplier documents in myDATA and which still need a χαρακτηρισμός
 * εξόδου. Read-only: characterizing is still done on the myDATA site.
 */
export function MyDataSupplierDocuments({ expenses }: { expenses: Expense[] }) {
  const [range, setRange] = React.useState(defaultDateRange);
  // null until the first check.
  const [documents, setDocuments] = React.useState<SupplierDocument[] | null>(
    null,
  );
  const [isChecking, setIsChecking] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);

  const [viesNames, setViesNames] = React.useState<
    Record<string, BusinessName>
  >({});

  const logged = React.useMemo(() => loggedNames(expenses), [expenses]);
  const pending = (documents ?? []).filter(needsAttention);
  const shown = showAll ? (documents ?? []) : pending;

  // AADE gives no names for Greek suppliers. The list is already on screen
  // with their ΑΦΜ, so a failure here needs no message.
  const lookUpNames = async (found: SupplierDocument[]) => {
    const unknown = new Set(
      found.flatMap(({ issuerVatNumber: afm }) =>
        afm && !logged.has(afm) && !viesNames[afm] ? [afm] : [],
      ),
    );
    if (unknown.size === 0) return;
    try {
      const names = await lookUpSupplierNamesAction([...unknown]);
      setViesNames((prev) => ({ ...prev, ...names }));
    } catch {
      // Keep showing the ΑΦΜ.
    }
  };

  const handleCheck = async () => {
    setIsChecking(true);
    try {
      const found = await listMyDataDocumentsAction(range);
      setDocuments(found);
      void lookUpNames(found);
    } catch (error: unknown) {
      // An older list would look like this check's answer.
      setDocuments(null);
      toast.error(getErrorMessage(error, "Failed to check myDATA"));
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>myDATA Documents</CardTitle>
        <p className="text-sm text-muted-foreground">
          Documents your suppliers have sent to myDATA for this business, and
          which still need characterization (χαρακτηρισμό). Read-only:
          characterize them on the myDATA site.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-2">
            <Label htmlFor="mydata-date-from">From</Label>
            <Input
              id="mydata-date-from"
              type="date"
              value={range.dateFrom}
              onChange={(event) =>
                setRange((prev) => ({ ...prev, dateFrom: event.target.value }))
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mydata-date-to">To</Label>
            <Input
              id="mydata-date-to"
              type="date"
              value={range.dateTo}
              onChange={(event) =>
                setRange((prev) => ({ ...prev, dateTo: event.target.value }))
              }
            />
          </div>
          <Button
            type="button"
            onClick={() => void handleCheck()}
            disabled={isChecking}
          >
            {isChecking ? "Checking..." : "Check myDATA"}
          </Button>
        </div>

        {documents === null ? (
          <p className="text-sm text-muted-foreground">
            Set a date range and click &quot;Check myDATA&quot; to see
            what&apos;s on file.
          </p>
        ) : documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No documents found for this period.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={showAll ? "outline" : "default"}
                aria-pressed={!showAll}
                onClick={() => setShowAll(false)}
              >
                Needs characterization ({pending.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant={showAll ? "default" : "outline"}
                aria-pressed={showAll}
                onClick={() => setShowAll(true)}
              >
                All ({documents.length})
              </Button>
            </div>

            {shown.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing needs characterization in this period.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead>Document</TableHead>
                      <TableHead className="text-right">Net</TableHead>
                      <TableHead className="text-right">VAT</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>MARK</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((doc) => (
                      <DocumentRow
                        key={doc.mark || doc.uid}
                        doc={doc}
                        loggedName={logged.get(doc.issuerVatNumber ?? "")}
                        viesName={viesNames[doc.issuerVatNumber ?? ""]}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DocumentRow({
  doc,
  loggedName,
  viesName,
}: {
  doc: SupplierDocument;
  loggedName: string | undefined;
  viesName: BusinessName | undefined;
}) {
  const supplierName = loggedName ?? viesName?.name;
  const number = [doc.series, doc.aa].filter(Boolean).join(" ");
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap">
        {doc.issueDate ? format(new Date(doc.issueDate), "d MMM yyyy") : "—"}
      </TableCell>
      <TableCell>
        {supplierName && <p title={viesName?.legalName}>{supplierName}</p>}
        <p className={supplierName ? "text-xs text-muted-foreground" : ""}>
          {doc.issuerVatNumber ?? "—"}
        </p>
      </TableCell>
      <TableCell>
        <p>{number || "—"}</p>
        {doc.invoiceType && (
          <p className="text-xs text-muted-foreground">
            {doc.invoiceType} {describeInvoiceType(doc.invoiceType)}
          </p>
        )}
      </TableCell>
      <TableCell className="text-right">{amount(doc.totalNetValue)}</TableCell>
      <TableCell className="text-right">{amount(doc.totalVatAmount)}</TableCell>
      <TableCell className="text-right font-medium">
        {amount(doc.totalGrossValue)}
      </TableCell>
      <TableCell className="font-mono text-xs">{doc.mark || "—"}</TableCell>
      <TableCell>
        <Badge variant={STATUS_VARIANTS[doc.status]}>
          {STATUS_LABELS[doc.status]}
        </Badge>
        {doc.statusNote && (
          <p className="mt-1 text-xs text-muted-foreground">{doc.statusNote}</p>
        )}
      </TableCell>
      <TableCell>
        {doc.paymentMethods
          .map((pm) => PAYMENT_METHOD_LABELS[pm.type] ?? `Type ${pm.type}`)
          .join(", ") || "—"}
      </TableCell>
      <TableCell>
        {doc.downloadingInvoiceUrl && (
          <a
            href={doc.downloadingInvoiceUrl}
            target="_blank"
            rel="noreferrer"
            className="text-sm text-primary underline"
          >
            View
          </a>
        )}
      </TableCell>
    </TableRow>
  );
}
