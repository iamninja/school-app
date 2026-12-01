"use client";

import * as React from "react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * "Or pay by IRIS": direct IRIS from the payer's own bank app to the
 * business ΑΦΜ (business IRIS, not the owner's personal phone-number IRIS).
 * Modus never sees these payments, so the teacher logs them by hand and
 * issues the receipt - the copy says so.
 */
export function IrisPayBox({
  afm,
  reference,
}: {
  afm: string;
  /** What to write as the payment description, e.g. "Οικογένεια Παπαδόπουλος". */
  reference: string | null;
}) {
  const [copied, setCopied] = React.useState<"afm" | "reference" | null>(null);

  const copy = async (what: "afm" | "reference", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      window.setTimeout(() => setCopied((current) => (current === what ? null : current)), 2000);
    } catch {
      // Clipboard blocked (e.g. insecure context): the value is on screen to copy by hand.
    }
  };

  return (
    <section
      aria-labelledby="iris-pay-title"
      className="space-y-3 rounded-lg border bg-muted/40 p-4 text-left text-sm"
    >
      <h2 id="iris-pay-title" className="font-semibold">
        Ή πληρωμή με IRIS
      </h2>
      <p className="text-muted-foreground">
        Από την εφαρμογή της τράπεζάς σας επιλέξτε IRIS → πληρωμή σε επιχείρηση και
        στείλτε στο ΑΦΜ:
      </p>
      <CopyRow
        label="ΑΦΜ"
        value={afm}
        copied={copied === "afm"}
        onCopy={() => copy("afm", afm)}
      />
      {reference ? (
        <CopyRow
          label="Αιτιολογία"
          value={reference}
          copied={copied === "reference"}
          onCopy={() => copy("reference", reference)}
        />
      ) : null}
      <p className="text-xs text-muted-foreground">
        Η απόδειξη εκδίδεται από το φροντιστήριο μόλις επιβεβαιωθεί η πληρωμή.
      </p>
    </section>
  );
}

function CopyRow({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border bg-background px-3 py-2">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="truncate font-mono font-medium tracking-wide">{value}</p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onCopy}
        aria-label={`Αντιγραφή: ${label}`}
      >
        {copied ? (
          <>
            <CheckIcon className="size-4" aria-hidden="true" />
            Αντιγράφηκε
          </>
        ) : (
          <>
            <CopyIcon className="size-4" aria-hidden="true" />
            Αντιγραφή
          </>
        )}
      </Button>
    </div>
  );
}
