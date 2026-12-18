"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { LibraryCatalog, type CatalogText } from "@/components/library/library-catalog";
import { PortalShell } from "@/components/portal-shell";
import type { LibraryFile } from "@/lib/library/catalog";

const TEXT: CatalogText = {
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
  empty: "Δεν υπάρχουν ακόμα αρχεία για την τάξη σου..",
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

export function StudentLibrary({ files, today }: { files: LibraryFile[]; today: string }) {
  const inBrowser = useInBrowser();
  return (
    <PortalShell roleLabel="Πύλη μαθητή">
      <div className="flex w-full flex-col gap-6">
        <div className="space-y-2">
          <Link
            href="/student-dashboard"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            Αρχική
          </Link>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Βιβλιοθήκη<span className="text-brand">.</span>
          </h1>
          <p className="text-muted-foreground">
            Φυλλάδια, τεστ και βιβλία για την τάξη σου. Πάτα ένα κεφάλαιο για να ανοίξει στη σελίδα του.
          </p>
        </div>
        {inBrowser ? (
          <LibraryCatalog files={files} today={today} storageKey="modus-library-student" text={TEXT} />
        ) : (
          <p className="py-12 text-center text-muted-foreground">Φόρτωση…</p>
        )}
      </div>
    </PortalShell>
  );
}
