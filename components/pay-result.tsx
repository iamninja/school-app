import Link from "next/link";
import { CheckCircle2, Clock, XCircle, AlertTriangle } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export type PayResultState =
  | "paid"
  | "processing"
  | "failed"
  | "review"
  | "not_found"
  | "unavailable";

const COPY: Record<
  PayResultState,
  { title: string; body: string; icon: typeof CheckCircle2; tone: string }
> = {
  paid: {
    title: "Η πληρωμή ολοκληρώθηκε",
    body: "Ευχαριστούμε! Η απόδειξη εκδόθηκε και θα τη βρείτε στον λογαριασμό σας.",
    icon: CheckCircle2,
    tone: "text-green-600",
  },
  processing: {
    title: "Η πληρωμή επεξεργάζεται",
    body: "Λάβαμε την πληρωμή σας και την επιβεβαιώνουμε. Η απόδειξη θα εμφανιστεί στον λογαριασμό σας σε λίγα λεπτά.",
    icon: Clock,
    tone: "text-amber-600",
  },
  failed: {
    title: "Η πληρωμή δεν ολοκληρώθηκε",
    body: "Δεν χρεωθήκατε. Μπορείτε να δοκιμάσετε ξανά.",
    icon: XCircle,
    tone: "text-red-600",
  },
  review: {
    title: "Η πληρωμή χρειάζεται έλεγχο",
    body: "Λάβαμε την πληρωμή σας, αλλά το ποσό δεν ταιριάζει με την παραγγελία. Θα την ελέγξουμε και θα επικοινωνήσουμε μαζί σας.",
    icon: AlertTriangle,
    tone: "text-amber-600",
  },
  not_found: {
    title: "Δεν βρέθηκε η πληρωμή",
    body: "Αν χρεωθήκατε, επικοινωνήστε μαζί μας και θα το ελέγξουμε.",
    icon: AlertTriangle,
    tone: "text-amber-600",
  },
  unavailable: {
    title: "Οι πληρωμές online δεν είναι διαθέσιμες",
    body: "Επικοινωνήστε μαζί μας για να πληρώσετε με άλλο τρόπο.",
    icon: AlertTriangle,
    tone: "text-muted-foreground",
  },
};

export function PayResult({
  state,
  receiptLabel,
}: {
  state: PayResultState;
  receiptLabel?: string | null;
}) {
  const copy = COPY[state];
  const Icon = copy.icon;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <Icon className={`h-12 w-12 ${copy.tone}`} aria-hidden />
          <CardTitle className="text-xl">{copy.title}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          <p className="text-muted-foreground">{copy.body}</p>
          {state === "paid" && receiptLabel ? (
            <p className="text-sm">
              Απόδειξη: <span className="font-medium">{receiptLabel}</span>
            </p>
          ) : null}
          <Link
            href="/parent-dashboard"
            className="inline-block text-primary hover:underline"
          >
            Επιστροφή στον λογαριασμό
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
