import { expect, test } from "@playwright/test";

import { canRecipeTransition } from "@workspace/validators/recipe-status";

test.describe("recipe status machine", () => {
  test("forward path suggested → accepted → ordered", () => {
    expect(canRecipeTransition("suggested", "accepted")).toBe(true);
    expect(canRecipeTransition("accepted", "ordered")).toBe(true);
    expect(canRecipeTransition("suggested", "ordered")).toBe(true);
  });

  test("no backwards transitions", () => {
    expect(canRecipeTransition("ordered", "accepted")).toBe(false);
    expect(canRecipeTransition("accepted", "suggested")).toBe(false);
    expect(canRecipeTransition("ordered", "suggested")).toBe(false);
  });
});
