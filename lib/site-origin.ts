import "server-only";
import { headers } from "next/headers";

import { ExpectedError } from "@/lib/expected-error";

/** This site's origin, from the request, so links work on any deployment. */
export async function siteOrigin(): Promise<string> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "";
  if (!host) {
    throw new ExpectedError("Could not work out this site's address");
  }
  const proto =
    requestHeaders.get("x-forwarded-proto") ??
    (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}
