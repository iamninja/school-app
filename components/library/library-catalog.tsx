"use client";

import * as React from "react";
import { SearchIcon } from "lucide-react";

import {
  chapterOptions,
  DEFAULT_FILTERS,
  groupDocuments,
  isNewDoc,
  LIBRARY_CLASSES,
  LIBRARY_TYPE_FILTERS,
  libraryHref,
  restoreFilters,
  selectEntries,
  type LibraryDoc,
  type LibraryEntry,
  type LibraryFile,
  type LibraryFilters,
  type StatusFilter,
} from "@/lib/library/catalog";
import { cn } from "@/lib/utils";

/** Where a file opens, at a page: /api/library/<id>, or the demo's sample PDFs. */
export type LibraryHrefFor = (file: Pick<LibraryFile, "id">, page?: number | null) => string;
const HrefForContext = React.createContext<LibraryHrefFor>(libraryHref);

/**
 * The library's catalog, rebuilt from modus-tools' catalog_template.html:
 * class, type and chapter filters, accent-insensitive search ("/" to jump
 * to it), three sort orders, book covers and chapter lists with page links.
 * Filters are remembered per page. The teacher's tab adds a status filter,
 * badges, selection and release controls through the props; the student
 * page (step 4) uses it as it is.
 */

export type CatalogText = {
  search: string;
  classLabel: string;
  typeLabel: string;
  statusLabel: string;
  all: string;
  allChapters: string;
  sortNew: string;
  sortChapter: string;
  sortTitle: string;
  withSolutions: string;
  count: (shown: number, total: number) => string;
  empty: string;
  noMatch: string;
  reset: string;
  contents: string;
  sections: string;
  solutions: string;
  pageRange: (from: number, to: number) => string;
  pages: (n: number) => string;
  files: (n: number) => string;
  isNew: string;
  open: (title: string) => string;
  status?: Record<Exclude<StatusFilter, "all">, string>;
  /** Another language's names for the grades and type filters (the English demo); Greek otherwise. */
  classNames?: Readonly<Record<string, { label: string; short: string }>>;
  typeNames?: Readonly<Record<string, string>>;
  /** Defaults to el-GR. */
  dateLocale?: string;
};

const formatDate = (iso: string, locale = "el-GR") =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
const classLabelOf = (doc: Pick<LibraryDoc, "classKey" | "classLabel">, text: CatalogText) =>
  text.classNames?.[doc.classKey]?.label ?? doc.classLabel;

function Chip({
  pressed,
  onClick,
  children,
  tone = "ink",
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
  tone?: "ink" | "brand";
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "h-10 flex-none cursor-pointer rounded-full border px-4 text-sm transition-colors",
        pressed
          ? tone === "brand"
            ? "border-brand bg-brand font-semibold text-brand-foreground"
            : "border-foreground bg-foreground font-semibold text-background"
          : "border-border bg-card hover:border-foreground/40",
      )}
    >
      {children}
    </button>
  );
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
      <b className="w-16 flex-none text-xs font-medium text-muted-foreground">{label}</b>
      {children}
    </div>
  );
}

export function LibraryCatalog({
  files,
  today,
  storageKey,
  text,
  showStatusFilter = false,
  renderThumbBadges,
  renderCardFooter,
  selection,
  onVisibleChange,
  toolbar,
  hrefFor = libraryHref,
}: {
  files: LibraryFile[];
  today: string;
  /** localStorage key for the remembered filters. */
  storageKey: string;
  text: CatalogText;
  showStatusFilter?: boolean;
  /** Extra badges on the cover (the teacher's release state). */
  renderThumbBadges?: (doc: LibraryDoc) => React.ReactNode;
  /** Replaces the default footer (a link to the solutions). */
  renderCardFooter?: (doc: LibraryDoc, entry: LibraryEntry) => React.ReactNode;
  /** Checkboxes on the covers, by document key. */
  selection?: { selected: ReadonlySet<string>; toggle: (doc: LibraryDoc) => void };
  /** The documents the filters show, for "select all shown". */
  onVisibleChange?: (docs: LibraryDoc[]) => void;
  /** Shown above the grid, under the filters. */
  toolbar?: React.ReactNode;
  /** Where the links go; /api/library/<id> unless given (the demo). */
  hrefFor?: LibraryHrefFor;
}) {
  const docs = React.useMemo(() => groupDocuments(files), [files]);
  // The filters as last left. Pages render the catalog only once the files
  // have loaded in the browser, so localStorage is there to read.
  const [filters, setFilters] = React.useState<LibraryFilters>(() => {
    if (typeof window === "undefined") return DEFAULT_FILTERS;
    try {
      return restoreFilters(JSON.parse(localStorage.getItem(storageKey) ?? "null"), docs);
    } catch {
      return DEFAULT_FILTERS;
    }
  });
  const searchRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...filters, query: "" }));
    } catch {
      // Private mode: filters just aren't remembered.
    }
  }, [filters, storageKey]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = document.activeElement;
      if (e.key === "/" && !(t && /INPUT|SELECT|TEXTAREA/.test(t.tagName)) && !(t as HTMLElement | null)?.isContentEditable) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const set = (patch: Partial<LibraryFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const entries = React.useMemo(() => selectEntries(docs, filters, today), [docs, filters, today]);
  const chapters = React.useMemo(() => chapterOptions(docs, filters.classKey), [docs, filters.classKey]);
  const shownDocs = React.useMemo(() => [...new Set(entries.map((e) => e.doc))], [entries]);
  React.useEffect(() => onVisibleChange?.(shownDocs), [shownDocs, onVisibleChange]);

  const classes = LIBRARY_CLASSES.filter((c) => docs.some((d) => d.classKey === c.key));
  const types = LIBRARY_TYPE_FILTERS.filter((t) => docs.some((d) => d.typeGroup === t.key));

  if (docs.length === 0) {
    return <p className="py-12 text-center text-muted-foreground">{text.empty}</p>;
  }

  return (
    <HrefForContext.Provider value={hrefFor}>
      <div className="space-y-4">
        {/* grid-cols-1 is minmax(0, 1fr): the chapter list mustn't widen the page. */}
        <div className="grid grid-cols-1 gap-2.5">
          <label className="relative block max-w-xl">
            <SearchIcon className="pointer-events-none absolute left-3 top-3 size-5 text-muted-foreground" aria-hidden />
            <input
              ref={searchRef}
              type="search"
              value={filters.query}
              onChange={(e) => set({ query: e.target.value })}
              onKeyDown={(e) => e.key === "Escape" && set({ query: "" })}
              placeholder={text.search}
              aria-label={text.search}
              autoComplete="off"
              className="peer h-11 w-full rounded-lg border border-input bg-card pl-10 pr-10 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <kbd className="absolute right-3 top-2.5 rounded bg-muted px-1.5 text-xs font-semibold leading-6 text-muted-foreground peer-[:not(:placeholder-shown)]:hidden [@media(hover:none)]:hidden">
              /
            </kbd>
          </label>

          {/* One class (most students): nothing to choose. */}
          {classes.length > 1 ? (
            <ChipRow label={text.classLabel}>
              <Chip pressed={filters.classKey === "all"} onClick={() => set({ classKey: "all", chapter: "all" })}>
                {text.all}
              </Chip>
              {classes.map((c) => (
                <Chip key={c.key} pressed={filters.classKey === c.key} onClick={() => set({ classKey: c.key, chapter: "all" })}>
                  {text.classNames?.[c.key]?.short ?? c.short}
                </Chip>
              ))}
            </ChipRow>
          ) : null}

          <ChipRow label={text.typeLabel}>
            <Chip pressed={filters.type === "all"} onClick={() => set({ type: "all" })}>
              {text.all}
            </Chip>
            {types.map((t) => (
              <Chip key={t.key} pressed={filters.type === t.key} onClick={() => set({ type: t.key })}>
                {text.typeNames?.[t.key] ?? t.label}
              </Chip>
            ))}
          </ChipRow>

          {showStatusFilter && text.status ? (
            <ChipRow label={text.statusLabel}>
              {(["all", "hidden", "scheduled", "released"] as const).map((s) => (
                <Chip key={s} pressed={filters.status === s} onClick={() => set({ status: s })}>
                  {s === "all" ? text.all : text.status![s]}
                </Chip>
              ))}
            </ChipRow>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={text.allChapters}
              value={chapters.some((o) => o.value === filters.chapter) ? filters.chapter : "all"}
              onChange={(e) => set({ chapter: e.target.value })}
              className="h-10 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-sm sm:w-auto sm:max-w-md"
            >
              <option value="all">{text.allChapters}</option>
              {chapters.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Sort"
              value={filters.sort}
              onChange={(e) => set({ sort: e.target.value as LibraryFilters["sort"] })}
              className="h-10 rounded-lg border border-input bg-card px-2 text-sm"
            >
              <option value="new">{text.sortNew}</option>
              <option value="chapter">{text.sortChapter}</option>
              <option value="title">{text.sortTitle}</option>
            </select>
            <Chip tone="brand" pressed={filters.withSolutions} onClick={() => set({ withSolutions: !filters.withSolutions })}>
              {text.withSolutions}
            </Chip>
            <span className="ml-auto text-sm text-muted-foreground" aria-live="polite">
              {text.count(shownDocs.length, docs.length)}
            </span>
          </div>
        </div>

        {toolbar}

        {entries.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            <p>{text.noMatch}</p>
            <button
              type="button"
              className="mt-3 h-10 rounded-full border border-border bg-card px-4 text-sm"
              onClick={() => setFilters({ ...DEFAULT_FILTERS })}
            >
              {text.reset}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(190px,1fr))]">
            {entries.map((entry, i) => {
              const heading =
                filters.sort === "chapter" && (i === 0 || entries[i - 1].group?.key !== entry.group?.key ||
                  entries[i - 1].doc.classKey !== entry.doc.classKey || entries[i - 1].doc.subjectKey !== entry.doc.subjectKey);
              const groupSize = heading
                ? entries.filter(
                    (e) =>
                      e.group?.key === entry.group?.key &&
                      e.doc.classKey === entry.doc.classKey &&
                      e.doc.subjectKey === entry.doc.subjectKey,
                  ).length
                : 0;
              return (
                <React.Fragment key={`${entry.doc.key}|${entry.group?.key ?? ""}`}>
                  {heading ? (
                    <h3 className="col-span-full -mb-2 mt-3 flex flex-wrap items-baseline gap-x-2.5 border-b-2 border-border pb-2 text-lg font-semibold">
                      {entry.group!.title}
                      <span className="text-sm font-medium text-muted-foreground">
                        {classLabelOf(entry.doc, text)} · {entry.doc.subjectLabel} · {text.files(groupSize)}
                      </span>
                    </h3>
                  ) : null}
                  <LibraryCard
                    entry={entry}
                    today={today}
                    text={text}
                    badges={renderThumbBadges?.(entry.doc)}
                    footer={renderCardFooter ? renderCardFooter(entry.doc, entry) : <DefaultFooter entry={entry} text={text} />}
                    selection={selection}
                  />
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>
    </HrefForContext.Provider>
  );
}

function DefaultFooter({ entry, text }: { entry: LibraryEntry; text: CatalogText }) {
  const { doc, section } = entry;
  const libraryHref = React.useContext(HrefForContext);
  if (!doc.main || !doc.solutions) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      <a
        href={libraryHref(doc.solutions, section?.from)}
        target="_blank"
        rel="noopener"
        className="inline-flex h-10 items-center rounded-lg border border-border bg-card px-3 text-sm font-medium hover:border-foreground"
      >
        {text.solutions}
      </a>
    </div>
  );
}

function LibraryCard({
  entry,
  today,
  text,
  badges,
  footer,
  selection,
}: {
  entry: LibraryEntry;
  today: string;
  text: CatalogText;
  badges: React.ReactNode;
  footer: React.ReactNode;
  selection?: { selected: ReadonlySet<string>; toggle: (doc: LibraryDoc) => void };
}) {
  const { doc, section } = entry;
  const libraryHref = React.useContext(HrefForContext);
  const href = libraryHref(doc.primary, section?.from);
  const jumpable = doc.sections.length > 1 && !doc.mixed;
  const selected = selection?.selected.has(doc.key) ?? false;
  return (
    <article className="flex flex-col gap-0.5">
      <div className="relative mb-2">
        <a
          href={href}
          target="_blank"
          rel="noopener"
          aria-label={text.open(doc.title)}
          className={cn(
            "relative block aspect-[1/1.414] overflow-hidden bg-white shadow-[0_1px_2px_rgb(0_0_0/.14),0_8px_20px_-6px_rgb(0_0_0/.2)] transition hover:-translate-y-0.5",
            doc.isBook
              ? "rounded-l-[2px] rounded-r-[5px] shadow-[3px_3px_0_-1px_#ebe8e1,6px_6px_0_-2px_#d6d2ca,0_10px_22px_-6px_rgb(0_0_0/.35)] before:absolute before:inset-y-0 before:left-0 before:z-[1] before:w-[5%] before:bg-black/20"
              : "rounded-[3px]",
            selected && "ring-4 ring-brand",
          )}
        >
          {doc.primary.thumb_url ? (
            // Signed, private URLs that change every hour: next/image would only get in the way.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={doc.primary.thumb_url} alt="" loading="lazy" className="block size-full object-cover object-top" />
          ) : (
            <div className="grid h-full place-items-center p-[12%] text-center font-semibold text-neutral-500">{doc.title}</div>
          )}
        </a>
        <div className="pointer-events-none absolute inset-x-[6%] top-0 z-[2] flex items-start justify-between gap-1">
          <div className="flex flex-col items-start gap-1">{badges}</div>
          {isNewDoc(doc, today) ? (
            <em className="rounded-b-md bg-brand px-2 pb-1 pt-1.5 text-xs font-bold not-italic leading-none text-brand-foreground">
              {text.isNew}
            </em>
          ) : null}
        </div>
        {selection ? (
          <label className="absolute bottom-1.5 right-1.5 z-[3] grid size-9 cursor-pointer place-items-center rounded-md bg-card/90 shadow">
            <input
              type="checkbox"
              checked={selected}
              onChange={() => selection.toggle(doc)}
              aria-label={`Select ${doc.title}`}
              className="size-5 cursor-pointer accent-[hsl(var(--brand))]"
            />
          </label>
        ) : null}
      </div>
      <h4 className="text-base font-semibold leading-tight">
        <a href={href} target="_blank" rel="noopener" className="decoration-brand decoration-2 hover:underline">
          {doc.title}
        </a>
      </h4>
      {section ? (
        <div className="mt-0.5 self-start rounded-md bg-brand/25 px-2 py-0.5 text-xs font-semibold">
          {section.title} · {text.pageRange(section.from, section.to)}
        </div>
      ) : null}
      <div className="text-xs leading-snug text-muted-foreground">
        {classLabelOf(doc, text)} · {doc.subjectLabel}
        {jumpable || doc.sections.length === 0 ? "" : ` · ${doc.sections.map((s) => s.title).join(", ")}`}
      </div>
      <div className="text-xs leading-snug text-muted-foreground">
        {doc.typeLabel} · {text.pages(doc.pages)} · {formatDate(doc.date, text.dateLocale)}
      </div>
      {jumpable && !section ? (
        <details className="text-sm" open={!doc.isBook}>
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 font-medium [&::-webkit-details-marker]:hidden">
            <span className="text-muted-foreground">▸</span>
            {doc.isBook ? text.contents : text.sections} · {doc.sections.length}
          </summary>
          <ol className="mb-1 border-l-2 border-border">
            {doc.sections.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-2 pl-2.5">
                <a href={libraryHref(doc.primary, s.from)} target="_blank" rel="noopener" className="flex min-h-10 items-center hover:underline">
                  {s.title}
                </a>
                <span className="flex-none text-xs text-muted-foreground">{text.pageRange(s.from, s.to)}</span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {footer}
    </article>
  );
}
