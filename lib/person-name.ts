import { ExpectedError } from "@/lib/expected-error";

/**
 * Parents' names are stored as first_name + last_name (family_parents.name
 * is a generated "first last" column, read-only). Receipts need the full
 * name (ΠΟΛ.1002/2014), so a missing part matters.
 */

/** Matches the family_parents_{first,last}_name_length check constraints. */
export const NAME_PART_MAX_LENGTH = 100;

/** Trims and collapses spaces: blank becomes null, over-long is rejected. */
export function normalizeNamePart(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  if (trimmed.length > NAME_PART_MAX_LENGTH) {
    throw new ExpectedError(
      `Το όνομα είναι πολύ μεγάλο (έως ${NAME_PART_MAX_LENGTH} χαρακτήρες)`,
    );
  }
  return trimmed;
}

/** "First Last", skipping a missing part; "" when both are missing. */
export function joinName(
  first: string | null | undefined,
  last: string | null | undefined,
): string {
  return [first, last]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(" ");
}

/**
 * The name to greet a parent with. Uses first_name when the caller has it
 * (even null: a parent with only a surname on file gets no name rather than
 * their surname); otherwise the first word of the full name (demo data).
 */
export function greetingName(parent: {
  name: string | null;
  firstName?: string | null;
}): string | null {
  if (parent.firstName !== undefined) return parent.firstName?.trim() || null;
  return parent.name?.trim().split(/\s+/)[0] || null;
}

/** Which part of a parent's name is missing, if exactly one is. */
export function missingNamePart(
  first: string | null | undefined,
  last: string | null | undefined,
): "first" | "last" | null {
  const hasFirst = Boolean(first?.trim());
  const hasLast = Boolean(last?.trim());
  if (hasFirst && !hasLast) return "last";
  if (!hasFirst && hasLast) return "first";
  return null;
}
