import { afterEach, describe, expect, it, vi } from "vitest";
import { metadataBaseUrl, SITE_URL } from "@/lib/site";

describe("metadataBaseUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the real domain in production, not the deployment URL", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_URL", "school-app-abc123.vercel.app");
    expect(metadataBaseUrl().href).toBe(`${SITE_URL}/`);
  });

  it("keeps a preview's own deployment URL", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_URL", "school-app-abc123.vercel.app");
    expect(metadataBaseUrl().href).toBe("https://school-app-abc123.vercel.app/");
  });

  it("falls back to localhost outside Vercel", () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("VERCEL_URL", "");
    expect(metadataBaseUrl().href).toBe("http://localhost:3000/");
  });
});
