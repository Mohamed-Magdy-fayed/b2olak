import { expect, test } from "@playwright/test";

import {
  codeRequestLink,
  extractCodeRequests,
  isCodeRequest,
} from "@workspace/validators/whatsapp-code";

function delivery(messages: unknown[]) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: { metadata: { phone_number_id: "1513300725198990" }, messages },
          },
        ],
      },
    ],
  };
}

const text = (body: string, from = "201001234567", id = "wamid.1") => ({
  from,
  id,
  timestamp: "1797000000",
  type: "text",
  text: { body },
});

test.describe("isCodeRequest", () => {
  test("matches the prefilled phrases in either language", () => {
    expect(isCodeRequest("كود بقولك")).toBe(true);
    expect(isCodeRequest("b2olak code")).toBe(true);
    expect(isCodeRequest("  B2OLAK   Code please")).toBe(true);
    expect(isCodeRequest("كُود  بقولك")).toBe(true);
  });

  test("leaves other messages to the Gateling assistant", () => {
    expect(isCodeRequest("hi, what is b2olak?")).toBe(false);
    expect(isCodeRequest("عايز كود خصم")).toBe(false);
    expect(isCodeRequest("")).toBe(false);
  });
});

test.describe("extractCodeRequests", () => {
  test("takes the sender from Meta's from field, not the text", () => {
    const [request] = extractCodeRequests(
      delivery([text("b2olak code 01009999999")]),
    );
    expect(request?.waId).toBe("201001234567");
    expect(request?.phoneNumberId).toBe("1513300725198990");
    expect(request?.sentAt.getTime()).toBe(1797000000 * 1000);
  });

  test("ignores other messages, non-text types and odd shapes", () => {
    expect(
      extractCodeRequests(
        delivery([
          text("hello", "201001234567", "a"),
          { ...text("b2olak code"), type: "image" },
          { ...text("b2olak code"), from: "+20 100" },
        ]),
      ),
    ).toEqual([]);
    expect(extractCodeRequests({ object: "page", entry: [] })).toEqual([]);
    expect(extractCodeRequests(null)).toEqual([]);
  });
});

test("codeRequestLink prefills the phrase for the locale", () => {
  expect(codeRequestLink("+20 12 71741743", "en")).toBe(
    "https://wa.me/201271741743?text=b2olak%20code",
  );
  expect(codeRequestLink("201271741743", "ar")).toContain("wa.me/201271741743?text=");
});
