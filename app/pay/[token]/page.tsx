import type { Metadata } from "next";
import { EuroIcon } from "lucide-react";

import { IrisPayBox } from "@/components/iris-pay-box";
import { LinkPayButton } from "@/components/link-pay-button";
import { PayResult } from "@/components/pay-result";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatEuro } from "@/lib/format-currency";
import { irisReference } from "@/lib/iris";
import { isVivaConfigured } from "@/lib/viva/client";
import { resolvePaymentLink } from "@/lib/viva/links";
import { buildPaymentOptions } from "@/lib/viva/orders";

export const metadata: Metadata = {
  title: "Πληρωμή διδάκτρων",
  // A link page is private to whoever was sent it.
  robots: { index: false, follow: false },
};

/**
 * The teacher's shareable payment link: no login needed. It shows only the
 * business, the family's surname and what is owed - nothing else about the
 * family - and pays through the same dialog as the parent portal. When the
 * business ΑΦΜ is set it also offers direct IRIS to that ΑΦΜ (logged and
 * receipted by hand by the teacher).
 */
export default async function PaymentLinkPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!isVivaConfigured()) {
    return <PayResult state="unavailable" />;
  }

  const { token } = await params;
  const family = await resolvePaymentLink(token);

  if (!family) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="text-xl">Ο σύνδεσμος δεν είναι έγκυρος</CardTitle>
          </CardHeader>
          <CardContent className="text-center text-muted-foreground">
            Ο σύνδεσμος πληρωμής έχει λήξει ή αντικατασταθεί. Ζητήστε έναν νέο
            από το φροντιστήριο.
          </CardContent>
        </Card>
      </main>
    );
  }

  const options = await buildPaymentOptions(family.familyId);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1 text-center">
          {family.businessName ? (
            <p className="text-sm text-muted-foreground">{family.businessName}</p>
          ) : null}
          <CardTitle className="flex items-center justify-center gap-2 text-xl">
            <EuroIcon className="size-5 text-brand" aria-hidden="true" />
            Πληρωμή διδάκτρων
          </CardTitle>
          {family.surname ? (
            <p className="text-sm text-muted-foreground">
              Οικογένεια {family.surname}
            </p>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-5 text-center">
          <div>
            <p
              className={`text-3xl font-bold ${options.balanceDue > 0 ? "text-destructive" : ""}`}
            >
              {formatEuro(options.balanceDue)}
            </p>
            <p className="text-sm text-muted-foreground">
              {options.balanceDue > 0 ? "Οφειλή" : "Δεν υπάρχει οφειλή"}
            </p>
          </div>
          <LinkPayButton token={token} />
          <p className="text-xs text-muted-foreground">
            Η πληρωμή γίνεται με ασφάλεια στη σελίδα της Viva. Η απόδειξη
            εκδίδεται αυτόματα.
          </p>
          {family.businessAfm ? (
            <IrisPayBox
              afm={family.businessAfm}
              reference={irisReference(family.surname)}
            />
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
