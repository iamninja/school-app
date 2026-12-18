import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { GET } from "@/app/api/library/[id]/route";
import { createMockSupabaseClient } from "./support/mock-supabase";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ID = "f0000000-0000-0000-0000-000000000001";
const KEY = "g12/math/abc123/test-limits.pdf";
const call = (id = ID) =>
  GET(new Request(`https://app.test/api/library/${id}`), { params: Promise.resolve({ id }) });

function clientWith(
  row: unknown,
  user: { id: string } | null = { id: "student-user" },
  error: unknown = null,
) {
  const client = createMockSupabaseClient({ library_files: { data: row, error } }, user);
  vi.mocked(createClient).mockResolvedValue(client as never);
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("R2_ENDPOINT", "https://account.eu.r2.cloudflarestorage.com/");
  vi.stubEnv("R2_BUCKET", "modus-library-test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-value");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/library/[id]", () => {
  it("needs a login", async () => {
    clientWith({ object_key: KEY }, null);
    expect((await call()).status).toBe(401);
  });

  it("404s a file the user can't see (row-level security hides it)", async () => {
    clientWith(null);
    expect((await call()).status).toBe(404);
  });

  it("404s a malformed id without asking the database", async () => {
    const client = clientWith({ object_key: KEY });
    expect((await call("../../etc")).status).toBe(404);
    expect((await call("-".repeat(36))).status).toBe(404);
    expect(client.from).not.toHaveBeenCalled();
  });

  it("doesn't pass a database failure off as a missing file", async () => {
    clientWith(null, { id: "student-user" }, new Error("connection lost"));
    await expect(call()).rejects.toThrow("connection lost");
  });

  it("redirects to a URL signed for five minutes, and never caches it", async () => {
    clientWith({ object_key: KEY });
    const response = await call();
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("private, no-store");

    const url = new URL(response.headers.get("location")!);
    expect(url.origin).toBe("https://account.eu.r2.cloudflarestorage.com");
    expect(url.pathname).toBe(`/modus-library-test/${KEY}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-Credential")).toMatch(/^test-key-id\/\d{8}\/auto\/s3\/aws4_request$/);
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url.href).not.toContain("test-secret-value");
  });

  it("answers 503 when R2 isn't configured", async () => {
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    clientWith({ object_key: KEY });
    expect((await call()).status).toBe(503);
  });
});
