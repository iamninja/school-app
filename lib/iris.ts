/**
 * The business ΑΦΜ to show for direct IRIS payments (business IRIS is
 * registered against the ΑΦΜ), or null when it is missing or not 9 digits -
 * a wrong identifier would send a parent's money nowhere useful.
 */
export function irisAfm(afm: string | null | undefined): string | null {
  const trimmed = (afm ?? "").trim();
  return /^\d{9}$/.test(trimmed) ? trimmed : null;
}

/** The IRIS payment description that identifies the family, e.g. "Οικογένεια Παπαδόπουλος". */
export function irisReference(surname: string | null | undefined): string | null {
  const trimmed = (surname ?? "").trim();
  return trimmed ? `Οικογένεια ${trimmed}` : null;
}
