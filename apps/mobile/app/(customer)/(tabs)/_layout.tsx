import { type ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { useTabBarScreenOptions } from "@/components/ui/tab-bar";
import { useTranslation } from "@/lib/i18n";
import { useCart } from "@/lib/cart-store";

function tabIcon(name: keyof typeof Ionicons.glyphMap) {
  return ({ color, size }: { color: ColorValue; size: number }) => (
    <Ionicons name={name} color={color} size={size} />
  );
}

/**
 * The actual tab bar — nested under `(customer)/_layout.tsx`'s Stack so pushed
 * detail screens (recipes/[id], orders/[id], checkout, etc.) are real Stack
 * screens on top of this whole navigator, not sibling tabs. That's what makes
 * `router.back()` return to the tab you came from instead of jumping home.
 */
export default function CustomerTabsLayout() {
  const { t } = useTranslation();
  const cartCount = useCart((s) => s.lines.length);
  const screenOptions = useTabBarScreenOptions();

  return (
    <Tabs screenOptions={screenOptions}>
      <Tabs.Screen
        name="index"
        options={{ title: t("shop.tabHome"), tabBarIcon: tabIcon("home-outline") }}
      />
      <Tabs.Screen
        name="search"
        options={{ title: t("shop.tabSearch"), tabBarIcon: tabIcon("search-outline") }}
      />
      <Tabs.Screen
        name="recipes/index"
        options={{
          title: t("recipes.tabTitle"),
          tabBarIcon: tabIcon("restaurant-outline"),
        }}
      />
      <Tabs.Screen
        name="cart"
        options={{
          title: t("shop.tabCart"),
          tabBarBadge: cartCount > 0 ? cartCount : undefined,
          tabBarIcon: tabIcon("bag-handle-outline"),
        }}
      />
      <Tabs.Screen
        name="orders/index"
        options={{ title: t("shop.tabOrders"), tabBarIcon: tabIcon("receipt-outline") }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: t("shop.tabAccount"), tabBarIcon: tabIcon("person-outline") }}
      />
    </Tabs>
  );
}
