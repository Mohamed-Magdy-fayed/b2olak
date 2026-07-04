import { Stack } from "expo-router";

/**
 * `(tabs)` holds the actual bottom-tab navigator; every other route here
 * (recipes/[id], orders/[id], chat/[orderId], checkout, addresses,
 * subscription, terms, privacy, category/[id]) is a real Stack screen pushed
 * on top of it. Because they're Stack children — not sibling tabs — the tab
 * bar disappears automatically while they're open, and `router.back()`
 * correctly returns to whichever tab was active, not the home tab.
 */
export default function CustomerLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
