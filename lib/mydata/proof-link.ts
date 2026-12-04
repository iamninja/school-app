import { isGoogleDriveLink } from "@/lib/class-files";

/**
 * What an anonymous, cookie-less request to a proof-of-payment link says
 * about it. Unlike a graded exam paper (which students must open, so it has
 * to be shared), a bank statement should stay private: a Drive link that
 * sends an anonymous visitor to Google sign-in is the GOOD outcome, and one
 * anyone can open is the one to warn about.
 *
 * Google answers an anonymous request with a redirect to accounts.google.com
 * for a private file, 200 for a file shared with "Anyone with the link", and
 * 404 for a file that doesn't exist (checked 2026-12-04). Heuristic, not a
 * guarantee: Google could change these pages.
 */
export type ProofLinkCheck =
  | { status: "private" }
  | { status: "public" }
  | { status: "missing" }
  | { status: "not_drive" }
  | { status: "unreachable" };

export const PROOF_LINK_MESSAGES: Record<ProofLinkCheck["status"], string> = {
  private: "Private Google Drive file: only you can open it",
  public:
    'Anyone with this link can open it. For a bank statement, set it to "Restricted" in Drive (Share → General access).',
  missing: "Google Drive can't find this file: check the link",
  not_drive: "Not a Google Drive link: it can't be checked, but it will still be saved",
  unreachable: "Couldn't reach Google Drive to check this link",
};

/** Only Google's own hosts are ever fetched, so the check can't be aimed elsewhere. */
export function shouldFetchProofLink(url: string): boolean {
  try {
    return new URL(url).protocol === "https:" && isGoogleDriveLink(url);
  } catch {
    return false;
  }
}

/** Reads the outcome of the anonymous request: its final URL and status. */
export function classifyProofLinkResponse(finalUrl: string, status: number): ProofLinkCheck {
  let host = "";
  try {
    host = new URL(finalUrl).hostname;
  } catch {
    return { status: "unreachable" };
  }
  if (host === "accounts.google.com") return { status: "private" };
  if (status === 404) return { status: "missing" };
  if (status >= 200 && status < 300) return { status: "public" };
  return { status: "unreachable" };
}
