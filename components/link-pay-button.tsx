"use client";

import * as React from "react";

import {
  getLinkPaymentOptionsAction,
  startLinkPaymentAction,
} from "@/app/pay/link-actions";
import { PayOnlineDialog } from "@/components/pay-online-dialog";
import type { PaymentChoice } from "@/lib/viva/payment-options";

/** The payment dialog for /pay/[token], with the token bound to its actions. */
export function LinkPayButton({ token }: { token: string }) {
  const loadOptions = React.useCallback(() => getLinkPaymentOptionsAction(token), [token]);
  const startPayment = React.useCallback(
    (choice: PaymentChoice) => startLinkPaymentAction(token, choice),
    [token],
  );

  return (
    <PayOnlineDialog
      loadOptions={loadOptions}
      startPayment={startPayment}
      triggerLabel="Πληρωμή"
    />
  );
}
