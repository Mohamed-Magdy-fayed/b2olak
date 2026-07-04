import "server-only";

import { chat } from "@tanstack/ai";
import { createGeminiChat } from "@tanstack/ai-gemini";
import { z } from "zod";

/**
 * Item dedup judge — Gemini (via TanStack AI) classifies whether a
 * customer-added item matches an existing catalog item and supplies
 * canonical bilingual names. Called ONLY from Inngest jobs, never
 * client-side (docs/05 stage 3).
 */

const MODEL = "gemini-3.5-flash";

export type ItemMatchCandidate = {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
  aliases: string[];
  similarity: number;
};

export type ItemMatchVerdict = {
  verdict: "match" | "no_match" | "unsure";
  matchedItemId: string | null;
  canonicalNameEn: string;
  canonicalNameAr: string;
  suggestedCategorySlug: string | null;
  suggestedUnitCode: string | null;
};

function getAdapter() {
  const apiKey = process.env.AI_API_KEY;
  if (!apiKey) {
    throw new Error("AI_API_KEY is not set.");
  }
  return createGeminiChat(MODEL, apiKey);
}

export type CategoryOption = { slug: string; nameEn: string };
export type UnitOption = { code: string; nameEn: string };

const ItemMatchVerdictSchema = z.object({
  verdict: z.enum(["match", "no_match", "unsure"]),
  matchedItemId: z.string().nullable(),
  canonicalNameEn: z.string(),
  canonicalNameAr: z.string(),
  suggestedCategorySlug: z.string().nullable(),
  suggestedUnitCode: z.string().nullable(),
});

export async function judgeItemMatch(input: {
  rawName: string;
  categoryNameEn: string;
  candidates: ItemMatchCandidate[];
  categories: CategoryOption[];
  units: UnitOption[];
}): Promise<ItemMatchVerdict> {
  const prompt = `You deduplicate a bilingual (Arabic/English) Egyptian grocery catalog.

A customer typed a new item name. Decide if it is the SAME product as one of the existing candidates (same product = same thing a shopper would buy; different sizes/brands of the same staple count as the same catalog item). Also suggest the best-fit category and unit of measure for this item, regardless of the match verdict.

New item (as typed): ${JSON.stringify(input.rawName)}
Category (as chosen by the customer): ${input.categoryNameEn}

Candidates:
${
  input.candidates.length === 0
    ? "(none)"
    : input.candidates
        .map(
          (c) =>
            `- id=${c.id} en=${JSON.stringify(c.nameEn)} ar=${JSON.stringify(c.nameAr)} aliases=${JSON.stringify(c.aliases)} similarity=${c.similarity}`,
        )
        .join("\n")
}

Available categories (slug: name):
${input.categories.map((c) => `- ${c.slug}: ${c.nameEn}`).join("\n")}

Available units of measure (code: name):
${input.units.map((u) => `- ${u.code}: ${u.nameEn}`).join("\n")}

Decide the verdict, canonical bilingual names, and best-fit category/unit.

Rules:
- "match" only if clearly the same product as a candidate.
- "no_match" if it is a real product not in the candidates; provide good canonical names in BOTH languages.
- "unsure" if ambiguous or the input is gibberish/not a product.
- suggestedCategorySlug/suggestedUnitCode must be null if the input is gibberish/not a real product; otherwise pick the closest fit from the lists above even if you're not fully certain.`;

  const parsed = await chat({
    adapter: getAdapter(),
    messages: [{ role: "user", content: prompt }],
    outputSchema: ItemMatchVerdictSchema,
  });

  // Zod validates shape, not membership in this request's dynamic lists —
  // still verify matched/suggested ids actually exist in what was offered.
  const matchedItemId =
    parsed.matchedItemId !== null &&
    input.candidates.some((c) => c.id === parsed.matchedItemId)
      ? parsed.matchedItemId
      : null;

  const suggestedCategorySlug =
    parsed.suggestedCategorySlug !== null &&
    input.categories.some((c) => c.slug === parsed.suggestedCategorySlug)
      ? parsed.suggestedCategorySlug
      : null;

  const suggestedUnitCode =
    parsed.suggestedUnitCode !== null &&
    input.units.some((u) => u.code === parsed.suggestedUnitCode)
      ? parsed.suggestedUnitCode
      : null;

  return {
    verdict:
      parsed.verdict === "match" && !matchedItemId ? "unsure" : parsed.verdict,
    matchedItemId,
    canonicalNameEn: parsed.canonicalNameEn,
    canonicalNameAr: parsed.canonicalNameAr,
    suggestedCategorySlug,
    suggestedUnitCode,
  };
}

export type TranslateItemNameInput = {
  knownName: string;
  knownLocale: "en" | "ar";
  categoryNameEn?: string;
};

export type TranslateItemNameResult = { nameEn: string; nameAr: string };

const TranslateItemNameSchema = z.object({
  nameEn: z.string(),
  nameAr: z.string(),
});

/**
 * Localizes a catalog item name into the language it's missing. Echoes BOTH
 * languages back (the known one cleaned up, the other newly generated) for a
 * uniform return shape, but callers must only WRITE the language that was
 * actually missing — never overwrite the customer's original input with the
 * echoed "cleaned" version of what they typed.
 */
export async function translateItemName(
  input: TranslateItemNameInput,
): Promise<TranslateItemNameResult> {
  const prompt = `You localize Egyptian grocery-catalog item names between Arabic and English.

Given the item's name in ONE language, produce a natural catalog name in the OTHER language — the term an Egyptian shopper or grocer would actually recognize, not a literal dictionary translation.

Known name (${input.knownLocale === "en" ? "English" : "Arabic"}): ${JSON.stringify(input.knownName)}
${input.categoryNameEn ? `Category: ${input.categoryNameEn}` : ""}

Echo the known-language name back cleaned up (trimmed, correct casing/spelling) and fill in the other language.`;

  const parsed = await chat({
    adapter: getAdapter(),
    messages: [{ role: "user", content: prompt }],
    outputSchema: TranslateItemNameSchema,
  });

  return {
    nameEn: parsed.nameEn || (input.knownLocale === "en" ? input.knownName : ""),
    nameAr: parsed.nameAr || (input.knownLocale === "ar" ? input.knownName : ""),
  };
}
