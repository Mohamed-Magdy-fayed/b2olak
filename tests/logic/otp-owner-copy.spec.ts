import { expect, test } from "@playwright/test";

import {
  forwardLink,
  ownerCopyText,
  ownerDigits,
} from "@workspace/validators/otp-owner-copy";

test.describe("owner copy of sign-in codes", () => {
  test("reads the owner number in any international spelling", () => {
    expect(ownerDigits("+20 10 1234 5678")).toBe("201012345678");
    expect(ownerDigits("00201012345678")).toBe("201012345678");
    expect(ownerDigits("01012345678")).toBeNull();
    expect(ownerDigits("")).toBeNull();
    expect(ownerDigits(undefined)).toBeNull();
  });

  test("links to the customer's chat with the code typed in", () => {
    const link = forwardLink("+201098765432", "482913");
    expect(link.startsWith("https://wa.me/201098765432?text=")).toBe(true);
    expect(decodeURIComponent(link.split("text=")[1] ?? "")).toContain("482913");
  });

  test("puts the customer, the code and the link in the owner's message", () => {
    const text = ownerCopyText("+201098765432", "482913", "sign-in");
    expect(text).toContain("+201098765432");
    expect(text).toContain("482913");
    expect(text).toContain("https://wa.me/201098765432?text=");
  });
});
