import { describe, expect, it } from "vitest";
import { classifyProofLinkResponse, shouldFetchProofLink } from "@/lib/mydata/proof-link";

describe("proof link check", () => {
  it("only fetches https Google Drive / Docs links", () => {
    expect(shouldFetchProofLink("https://drive.google.com/file/d/abc/view")).toBe(true);
    expect(shouldFetchProofLink("https://docs.google.com/document/d/abc/edit")).toBe(true);
    expect(shouldFetchProofLink("http://drive.google.com/file/d/abc/view")).toBe(false);
    expect(shouldFetchProofLink("https://example.com/statement.pdf")).toBe(false);
    expect(shouldFetchProofLink("https://drive.google.com.evil.test/x")).toBe(false);
    expect(shouldFetchProofLink("not a url")).toBe(false);
  });

  it("treats a sign-in redirect as private (good), 200 as public, 404 as missing", () => {
    expect(classifyProofLinkResponse("https://accounts.google.com/v3/signin/identifier?continue=x", 200)).toEqual({
      status: "private",
    });
    expect(classifyProofLinkResponse("https://drive.google.com/file/d/abc/view", 200)).toEqual({ status: "public" });
    expect(classifyProofLinkResponse("https://drive.google.com/file/d/abc/view", 404)).toEqual({ status: "missing" });
    expect(classifyProofLinkResponse("https://drive.google.com/file/d/abc/view", 500)).toEqual({ status: "unreachable" });
  });
});
