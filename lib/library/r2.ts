import "server-only";

import { AwsClient } from "aws4fetch";

/**
 * The library's private Cloudflare R2 bucket. Signing is local arithmetic -
 * no request to R2 - and a signed URL works for anyone who has it until it
 * expires, so sign a GET only for a row the user was allowed to read, and a
 * PUT only for the sync route.
 */

/**
 * Long enough for a PDF viewer to fetch a long book in pieces after it
 * opens; the app's own link (/api/library/<id>) never expires.
 */
export const PDF_URL_SECONDS = 5 * 60;

/** Long enough to upload the largest PDF on a slow line. */
export const UPLOAD_URL_SECONDS = 60 * 60;

type R2 = { client: AwsClient; endpoint: string; bucket: string };

/** The bucket and a client for it, or null when any setting is missing. */
function r2(): R2 | null {
  const endpoint = process.env.R2_ENDPOINT?.trim().replace(/\/+$/, "");
  const bucket = process.env.R2_BUCKET?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  const client = new AwsClient({ service: "s3", region: "auto", accessKeyId, secretAccessKey });
  return { client, endpoint, bucket };
}

export function isR2Configured(): boolean {
  return r2() !== null;
}

function objectUrl({ endpoint, bucket }: R2, key: string): URL {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`${endpoint}/${bucket}/${path}`);
}

/** A GET URL for one object, or null when R2 isn't configured. */
export async function signLibraryObjectUrl(
  key: string,
  expiresInSeconds: number = PDF_URL_SECONDS,
): Promise<string | null> {
  const bucket = r2();
  if (!bucket) return null;
  const url = objectUrl(bucket, key);
  url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
  const signed = await bucket.client.sign(url.toString(), { method: "GET", aws: { signQuery: true } });
  return signed.url;
}

/**
 * A GET URL for a thumbnail, signed as of the start of the hour and valid
 * for two, so it's the same URL for the whole hour and the browser can
 * cache the image between visits (the object says max-age=3600).
 */
export async function signLibraryThumbUrl(key: string, now: Date = new Date()): Promise<string | null> {
  const bucket = r2();
  if (!bucket) return null;
  const hour = new Date(now);
  hour.setUTCMinutes(0, 0, 0);
  const url = objectUrl(bucket, key);
  url.searchParams.set("X-Amz-Expires", String(2 * 60 * 60));
  const datetime = hour.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const signed = await bucket.client.sign(url.toString(), { method: "GET", aws: { signQuery: true, datetime } });
  return signed.url;
}

export type SignedUpload = { url: string; headers: Record<string, string> };

/**
 * A PUT URL for one object. The headers are part of the signature: the
 * uploader must send exactly these, so the object's type and disposition are
 * the ones chosen here. Null when R2 isn't configured.
 */
export async function signLibraryUpload(
  key: string,
  headers: Record<string, string>,
  expiresInSeconds: number = UPLOAD_URL_SECONDS,
): Promise<SignedUpload | null> {
  const bucket = r2();
  if (!bucket) return null;
  const url = objectUrl(bucket, key);
  url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
  const signed = await bucket.client.sign(url.toString(), {
    method: "PUT",
    headers,
    // Content-Type isn't signed by default; this binds it too.
    aws: { signQuery: true, allHeaders: true },
  });
  return { url: signed.url, headers };
}

/** The object's size in bytes, or null when it doesn't exist. */
export async function libraryObjectSize(key: string): Promise<number | null> {
  const bucket = r2();
  if (!bucket) throw new Error("R2 is not configured");
  const response = await bucket.client.fetch(objectUrl(bucket, key).toString(), { method: "HEAD" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 HEAD ${key}: HTTP ${response.status}`);
  return Number(response.headers.get("content-length"));
}

/** Deletes an object; deleting one that isn't there is not an error. */
export async function deleteLibraryObject(key: string): Promise<void> {
  const bucket = r2();
  if (!bucket) throw new Error("R2 is not configured");
  const response = await bucket.client.fetch(objectUrl(bucket, key).toString(), { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`R2 DELETE ${key}: HTTP ${response.status}`);
  }
}
