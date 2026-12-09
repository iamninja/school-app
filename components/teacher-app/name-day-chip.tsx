/**
 * "🎉 Γιώργος, Ελένη": students who have their name day (ονομαστική εορτή)
 * on the lesson's date (lib/name-days). With no names it just says
 * "Name day" (one-off lessons and roster rows, where the student is already
 * named). Renders nothing when `names` is an empty list.
 */
export function NameDayChip({ names }: { names?: string[] }) {
  if (names && names.length === 0) return null;
  const label = names ? names.join(", ") : "Name day";
  return (
    <span
      className="inline-flex min-w-0 shrink items-center gap-1 rounded-full bg-pink-500/15 px-2 py-0.5 text-[11px] font-medium text-pink-800 dark:text-pink-300"
      title={names ? `Name day: ${label}` : "Name day"}
    >
      <span aria-hidden="true">🎉</span>
      <span className="truncate">
        {names ? <span className="sr-only">Name day: </span> : null}
        {label}
      </span>
    </span>
  );
}
