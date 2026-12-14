import { db } from "@workspace/db/client";
import { handleCodeRequest, maskPhone } from "@workspace/api/lib/whatsapp-code";
import { verifyForwardSignature } from "@workspace/integrations/whatsapp/forward-signature";
import { extractCodeRequests } from "@workspace/validators/whatsapp-code";

/**
 * Sign-in code requests forwarded by Gateling's WhatsApp webhook
 * (docs/06-security.md §2a). The body is the Meta delivery, cut down to the
 * code-request messages and signed with WHATSAPP_FORWARD_SECRET.
 *
 * 401 for a bad signature, 503 until the secret is set, 502 when a reply
 * could not be sent (Gateling retries), otherwise 200 with one outcome per
 * request. Outcomes are logged with the number masked.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.WHATSAPP_FORWARD_SECRET;
  if (!secret) {
    console.error("[whatsapp:code] WHATSAPP_FORWARD_SECRET is not set");
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const body = await request.text();
  if (
    !verifyForwardSignature(
      secret,
      body,
      request.headers.get("x-gateling-signature"),
    )
  ) {
    return Response.json({ error: "bad_signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400 });
  }

  const outcomes: string[] = [];
  for (const codeRequest of extractCodeRequests(payload)) {
    try {
      const outcome = await handleCodeRequest(db, codeRequest);
      console.info("[whatsapp:code]", {
        outcome,
        from: maskPhone(codeRequest.waId),
        messageId: codeRequest.messageId,
      });
      outcomes.push(outcome);
    } catch (error) {
      console.error("[whatsapp:code] reply failed", {
        from: maskPhone(codeRequest.waId),
        messageId: codeRequest.messageId,
        error: error instanceof Error ? error.message : String(error),
      });
      return Response.json({ error: "send_failed" }, { status: 502 });
    }
  }

  return Response.json({ outcomes });
}
