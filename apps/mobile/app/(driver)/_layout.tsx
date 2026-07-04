import { Stack } from "expo-router";

import { AuthGuard } from "@/components/auth-guard";

/**
 * `(tabs)` holds the actual bottom-tab navigator; `orders/[id]` and
 * `chat/[orderId]` are real Stack screens pushed on top of it. Because
 * they're Stack children — not sibling tabs — the tab bar disappears
 * automatically while they're open, and `router.back()` correctly returns
 * to whichever tab was active, not the home tab.
 */
export default function DriverLayout() {
  return (
    <AuthGuard>
      <Stack screenOptions={{ headerShown: false }} />
    </AuthGuard>
  );
}
