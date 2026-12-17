import "server-only";

import { AwsClient } from "aws4fetch";

/**
 * Signed URLs for the library's private Cloudflare R2 bucket. Signing is
 * local arithmetic - no request to R2 - and a URL works for anyone who has
 * it until it expires, so sign only for a row the user was allowed to read.
 */

/**
 * Long enough for a PDF viewer to fetch a long book in pieces after it
 * opens; the app's own link (/api/library/<id>) never expires.
 */
export const PDF_URL_SECONDS = 5 * 60;

type R2Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

/** The bucket's settings, or null when any of them is missing. */
function r2Config(): R2Config | null {
  const endpoint = process.env.R2_ENDPOINT?.trim().replace(/\/+$/, "");
  const bucket = process.env.R2_BUCKET?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

/** A GET URL for one object, or null when R2 isn't configured. */
export async function signLibraryObjectUrl(
  key: string,
  expiresInSeconds: number = PDF_URL_SECONDS,
): Promise<string | null> {
  const config = r2Config();
  if (!config) return null;

  const path = key.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`${config.endpoint}/${config.bucket}/${path}`);
  url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));

  const client = new AwsClient({
    service: "s3",
    region: "auto",
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  });
  const signed = await client.sign(url.toString(), { method: "GET", aws: { signQuery: true } });
  return signed.url;
}
