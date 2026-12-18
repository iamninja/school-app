"use client";

import * as React from "react";
import { CalendarClockIcon, EyeIcon, EyeOffIcon, MoreHorizontalIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import {
  deleteLibraryFilesAction,
  listLibraryAction,
  setLibraryReleaseAction,
} from "@/app/protected/teacher/library-actions";
import { LibraryCatalog, type CatalogText } from "@/components/library/library-catalog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getErrorMessage } from "@/lib/expected-error";
import { libraryHref, releaseState, type LibraryDoc, type LibraryFile, type LibraryListing } from "@/lib/library/catalog";
import { cn } from "@/lib/utils";

const TEXT: CatalogText = {
  search: "Search titles and chapters…",
  classLabel: "Class",
  typeLabel: "Type",
  statusLabel: "Status",
  all: "All",
  allChapters: "All chapters",
  sortNew: "Newest first",
  sortChapter: "By chapter",
  sortTitle: "A–Z",
  withSolutions: "With solutions",
  count: (shown, total) => `${shown} of ${total} documents`,
  empty: "The library is empty. Run modus-upload on your computer to add it.",
  noMatch: "No documents match.",
  reset: "Clear filters",
  contents: "Contents",
  sections: "Sections",
  solutions: "Solutions",
  pageRange: (from, to) => `p. ${from}–${to}`,
  pages: (n) => `${n} p.`,
  files: (n) => `${n} ${n === 1 ? "file" : "files"}`,
  isNew: "new",
  open: (title) => `Open PDF: ${title}`,
  status: { hidden: "Hidden", scheduled: "Scheduled", released: "Released" },
};

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const formatDay = (iso: string) => shortDate.format(new Date(`${iso}T00:00:00Z`));

type Target = "main" | "solutions" | "both";
type Pending =
  | { kind: "schedule"; ids: string[]; label: string }
  | { kind: "delete"; ids: string[]; label: string };

function StatusPill({ file, today, small = false }: { file: LibraryFile; today: string; small?: boolean }) {
  const state = releaseState(file.release_on, today);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md font-semibold leading-none",
        small ? "px-1.5 py-1 text-[11px]" : "px-2 py-1.5 text-xs",
        state === "hidden" && "bg-neutral-800 text-neutral-50",
        state === "scheduled" && "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
        state === "released" && "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
      )}
    >
      {state === "hidden" ? "Hidden" : state === "scheduled" ? `From ${formatDay(file.release_on!)}` : "Released"}
    </span>
  );
}

/**
 * The teacher's library: every file with its release state. The console
 * shows it with the bulk bar (tick documents, change them all at once);
 * the phone app passes `bulk={false}` and keeps only each file's own menu.
 */
export function TeacherLibrary({
  classesWithoutGrade = [],
  bulk = true,
}: {
  classesWithoutGrade?: string[];
  bulk?: boolean;
}) {
  const [listing, setListing] = React.useState<LibraryListing | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [visible, setVisible] = React.useState<LibraryDoc[]>([]);
  const [target, setTarget] = React.useState<Target>("main");
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [scheduleDate, setScheduleDate] = React.useState("");

  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let current = true;
    listLibraryAction()
      .then((l) => current && (setListing(l), setLoadError(null)))
      .catch((e: unknown) => current && setLoadError(getErrorMessage(e, "Something went wrong")));
    return () => {
      current = false;
    };
  }, [attempt]);

  const today = listing?.today ?? "";
  const docsByKey = React.useMemo(() => new Map(visible.map((d) => [d.key, d])), [visible]);
  // Selection follows the filters: a document filtered out drops out of it.
  const [ticked, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const selected = React.useMemo(() => new Set([...ticked].filter((k) => docsByKey.has(k))), [ticked, docsByKey]);

  const applyRelease = async (ids: string[], releaseOn: string | null, label: string) => {
    setBusy(true);
    try {
      const { updated } = await setLibraryReleaseAction(ids, releaseOn);
      setListing((l) => l && { ...l, files: l.files.map((f) => (ids.includes(f.id) ? { ...f, release_on: releaseOn } : f)) });
      const what =
        releaseOn === null ? "hidden" : releaseOn <= today ? "released" : `scheduled for ${formatDay(releaseOn)}`;
      toast.success(`${label}: ${updated} ${updated === 1 ? "file" : "files"} ${what}`);
      return true;
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn't change the files"));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const applyDelete = async (ids: string[], label: string) => {
    setBusy(true);
    try {
      const { deleted } = await deleteLibraryFilesAction(ids);
      setListing((l) => l && { ...l, files: l.files.filter((f) => !ids.includes(f.id)) });
      setSelected(new Set());
      toast.success(`${label}: ${deleted} ${deleted === 1 ? "file" : "files"} deleted`);
      return true;
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn't delete the files"));
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** The selected documents' files, for the chosen part. */
  const selectedIds = (part: Target) =>
    [...selected]
      .map((key) => docsByKey.get(key))
      .flatMap((doc) =>
        doc
          ? [part !== "solutions" ? doc.main : null, part !== "main" ? doc.solutions : null].filter((f): f is LibraryFile => !!f)
          : [],
      )
      .map((f) => f.id);

  const toggle = React.useCallback(
    (doc: LibraryDoc) =>
      setSelected((s) => {
        const next = new Set(s);
        if (next.has(doc.key)) next.delete(doc.key);
        else next.add(doc.key);
        return next;
      }),
    [],
  );

  if (loadError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Couldn&apos;t load the library</AlertTitle>
        <AlertDescription className="flex flex-wrap items-center gap-3">
          {loadError}
          <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (!listing) return <p className="py-12 text-center text-muted-foreground">Loading the library…</p>;

  const partLabel: Record<Target, string> = { main: "Questions", solutions: "Solutions", both: "Questions and solutions" };
  const bulkIds = selectedIds(target);

  const fileMenu = (file: LibraryFile, label: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-9" aria-label={`Change ${label}`} disabled={busy}>
          <MoreHorizontalIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void applyRelease([file.id], today, label)}>
          <EyeIcon className="mr-2 size-4" /> Release now
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            setScheduleDate(file.release_on && file.release_on > today ? file.release_on : "");
            setPending({ kind: "schedule", ids: [file.id], label });
          }}
        >
          <CalendarClockIcon className="mr-2 size-4" /> Release on a date…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void applyRelease([file.id], null, label)}>
          <EyeOffIcon className="mr-2 size-4" /> Hide
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onSelect={() => setPending({ kind: "delete", ids: [file.id], label })}
        >
          <Trash2Icon className="mr-2 size-4" /> Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const fileRow = (file: LibraryFile, part: string, doc: LibraryDoc, page?: number | null) => (
    <div className="flex items-center justify-between gap-1">
      <a
        href={libraryHref(file, page)}
        target="_blank"
        rel="noopener"
        className="flex min-h-9 items-center gap-1.5 text-sm font-medium hover:underline"
      >
        {part}
      </a>
      <div className="flex items-center gap-0.5">
        <StatusPill file={file} today={today} small />
        {fileMenu(file, `${doc.title}${file.variant === "solutions" ? " (solutions)" : ""}`)}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {!listing.storageReady ? (
        <Alert>
          <AlertTitle>Storage isn&apos;t set up here</AlertTitle>
          <AlertDescription>
            The R2 settings are missing in this environment, so files are listed but won&apos;t open.
          </AlertDescription>
        </Alert>
      ) : null}

      {classesWithoutGrade.length > 0 ? (
        <Alert>
          <AlertTitle>
            {classesWithoutGrade.length === 1 ? "A class has" : `${classesWithoutGrade.length} classes have`} no grade
          </AlertTitle>
          <AlertDescription>
            Students of {classesWithoutGrade.join(", ")} see no library files, since a release reaches a whole grade.
            Set the grade in Classes if they should.
          </AlertDescription>
        </Alert>
      ) : null}

      <LibraryCatalog
        files={listing.files}
        today={today}
        storageKey="modus-library-teacher"
        text={TEXT}
        showStatusFilter
        selection={bulk ? { selected, toggle } : undefined}
        onVisibleChange={setVisible}
        renderThumbBadges={(doc) => <StatusPill file={doc.primary} today={today} />}
        renderCardFooter={(doc, entry) => (
          <div className="mt-1 space-y-0.5 border-t border-border pt-1">
            {doc.main ? fileRow(doc.main, "Questions", doc, entry.section?.from) : null}
            {doc.solutions ? fileRow(doc.solutions, "Solutions", doc, entry.section?.from) : null}
          </div>
        )}
        toolbar={
          bulk ? (
            <div
              className={cn(
                "flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2",
                selected.size > 0 ? "border-brand bg-brand/10" : "border-dashed border-border",
              )}
            >
              {selected.size === 0 ? (
                <>
                  <span className="text-sm text-muted-foreground">
                    Tick documents to release, schedule or hide several at once.
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    disabled={visible.length === 0}
                    onClick={() => setSelected(new Set(visible.map((d) => d.key)))}
                  >
                    Select all shown ({visible.length})
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-sm font-semibold">
                    {selected.size} {selected.size === 1 ? "document" : "documents"} selected
                  </span>
                  <select
                    aria-label="Which files"
                    value={target}
                    onChange={(e) => setTarget(e.target.value as Target)}
                    className="h-9 rounded-md border border-input bg-card px-2 text-sm"
                  >
                    <option value="main">Questions</option>
                    <option value="solutions">Solutions</option>
                    <option value="both">Questions and solutions</option>
                  </select>
                  <span className="text-xs text-muted-foreground">
                    {bulkIds.length} {bulkIds.length === 1 ? "file" : "files"}
                  </span>
                  <div className="ml-auto flex flex-wrap gap-1.5">
                    <Button size="sm" disabled={busy || bulkIds.length === 0} onClick={() => void applyRelease(bulkIds, today, partLabel[target])}>
                      <EyeIcon className="mr-1.5 size-4" /> Release now
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || bulkIds.length === 0}
                      onClick={() => {
                        setScheduleDate("");
                        setPending({ kind: "schedule", ids: bulkIds, label: partLabel[target] });
                      }}
                    >
                      <CalendarClockIcon className="mr-1.5 size-4" /> Schedule…
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy || bulkIds.length === 0} onClick={() => void applyRelease(bulkIds, null, partLabel[target])}>
                      <EyeOffIcon className="mr-1.5 size-4" /> Hide
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-destructive"
                      disabled={busy || bulkIds.length === 0}
                      onClick={() => setPending({ kind: "delete", ids: bulkIds, label: partLabel[target] })}
                    >
                      <Trash2Icon className="mr-1.5 size-4" /> Delete…
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                      Clear
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : undefined
        }
      />

      <Dialog open={pending?.kind === "schedule"} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Release on a date</DialogTitle>
            <DialogDescription>
              {pending?.label}: {pending?.ids.length} {pending?.ids.length === 1 ? "file" : "files"}. Students of that
              grade see {pending?.ids.length === 1 ? "it" : "them"} from the start of that day (Athens time).
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="library-release-date">Date</Label>
            <Input
              id="library-release-date"
              type="date"
              min={today}
              value={scheduleDate}
              onChange={(e) => setScheduleDate(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy || !scheduleDate}
              onClick={async () => {
                if (pending && (await applyRelease(pending.ids, scheduleDate, pending.label))) setPending(null);
              }}
            >
              {scheduleDate && scheduleDate <= today ? "Release now" : "Schedule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={pending?.kind === "delete"} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Delete {pending?.ids.length} {pending?.ids.length === 1 ? "file" : "files"}?
            </DialogTitle>
            <DialogDescription>
              {pending?.label}. This removes {pending?.ids.length === 1 ? "it" : "them"} from the app and from
              storage. A PDF that is still in your library folder comes back, with its starting state, the next time
              you run modus-upload, so remove it there too to keep it gone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (pending && (await applyDelete(pending.ids, pending.label))) setPending(null);
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
