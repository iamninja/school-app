"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { LibraryCatalog, type CatalogText, type LibraryHrefFor } from "@/components/library/library-catalog";
import { PortalShell } from "@/components/portal-shell";
import type { LibraryFile } from "@/lib/library/catalog";

const BASE_TEXT: Omit<CatalogText, "empty"> = {
  search: "Αναζήτηση σε τίτλους και κεφάλαια…",
  classLabel: "Τάξη",
  typeLabel: "Είδος",
  statusLabel: "Κατάσταση",
  all: "Όλα",
  allChapters: "Όλα τα κεφάλαια",
  sortNew: "Νεότερα πρώτα",
  sortChapter: "Ανά κεφάλαιο",
  sortTitle: "Αλφαβητικά",
  withSolutions: "Με λύσεις",
  count: (shown, total) => (shown === total ? `${total} αρχεία` : `${shown} από ${total} αρχεία`),
  noMatch: "Κανένα αρχείο δεν ταιριάζει.",
  reset: "Καθαρισμός φίλτρων",
  contents: "Περιεχόμενα",
  sections: "Ενότητες",
  solutions: "Λύσεις",
  pageRange: (from, to) => `σ. ${from}–${to}`,
  pages: (n) => `${n} σ.`,
  files: (n) => `${n} ${n === 1 ? "αρχείο" : "αρχεία"}`,
  isNew: "νέο",
  open: (title) => `Άνοιγμα PDF: ${title}`,
};

// The catalog reads the remembered filters from localStorage as it starts,
// so it renders in the browser only: no server HTML to disagree with.
const subscribe = () => () => {};
function useInBrowser() {
  return React.useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/** What differs between the student's and the parent's library page. */
const ROLES = {
  student: {
    roleLabel: "Πύλη μαθητή",
    home: "/student-dashboard",
    intro: "Φυλλάδια, τεστ και βιβλία για την τάξη σου. Πάτα ένα κεφάλαιο για να ανοίξει στη σελίδα του.",
    storageKey: "modus-library-student",
    text: { ...BASE_TEXT, empty: "Δεν υπάρχουν ακόμα αρχεία για την τάξη σου." },
  },
  parent: {
    roleLabel: "Πύλη γονέα",
    home: "/parent-dashboard",
    intro:
      "Φυλλάδια, τεστ και βιβλία των τάξεων των παιδιών σας, όπως τα βλέπουν κι εκείνα. Πατήστε ένα κεφάλαιο για να ανοίξει στη σελίδα του.",
    storageKey: "modus-library-parent",
    text: { ...BASE_TEXT, empty: "Δεν υπάρχουν ακόμα αρχεία για τις τάξεις των παιδιών σας." },
  },
} satisfies Record<string, { roleLabel: string; home: string; intro: string; storageKey: string; text: CatalogText }>;

export type PortalLibraryRole = keyof typeof ROLES;

export function PortalLibrary({
  role,
  files,
  today,
  demo,
}: {
  role: PortalLibraryRole;
  files: LibraryFile[];
  today: string;
  /** The public demo (app/demo): back goes to its dashboard, files open its sample PDFs. */
  demo?: { onBack: () => void; hrefFor: LibraryHrefFor };
}) {
  const inBrowser = useInBrowser();
  const view = ROLES[role];
  const backClass = "inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground";
  const back = (
    <>
      <ArrowLeftIcon className="size-4" aria-hidden="true" />
      Αρχική
    </>
  );
  return (
    <PortalShell roleLabel={view.roleLabel} demoMode={Boolean(demo)}>
      <div className="flex w-full flex-col gap-6">
        <div className="space-y-2">
          {demo ? (
            <button type="button" onClick={demo.onBack} className={backClass}>
              {back}
            </button>
          ) : (
            <Link href={view.home} className={backClass}>
              {back}
            </Link>
          )}
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Βιβλιοθήκη<span className="text-brand">.</span>
          </h1>
          <p className="text-muted-foreground">{view.intro}</p>
        </div>
        {inBrowser ? (
          <LibraryCatalog
            files={files}
            today={today}
            storageKey={demo ? `${view.storageKey}-demo` : view.storageKey}
            text={view.text}
            hrefFor={demo?.hrefFor}
          />
        ) : (
          <p className="py-12 text-center text-muted-foreground">Φόρτωση…</p>
        )}
      </div>
    </PortalShell>
  );
}
