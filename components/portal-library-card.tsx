import Link from "next/link";
import { LibraryBigIcon } from "lucide-react";

const CARD_CLASS =
  "flex w-full items-center gap-3 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-brand/60";

/**
 * The way into the library from a portal's home: a link to the page, or in
 * the public demo a button that shows the demo's library in place.
 */
export function PortalLibraryCard({
  href,
  onOpen,
  description,
  title = "Βιβλιοθήκη",
}: {
  href: string;
  /** The demo: open the sample library instead of following the link. */
  onOpen?: () => void;
  description: string;
  /** "Library" in the English demo. */
  title?: string;
}) {
  const content = (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
        <LibraryBigIcon className="size-5" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-muted-foreground">{description}</span>
      </span>
    </>
  );
  return onOpen ? (
    <button type="button" onClick={onOpen} className={CARD_CLASS}>
      {content}
    </button>
  ) : (
    <Link href={href} className={CARD_CLASS}>
      {content}
    </Link>
  );
}
