"use client";

import * as React from "react";
import { CreditCardIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatEuro } from "@/lib/format-currency";
import { AddressFields } from "@/components/address-fields";
import {
  EMPTY_ADDRESS_FORM,
  addressFormError,
  isBlankAddress,
  type AddressFormValue,
} from "@/lib/address";
import {
  formatPeriod,
  type PayerDetails,
  type PaymentChoice,
  type PaymentOptions,
} from "@/lib/viva/payment-options";
import type { ActionResult } from "@/lib/types/database";

type Option = "balance" | "prepay" | "custom";

/**
 * "Πληρωμή online": pick what to pay, then a full-page redirect to Viva's
 * Smart Checkout (never an iframe). Used by the parent portal and the
 * teacher's payment-link page, which pass their own actions. Amounts shown
 * here are for display only - the server recomputes them from the choice.
 */
export function PayOnlineDialog({
  loadOptions,
  startPayment,
  triggerLabel = "Πληρωμή online",
  defaultOpen = false,
}: {
  loadOptions: () => Promise<ActionResult<PaymentOptions>>;
  startPayment: (
    choice: PaymentChoice,
    details?: PayerDetails,
  ) => Promise<ActionResult<{ url: string }>>;
  triggerLabel?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [options, setOptions] = React.useState<PaymentOptions | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<Option | null>(null);
  const [months, setMonths] = React.useState(1);
  const [customAmount, setCustomAmount] = React.useState("");
  const [showCustom, setShowCustom] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [isRedirecting, setIsRedirecting] = React.useState(false);
  const [payerFirstName, setPayerFirstName] = React.useState("");
  const [payerLastName, setPayerLastName] = React.useState("");
  const [payerAddress, setPayerAddress] =
    React.useState<AddressFormValue>(EMPTY_ADDRESS_FORM);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    loadOptions().then((result) => {
      if (cancelled) return;
      if (result.success && result.data) {
        const data = result.data;
        setOptions(data);
        setLoadError(null);
        setSelected(
          data.balanceDue > 0 ? "balance" : data.prepay.length > 0 ? "prepay" : "custom",
        );
        if (data.balanceDue <= 0 && data.prepay.length === 0) setShowCustom(true);
      } else {
        setLoadError(result.success ? "Κάτι πήγε στραβά" : result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, loadOptions]);

  const prepayChoice = options?.prepay.find((item) => item.months === months) ?? null;
  const parsedCustom = Number.parseFloat(customAmount.replace(",", "."));
  const customValid =
    options !== null &&
    Number.isFinite(parsedCustom) &&
    parsedCustom >= options.customMin &&
    parsedCustom <= options.customMax;

  const total =
    selected === "balance"
      ? (options?.balanceDue ?? 0)
      : selected === "prepay"
        ? (prepayChoice?.total ?? 0)
        : customValid
          ? parsedCustom
          : 0;

  // The receipt must show the customer's name and address (ΠΟΛ.1002), so
  // whatever the family's file lacks is asked for here.
  const detailsValid =
    options !== null &&
    (!options.needsFirstName || payerFirstName.trim().length > 0) &&
    (!options.needsLastName || payerLastName.trim().length > 0) &&
    (!options.needsAddress || addressFormError(payerAddress, true) === null);
  // Shown once the parent has started typing, never on an empty form.
  const addressHint =
    options?.needsAddress && !isBlankAddress(payerAddress)
      ? addressFormError(payerAddress, true)
      : null;

  const canPay =
    !isRedirecting &&
    options !== null &&
    detailsValid &&
    (selected === "balance" ||
      (selected === "prepay" && prepayChoice !== null) ||
      (selected === "custom" && customValid));

  const handlePay = async () => {
    if (!canPay || !selected) return;
    const choice: PaymentChoice =
      selected === "balance"
        ? { kind: "balance" }
        : selected === "prepay"
          ? { kind: "prepay", months }
          : { kind: "custom", amount: parsedCustom };
    setSubmitError(null);
    setIsRedirecting(true);
    const details: PayerDetails | undefined =
      options?.needsFirstName || options?.needsLastName || options?.needsAddress
        ? {
            firstName: options.needsFirstName ? payerFirstName.trim() : undefined,
            lastName: options.needsLastName ? payerLastName.trim() : undefined,
            address: options.needsAddress ? payerAddress : undefined,
          }
        : undefined;
    const result = await startPayment(choice, details);
    if (result.success && result.data) {
      // Full-page redirect to Viva's hosted payment page.
      window.location.assign(result.data.url);
      return;
    }
    setSubmitError(result.success ? "Κάτι πήγε στραβά" : result.error);
    setIsRedirecting(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm">
          <CreditCardIcon className="mr-1.5 size-4" aria-hidden="true" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Πληρωμή online</DialogTitle>
          <DialogDescription>
            Με κάρτα, Apple Pay ή Google Pay, στην ασφαλή σελίδα πληρωμής της
            Viva. Η απόδειξη εκδίδεται αυτόματα.
          </DialogDescription>
        </DialogHeader>

        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : !options ? (
          <p className="text-sm text-muted-foreground">Φόρτωση…</p>
        ) : (
          <div className="space-y-4">
            <RadioGroup
              value={selected ?? undefined}
              onValueChange={(value) => setSelected(value as Option)}
              className="space-y-2"
            >
              {options.balanceDue > 0 && (
                <OptionRow value="balance" selected={selected === "balance"}>
                  <span className="font-medium">Εξόφληση υπολοίπου</span>
                  <span className="text-muted-foreground">
                    {formatEuro(options.balanceDue)}
                  </span>
                </OptionRow>
              )}

              {options.prepay.length > 0 && (
                <OptionRow value="prepay" selected={selected === "prepay"}>
                  <span className="font-medium">Προπληρωμή μηνών</span>
                  <span className="text-muted-foreground">
                    {formatEuro(options.monthlyAmount)}/μήνα
                    {options.balanceDue > 0 ? " + υπόλοιπο" : ""}
                  </span>
                </OptionRow>
              )}

              {showCustom && (
                <OptionRow value="custom" selected={selected === "custom"}>
                  <span className="font-medium">Άλλο ποσό</span>
                </OptionRow>
              )}
            </RadioGroup>

            {selected === "prepay" && options.prepay.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="pay-months">Μήνες</Label>
                <select
                  id="pay-months"
                  value={months}
                  onChange={(event) => setMonths(Number(event.target.value))}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  {options.prepay.map((item) => (
                    <option key={item.months} value={item.months}>
                      {item.months === 1
                        ? `1 μήνας (${formatPeriod(item.firstPeriod)})`
                        : `${item.months} μήνες (${formatPeriod(item.firstPeriod)} – ${formatPeriod(item.lastPeriod)})`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selected === "custom" && (
              <div className="space-y-1.5">
                <Label htmlFor="pay-amount">Ποσό (€)</Label>
                <Input
                  id="pay-amount"
                  inputMode="decimal"
                  value={customAmount}
                  onChange={(event) => setCustomAmount(event.target.value)}
                  placeholder={`${options.customMin} – ${options.customMax}`}
                />
                {customAmount && !customValid && (
                  <p className="text-xs text-destructive">
                    Από {formatEuro(options.customMin)} έως{" "}
                    {formatEuro(options.customMax)}
                  </p>
                )}
              </div>
            )}

            {!showCustom && (
              <button
                type="button"
                className="text-sm text-muted-foreground underline-offset-4 hover:underline"
                onClick={() => {
                  setShowCustom(true);
                  setSelected("custom");
                }}
              >
                Θέλετε να πληρώσετε άλλο ποσό;
              </button>
            )}

            {(options.needsFirstName ||
              options.needsLastName ||
              options.needsAddress) && (
              <div className="space-y-3 rounded-md border p-3">
                <p className="text-xs text-muted-foreground">
                  Η απόδειξη πρέπει να γράφει το ονοματεπώνυμο και τη διεύθυνσή
                  σας. Τα αποθηκεύουμε για τις επόμενες αποδείξεις.
                </p>
                {options.needsFirstName && (
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-payer-first-name">Όνομα</Label>
                    <Input
                      id="pay-payer-first-name"
                      autoComplete="given-name"
                      value={payerFirstName}
                      onChange={(event) => setPayerFirstName(event.target.value)}
                    />
                  </div>
                )}
                {options.needsLastName && (
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-payer-last-name">Επώνυμο</Label>
                    <Input
                      id="pay-payer-last-name"
                      autoComplete="family-name"
                      value={payerLastName}
                      onChange={(event) => setPayerLastName(event.target.value)}
                    />
                  </div>
                )}
                {options.needsAddress && (
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium">Διεύθυνση (για την απόδειξη)</p>
                    <AddressFields
                      lang="el"
                      idPrefix="pay-payer-address"
                      value={payerAddress}
                      onChange={setPayerAddress}
                    />
                    {addressHint ? (
                      <p className="text-xs text-muted-foreground">{addressHint}</p>
                    ) : null}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between border-t pt-4">
              <span className="text-sm text-muted-foreground">Σύνολο</span>
              <span className="text-xl font-bold">{formatEuro(total)}</span>
            </div>

            {submitError && <p className="text-sm text-destructive">{submitError}</p>}

            <Button
              type="button"
              className="w-full"
              disabled={!canPay}
              onClick={() => void handlePay()}
            >
              {isRedirecting ? "Μεταφορά στη Viva…" : `Πληρωμή ${formatEuro(total)}`}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function OptionRow({
  value,
  selected,
  children,
}: {
  value: Option;
  selected: boolean;
  children: React.ReactNode;
}) {
  const id = `pay-option-${value}`;
  return (
    <Label
      htmlFor={id}
      className={`flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm ${
        selected ? "border-primary" : ""
      }`}
    >
      <RadioGroupItem id={id} value={value} />
      <span className="flex flex-1 flex-wrap items-center justify-between gap-x-3">
        {children}
      </span>
    </Label>
  );
}
