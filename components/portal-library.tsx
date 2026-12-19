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

const EN_TEXT: Omit<CatalogText, "empty"> = {
  search: "Search titles and chapters…",
  classLabel: "Grade",
  typeLabel: "Type",
  statusLabel: "Status",
  all: "All",
  allChapters: "All chapters",
  sortNew: "Newest first",
  sortChapter: "By chapter",
  sortTitle: "A–Z",
  withSolutions: "With solutions",
  count: (shown, total) => (shown === total ? `${total} files` : `${shown} of ${total} files`),
  noMatch: "No file matches.",
  reset: "Clear filters",
  contents: "Contents",
  sections: "Sections",
  solutions: "Solutions",
  pageRange: (from, to) => `pp. ${from}–${to}`,
  pages: (n) => `${n} pp.`,
  files: (n) => `${n} ${n === 1 ? "file" : "files"}`,
  isNew: "new",
  open: (title) => `Open PDF: ${title}`,
  classNames: Object.fromEntries(
    [7, 8, 9, 10, 11, 12].flatMap((n) => [
      [`g${n}`, { label: `${n}th Grade`, short: `Grade ${n}` }],
      ...(n >= 10 ? [[`v${n}`, { label: `${n}th Grade (vocational)`, short: `Grade ${n} (voc.)` }]] : []),
    ]),
  ),
  typeNames: {
    worksheet: "Worksheets",
    test: "Tests",
    exam: "Exams",
    theory: "Theory",
    "exercise-book": "Exercise books",
    book: "Books",
  },
  dateLocale: "en-US",
};

type RoleView = { roleLabel: string; home: string; intro: string; storageKey: string; text: CatalogText };

/** What differs between the student's and the parent's library page, per language. */
const VIEWS = {
  el: {
    back: "Αρχική",
    title: "Βιβλιοθήκη",
    loading: "Φόρτωση…",
    roles: {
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
    },
  },
  // Only the English demo (app/demo-en) uses this: the portals themselves are Greek.
  en: {
    back: "Home",
    title: "Library",
    loading: "Loading…",
    roles: {
      student: {
        roleLabel: "Student portal",
        home: "/student-dashboard",
        intro: "Worksheets, tests and books for your grade. Tap a chapter to open it at its page.",
        storageKey: "modus-library-student-en",
        text: { ...EN_TEXT, empty: "No files for your grade yet." },
      },
      parent: {
        roleLabel: "Parent portal",
        home: "/parent-dashboard",
        intro:
          "Worksheets, tests and books for your children's grades, just as they see them. Tap a chapter to open it at its page.",
        storageKey: "modus-library-parent-en",
        text: { ...EN_TEXT, empty: "No files for your children's grades yet." },
      },
    },
  },
} satisfies Record<
  string,
  { back: string; title: string; loading: string; roles: Record<"student" | "parent", RoleView> }
>;

export type PortalLibraryRole = "student" | "parent";

export function PortalLibrary({
  role,
  files,
  today,
  demo,
  locale = "el",
}: {
  role: PortalLibraryRole;
  files: LibraryFile[];
  today: string;
  /** The public demo (app/demo): back goes to its dashboard, files open its sample PDFs. */
  demo?: { onBack: () => void; hrefFor: LibraryHrefFor };
  locale?: keyof typeof VIEWS;
}) {
  const inBrowser = useInBrowser();
  const words = VIEWS[locale];
  const view = words.roles[role];
  const backClass = "inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground";
  const back = (
    <>
      <ArrowLeftIcon className="size-4" aria-hidden="true" />
      {words.back}
    </>
  );
  return (
    <PortalShell roleLabel={view.roleLabel} demoMode={Boolean(demo)} locale={locale}>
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
            {words.title}<span className="text-brand">.</span>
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
          <p className="py-12 text-center text-muted-foreground">{words.loading}</p>
        )}
      </div>
    </PortalShell>
  );
}
