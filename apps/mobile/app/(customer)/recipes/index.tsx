import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { MEAL_TYPES, type MealType } from "@workspace/validators/recipes";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { KeyboardSpacer } from "@/components/ui/keyboard-screen";
import { Screen, ScreenHeader } from "@/components/ui/screen";
import { ensureSignedIn, useSignedIn } from "@/lib/auth-gate";
import { useTranslation } from "@/lib/i18n";
import { useTRPC } from "@/lib/trpc";

/** Guided "what should I cook today?" flow + the customer's recipe history. */
export default function RecipesScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { t, locale } = useTranslation();
  const signedIn = useSignedIn();

  const [familySize, setFamilySize] = useState(4);
  const [mealType, setMealType] = useState<MealType>("dinner");
  const [preferences, setPreferences] = useState<string[]>([]);
  const [prefInput, setPrefInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const sub = useQuery({
    ...trpc.subscriptions.current.queryOptions(),
    enabled: signedIn === true,
  });
  const config = useQuery(trpc.subscriptions.config.queryOptions());
  const myRecipes = useQuery({
    ...trpc.recipes.list.queryOptions({ limit: 10 }),
    enabled: signedIn === true,
  });

  const generate = useMutation(
    trpc.recipes.generate.mutationOptions({
      onSuccess: (recipe) => {
        setError(null);
        void queryClient.invalidateQueries({
          queryKey: trpc.subscriptions.current.queryKey(),
        });
        void queryClient.invalidateQueries({
          queryKey: trpc.recipes.list.queryKey(),
        });
        router.push(`/(customer)/recipes/${recipe.id}`);
      },
      onError: (err) => {
        if (err.message === "recipes.creditsExhausted") {
          setError(t("recipes.creditsExhaustedBody"));
        } else if (err.message === "errors.tooManyRequests") {
          setError(t("errors.tooManyRequests"));
        } else {
          setError(t("recipes.generationFailed"));
        }
      },
    }),
  );

  const addPreference = () => {
    const trimmed = prefInput.trim();
    if (!trimmed || preferences.length >= 5) return;
    setPreferences((prev) =>
      prev.includes(trimmed) ? prev : [...prev, trimmed],
    );
    setPrefInput("");
  };

  const creditsExhausted =
    !!sub.data && sub.data.creditsRemaining <= 0 && !generate.isPending;

  const onGenerate = async () => {
    if (!(await ensureSignedIn("/(customer)/recipes"))) return;
    setError(null);
    generate.mutate({ familySize, preferences, mealType });
  };

  return (
    <Screen padded={false}>
      <ScreenHeader title={t("recipes.tabTitle")} className="px-4" />
      <FlatList
        className="flex-1"
        data={myRecipes.data?.recipes ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        ListHeaderComponent={
          <View className="gap-3 pb-4">
            <Card className="gap-3">
              <Text className="font-display text-xl text-foreground">
                {t("recipes.heroTitle")}
              </Text>
              <Text className="text-sm text-muted-foreground">
                {t("recipes.heroSubtitle")}
              </Text>

              <Card className="border-warning bg-warning/10">
                <View className="flex-row items-start gap-2">
                  <Ionicons
                    name="information-circle-outline"
                    size={16}
                    color="#B8860B"
                  />
                  <Text className="flex-1 text-xs text-muted-foreground">
                    {t("recipes.aiDisclaimer")}
                  </Text>
                </View>
              </Card>

              {sub.data ? (
                <Pressable
                  className="flex-row items-center gap-2 self-start rounded-full border border-primary bg-primary/10 px-3 py-1.5"
                  onPress={() => router.push("/(customer)/subscription")}
                >
                  <Ionicons name="sparkles-outline" size={14} color="#C9A227" />
                  <Text className="text-sm font-semibold text-primary">
                    {sub.data.creditsRemaining}/{sub.data.creditsTotal}{" "}
                    {t("recipes.credits")}
                  </Text>
                </Pressable>
              ) : null}

              <Text className="font-medium text-foreground">
                {t("recipes.mealTypeLabel")}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {MEAL_TYPES.map((mt) => (
                  <Pressable
                    key={mt}
                    onPress={() => setMealType(mt)}
                    className={`rounded-full border px-3 py-1.5 ${
                      mealType === mt
                        ? "border-primary bg-primary/10"
                        : "border-border bg-card"
                    }`}
                  >
                    <Text
                      className={
                        mealType === mt
                          ? "font-semibold text-primary"
                          : "text-foreground"
                      }
                    >
                      {t(`recipes.mealType.${mt}`)}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text className="font-medium text-foreground">
                {t("recipes.familySize")}
              </Text>
              <View className="flex-row items-center gap-4">
                <Pressable
                  className="size-10 items-center justify-center rounded-full border border-border bg-elevated active:opacity-70"
                  onPress={() => setFamilySize((n) => Math.max(1, n - 1))}
                >
                  <Ionicons name="remove" size={18} color="#F5F2EC" />
                </Pressable>
                <Text className="min-w-8 text-center font-display text-xl text-foreground">
                  {familySize}
                </Text>
                <Pressable
                  className="size-10 items-center justify-center rounded-full border border-border bg-elevated active:opacity-70"
                  onPress={() => setFamilySize((n) => Math.min(20, n + 1))}
                >
                  <Ionicons name="add" size={18} color="#F5F2EC" />
                </Pressable>
              </View>

              <Text className="font-medium text-foreground">
                {t("recipes.preferencesLabel")}
              </Text>
              {preferences.length > 0 ? (
                <View className="flex-row flex-wrap gap-2">
                  {preferences.map((pref) => (
                    <Pressable
                      key={pref}
                      onPress={() =>
                        setPreferences((prev) => prev.filter((p) => p !== pref))
                      }
                      className="flex-row items-center gap-1 rounded-full border border-border bg-elevated px-3 py-1.5"
                    >
                      <Text className="text-sm text-foreground">{pref}</Text>
                      <Ionicons name="close" size={12} color="#8A8577" />
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {preferences.length < 5 ? (
                <View className="flex-row items-center gap-2">
                  <Input
                    className="flex-1"
                    value={prefInput}
                    onChangeText={setPrefInput}
                    placeholder={t("recipes.preferencesPlaceholder")}
                    onSubmitEditing={addPreference}
                    returnKeyType="done"
                  />
                  <Pressable
                    className="size-12 items-center justify-center rounded-full border border-primary active:opacity-70"
                    onPress={addPreference}
                  >
                    <Ionicons name="add" size={18} color="#C9A227" />
                  </Pressable>
                </View>
              ) : null}

              {error ? (
                <Card className="border-destructive bg-destructive/10">
                  <Text className="text-sm font-semibold text-destructive">
                    {error}
                  </Text>
                </Card>
              ) : null}

              {creditsExhausted ? (
                <View className="gap-2">
                  <Text className="text-sm text-muted-foreground">
                    {t("recipes.creditsExhaustedBody")}
                  </Text>
                  {config.data?.paymentsEnabled ? (
                    <Button
                      label={t("recipes.upgradeCta")}
                      onPress={() => router.push("/(customer)/subscription")}
                    />
                  ) : null}
                </View>
              ) : (
                <Button
                  label={
                    generate.isPending
                      ? t("recipes.generating")
                      : t("recipes.generate")
                  }
                  loading={generate.isPending}
                  disabled={generate.isPending}
                  onPress={() => void onGenerate()}
                />
              )}
              {generate.isPending ? (
                <Text className="text-center text-xs text-muted-foreground">
                  {t("recipes.generatingHint")}
                </Text>
              ) : null}
            </Card>

            {(myRecipes.data?.recipes.length ?? 0) > 0 ? (
              <Text className="pt-2 font-semibold text-muted-foreground">
                {t("recipes.myRecipes")}
              </Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            className="mb-2 flex-row items-center gap-3 rounded-2xl border border-border bg-card p-4 active:bg-elevated"
            onPress={() => router.push(`/(customer)/recipes/${item.id}`)}
          >
            <Ionicons name="restaurant-outline" size={20} color="#C9A227" />
            <View className="flex-1 gap-0.5">
              <Text className="font-semibold text-foreground" numberOfLines={1}>
                {locale === "ar" ? item.titleAr : item.titleEn}
              </Text>
              <Text className="text-xs text-muted-foreground">
                {t(`recipes.status.${item.status}`)}
              </Text>
            </View>
            <Ionicons
              name={locale === "ar" ? "chevron-back" : "chevron-forward"}
              size={16}
              color="#8A8577"
            />
          </Pressable>
        )}
        ListEmptyComponent={
          signedIn && !myRecipes.isLoading ? (
            <Text className="py-4 text-center text-sm text-muted-foreground">
              {t("recipes.empty")}
            </Text>
          ) : null
        }
      />
      <KeyboardSpacer insideTabs />
    </Screen>
  );
}
