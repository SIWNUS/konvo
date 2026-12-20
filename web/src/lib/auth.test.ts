import { describe, expect, it } from "vitest";
import { b64urlToBuf, bufToB64url, mailProvider, safeNext, suggestEmail } from "./auth";

describe("suggestEmail", () => {
  it("fixes slips in well-known providers", () => {
    expect(suggestEmail("sam@gmial.com")).toBe("sam@gmail.com");
    expect(suggestEmail("sam@gmail.con")).toBe("sam@gmail.com");
    expect(suggestEmail("sam@yaho.com")).toBe("sam@yahoo.com");
    expect(suggestEmail("Sam@Hotmial.com")).toBe("sam@hotmail.com");
  });
  it("leaves correct, real and company addresses alone", () => {
    for (const e of ["sam@gmail.com", "sam@outlook.in", "sam@yahoo.co.in", "sam@northwind.io", "sam@acme.co", "nope", ""])
      expect(suggestEmail(e)).toBeNull();
  });
});

describe("mailProvider", () => {
  it("knows the big inboxes and no others", () => {
    expect(mailProvider("a@gmail.com")?.name).toBe("Gmail");
    expect(mailProvider("a@hotmail.com")?.name).toBe("Outlook");
    expect(mailProvider("a@acme.test")).toBeNull();
  });
});

describe("safeNext", () => {
  it("only allows paths inside the app", () => {
    expect(safeNext("/link/abc")).toBe("/link/abc");
    expect(safeNext("//evil.com")).toBeNull();
    expect(safeNext("/\\evil.com")).toBeNull();
    expect(safeNext("https://evil.com")).toBeNull();
    expect(safeNext("/login?next=/x")).toBeNull();
    expect(safeNext(null)).toBeNull();
  });
});

describe("base64url", () => {
  it("round-trips bytes, including ones that need - and _", () => {
    const bytes = new Uint8Array([251, 255, 190, 0, 1, 2, 3]);
    const s = bufToB64url(bytes.buffer);
    expect(s).not.toMatch(/[+/=]/);
    expect(Array.from(new Uint8Array(b64urlToBuf(s)))).toEqual(Array.from(bytes));
  });
});
