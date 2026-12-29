import "server-only";

import { unstable_cache } from "next/cache";

/**
 * Business names by Greek ΑΦΜ, from the EU's VAT checker (VIES). myDATA
 * never gives a Greek supplier's name (docs/mydata-integration.md). VIES
 * only knows businesses registered for EU trade, and is sometimes down, so
 * a missing name is normal and never an error. Only the ΑΦΜ is sent.
 */

const VIES_URL = "https://ec.europa.eu/taxation_customs/vies/rest-api/ms/EL/vat";
const TIMEOUT_MS = 6000;
const CACHE_SECONDS = 30 * 24 * 60 * 60;
/** VIES refuses too many requests at once for the same country. */
const AT_ONCE = 3;

export interface BusinessName {
  /** The trade name when there is one, else the legal name. */
  name: string;
  legalName: string;
}

/** Greek entries come as "legal name||trade name"; either may be missing. */
export function parseViesName(value: unknown): BusinessName | null {
  if (typeof value !== "string") return null;
  const [legal, trade] = value
    .split("||")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .map((part) => (part === "---" ? "" : part));
  const name = trade || legal;
  return name ? { name, legalName: legal || name } : null;
}

/**
 * null when VIES doesn't have the ΑΦΜ. Throws when it couldn't answer,
 * which it reports with HTTP 200 and a userError, so that a bad moment
 * isn't cached as "no name".
 */
async function fetchBusinessName(afm: string): Promise<BusinessName | null> {
  const response = await fetch(`${VIES_URL}/${afm}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`VIES returned HTTP ${response.status}`);
  const body = (await response.json()) as { userError?: string; name?: unknown };
  if (body.userError === "INVALID") return null;
  if (body.userError !== "VALID") {
    throw new Error(`VIES could not answer: ${body.userError}`);
  }
  return parseViesName(body.name);
}

// unstable_cache, not "use cache": its entries outlive a deployment.
const cachedBusinessName = unstable_cache(fetchBusinessName, ["vies-name"], {
  revalidate: CACHE_SECONDS,
});

/** The names VIES has, by ΑΦΜ. Never throws; gives up once VIES is down. */
export async function lookUpBusinessNames(
  afms: string[],
): Promise<Record<string, BusinessName>> {
  const names: Record<string, BusinessName> = {};
  for (let i = 0; i < afms.length; i += AT_ONCE) {
    const batch = afms.slice(i, i + AT_ONCE);
    const results = await Promise.allSettled(
      // Only the ΑΦΜ: every argument becomes part of the cache key.
      batch.map((afm) => cachedBusinessName(afm)),
    );
    results.forEach((result, index) => {
      if (result.status === "fulfilled" && result.value) {
        names[batch[index]] = result.value;
      }
    });
    if (results.every((result) => result.status === "rejected")) break;
  }
  return names;
}
