import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";

import { TIER_CREDITS } from "@workspace/validators/subscriptions";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Screen, ScreenBackHeader } from "@/components/ui/screen";
import { useSignedIn } from "@/lib/auth-gate";
import { useTranslation } from "@/lib/i18n";
import { useTRPC } from "@/lib/trpc";

/**
 * Plan + credits screen. Purchasing happens on the Paymob-hosted web
 * checkout; whether this screen shows an Upgrade button at all is decided by
 * the server-side kill-switch (`subscriptions.config`) so it can be hidden
 * per-platform instantly if an app-store review objects.
 */
export default function SubscriptionScreen() {
  const trpc = useTRPC();
  const { t } = useTranslation();
  const signedIn = useSignedIn();

  const config = useQuery(trpc.subscriptions.config.queryOptions());
  const plans = useQuery(trpc.subscriptions.plans.queryOptions());
  const sub = useQuery({
    ...trpc.subscriptions.current.queryOptions(),
    enabled: signedIn === true,
  });

  const current = sub.data;
  const manageUrl = config.data?.manageUrl ?? "https://ba2olak.com/pricing";

  const tierLabel = (tier: "free" | "basic" | "premium") =>
    t(`subscription.tier.${tier}`);

  return (
    <Screen padded={false}>
      <ScreenBackHeader title={t("subscription.title")} className="px-4" />
      <ScrollView
        className="flex-1 px-4"
        contentContainerClassName="gap-3 pb-6"
        showsVerticalScrollIndicator={false}
      >
        {current ? (
          <Card className="gap-2">
            <View className="flex-row items-center gap-2">
              <Ionicons name="sparkles-outline" size={18} color="#C9A227" />
              <Text className="font-semibold text-foreground">
                {t("subscription.currentPlan")}: {tierLabel(current.effectiveTier)}
              </Text>
            </View>
            <Text className="font-display text-2xl text-primary">
              {current.creditsRemaining}/{current.creditsTotal}
            </Text>
            <Text className="text-xs text-muted-foreground">
              {t("subscription.creditsHint")}
            </Text>
            {/* Credits meter */}
            <View className="h-2 overflow-hidden rounded-full bg-elevated">
              <View
                className="h-2 rounded-full bg-primary"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (current.creditsRemaining / Math.max(1, current.creditsTotal)) * 100,
                    ),
                  )}%`,
                }}
              />
            </View>
          </Card>
        ) : null}

        <Text className="font-semibold text-muted-foreground">
          {t("subscription.plansTitle")}
        </Text>

        {(plans.data ?? []).map((plan) => {
          const isCurrent = current?.effectiveTier === plan.tier;
          return (
            <Card
              key={plan.tier}
              className={`gap-1 ${isCurrent ? "border-primary" : ""}`}
            >
              <View className="flex-row items-center justify-between">
                <Text className="font-display text-lg text-foreground">
                  {tierLabel(plan.tier)}
                </Text>
                {isCurrent ? (
                  <View className="rounded-full bg-primary/10 px-2 py-0.5">
                    <Text className="text-xs font-semibold text-primary">
                      {t("subscription.current")}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text className="text-sm text-muted-foreground">
                {t(`subscription.tierBlurb.${plan.tier}`)}
              </Text>
              <View className="flex-row items-baseline gap-1 pt-1">
                <Text className="font-display text-xl text-primary">
                  {plan.priceEgp === 0
                    ? t("subscription.freePrice")
                    : `${plan.priceEgp} ${t("units.egp")}`}
                </Text>
                {plan.priceEgp > 0 ? (
                  <Text className="text-xs text-muted-foreground">
                    {t("subscription.perMonth")}
                  </Text>
                ) : null}
              </View>
              <Text className="text-xs text-muted-foreground">
                {TIER_CREDITS[plan.tier]} {t("subscription.recipesPerMonth")}
              </Text>
            </Card>
          );
        })}

        {config.data?.paymentsEnabled ? (
          <>
            <Card className="gap-2">
              <Text className="text-sm text-muted-foreground">
                {t("subscription.manageOnWebHint")}
              </Text>
              <Button
                label={t("subscription.manageOnWeb")}
                variant="outline"
                onPress={() => void Linking.openURL(manageUrl)}
              />
            </Card>

            <Pressable onPress={() => void Linking.openURL(manageUrl)}>
              <Text className="text-center text-xs text-muted-foreground underline">
                {manageUrl.replace(/^https?:\/\//, "")}
              </Text>
            </Pressable>
          </>
        ) : (
          <Card className="gap-2">
            <Text className="text-center text-sm text-muted-foreground">
              {t("subscription.paidPlansComingSoon")}
            </Text>
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}
