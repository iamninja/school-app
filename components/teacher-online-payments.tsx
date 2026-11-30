"use client";

import * as React from "react";
import { format } from "date-fns";
import { toast } from "sonner";

import {
  getVivaOrderLogAction,
  listFamilyOnlinePaymentsAction,
} from "@/app/protected/teacher/billing-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getErrorMessage } from "@/lib/expected-error";
import { formatEuro } from "@/lib/format-currency";
import type { VivaApiLogEntry, VivaPaymentOrder } from "@/lib/types/database";

const STATUS_LABELS: Record<VivaPaymentOrder["status"], string> = {
  pending: "Pending",
  paid: "Paid",
  failed: "Failed",
  expired: "Expired",
  needs_review: "Needs review",
};

const STATUS_VARIANTS: Record<
  VivaPaymentOrder["status"],
  "default" | "secondary" | "destructive" | "outline"
> = {
  pending: "secondary",
  paid: "default",
  failed: "destructive",
  expired: "outline",
  needs_review: "destructive",
};

const KIND_LABELS: Record<VivaPaymentOrder["kind"], string> = {
  balance: "Balance",
  prepay: "Prepaid months",
  custom: "Other amount",
};

const LOG_KIND_LABELS: Record<VivaApiLogEntry["kind"], string> = {
  token: "Viva login",
  create_order: "Create order",
  retrieve_transaction: "Check transaction",
  webhook_key: "Webhook key",
  webhook_received: "Webhook received",
  settle: "Settle",
};

/**
 * The family's Viva online payments, each with a "Details" view of its
 * troubleshooting log. Renders nothing for a family that has never paid
 * online.
 */
export function FamilyOnlinePayments({ familyId }: { familyId: string }) {
  const [orders, setOrders] = React.useState<VivaPaymentOrder[] | null>(null);
  const [detailsFor, setDetailsFor] = React.useState<VivaPaymentOrder | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    listFamilyOnlinePaymentsAction(familyId)
      .then((data) => {
        if (!cancelled) setOrders(data);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          toast.error(getErrorMessage(error, "Failed to load online payments"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [familyId]);

  if (!orders || orders.length === 0) {
    return null;
  }

  return (
    <div>
      <p className="mb-2 text-sm font-medium">Online payments</p>
      <div className="max-h-64 space-y-2 overflow-y-auto">
        {orders.map((order) => (
          <div
            key={order.id}
            className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm"
          >
            <div className="min-w-0">
              <p className="font-medium">
                {formatEuro(order.amount)} · {KIND_LABELS[order.kind]}
                {order.receiptLabel ? ` · receipt ${order.receiptLabel}` : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                {format(new Date(order.created_at), "d MMM yyyy, HH:mm")}
                {" · "}
                {order.via === "link" ? "payment link" : "parent portal"}
                {order.environment === "demo" ? " · demo" : ""}
              </p>
              {order.last_error ? (
                <p className="text-xs text-destructive">{order.last_error}</p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge variant={STATUS_VARIANTS[order.status]}>
                {STATUS_LABELS[order.status]}
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDetailsFor(order)}
              >
                Details
              </Button>
            </div>
          </div>
        ))}
      </div>

      <Dialog
        open={detailsFor !== null}
        onOpenChange={(open) => {
          if (!open) setDetailsFor(null);
        }}
      >
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          {detailsFor ? <OrderLog order={detailsFor} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function OrderLog({ order }: { order: VivaPaymentOrder }) {
  const [entries, setEntries] = React.useState<VivaApiLogEntry[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    getVivaOrderLogAction(order.id)
      .then((data) => {
        if (!cancelled) setEntries(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, "Failed to load the log"));
      });
    return () => {
      cancelled = true;
    };
  }, [order.id]);

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>Online payment details</DialogTitle>
      </DialogHeader>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Amount</dt>
        <dd>{formatEuro(order.amount)}</dd>
        <dt className="text-muted-foreground">Status</dt>
        <dd>{STATUS_LABELS[order.status]}</dd>
        <dt className="text-muted-foreground">Viva order</dt>
        <dd className="break-all font-mono text-xs">{order.order_code ?? "—"}</dd>
        <dt className="text-muted-foreground">Transaction</dt>
        <dd className="break-all font-mono text-xs">
          {order.viva_transaction_id ?? "—"}
        </dd>
        <dt className="text-muted-foreground">Environment</dt>
        <dd>{order.environment}</dd>
      </dl>

      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : entries === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing logged yet.</p>
      ) : (
        <ol className="space-y-2">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-md border p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{LOG_KIND_LABELS[entry.kind]}</span>
                <span className="text-xs text-muted-foreground">
                  {format(new Date(entry.created_at), "d MMM yyyy, HH:mm:ss")}
                  {entry.http_status !== null ? ` · HTTP ${entry.http_status}` : ""}
                  {entry.duration_ms !== null ? ` · ${entry.duration_ms} ms` : ""}
                </span>
              </div>
              <p
                className={`text-xs ${entry.success ? "text-green-600" : "text-destructive"}`}
              >
                {entry.success ? "OK" : (entry.error ?? "Failed")}
              </p>
              <LogBody label="Sent / received" value={entry.request_body} />
              <LogBody
                label="Viva's answer"
                value={entry.response_body ?? entry.response_text}
              />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function LogBody({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs text-muted-foreground">{label}</summary>
      <pre className="mt-1 max-h-60 overflow-auto rounded bg-muted p-2 text-xs">
        {text}
      </pre>
    </details>
  );
}
