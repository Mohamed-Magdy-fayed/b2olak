import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { formatQty } from "@workspace/validators/units";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChatInput } from "@/components/ui/chat-input";
import { ChatMessage } from "@/components/ui/chat-message";
import { KeyboardSpacer } from "@/components/ui/keyboard-screen";
import { Screen, ScreenBackHeader } from "@/components/ui/screen";
import { useTranslation } from "@/lib/i18n";
import { useCart, cartLineFromItem, type CatalogItemForCart } from "@/lib/cart-store";
import { useTRPC } from "@/lib/trpc";
import { useScreenBottomPadding } from "@/components/ui/keyboard-insets";

/**
 * Recipe detail — ingredient list mapped to catalog items, one-tap
 * add-all-to-cart, and the free refine chat (refining never burns a credit;
 * only "new recipe" on the recipes tab does).
 */
export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { t, locale } = useTranslation();
  const bottomPadding = useScreenBottomPadding();

  const addToCart = useCart((s) => s.add);
  const setRecipeRef = useCart((s) => s.setRecipeRef);

  const [refineOpen, setRefineOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [added, setAdded] = useState(false);
  const [refineError, setRefineError] = useState<string | null>(null);

  const recipe = useQuery({
    ...trpc.recipes.get.queryOptions({ recipeId: id ?? "" }),
    enabled: !!id,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({
      queryKey: trpc.recipes.get.queryKey({ recipeId: id ?? "" }),
    });
    void queryClient.invalidateQueries({ queryKey: trpc.recipes.list.queryKey() });
  };

  const refine = useMutation(
    trpc.recipes.refine.mutationOptions({
      onSuccess: () => {
        setMessage("");
        setExcluded(new Set());
        setAdded(false);
        setRefineError(null);
        invalidate();
      },
      onError: (err) => {
        setRefineError(
          err.message === "recipes.refineLimitReached"
            ? t("recipes.refineLimitReached")
            : t("recipes.generationFailed"),
        );
      },
    }),
  );

  const accept = useMutation(trpc.recipes.accept.mutationOptions({ onSuccess: invalidate }));

  const data = recipe.data;
  const title = data ? (locale === "ar" ? data.titleAr : data.titleEn) : "";
  const description = data
    ? locale === "ar"
      ? data.descriptionAr
      : data.descriptionEn
    : null;
  const steps = data ? (locale === "ar" ? data.stepsAr : data.stepsEn) : [];

  const matchedIngredients = (data?.ingredients ?? []).filter(
    (ing) => ing.matchStatus === "matched" && ing.item && ing.unitId,
  );
  const unmatchedIngredients = (data?.ingredients ?? []).filter(
    (ing) => ing.matchStatus !== "matched" || !ing.item,
  );
  const includedCount = matchedIngredients.filter((ing) => !excluded.has(ing.id)).length;

  const onAddAll = () => {
    if (!data) return;
    for (const ing of matchedIngredients) {
      if (excluded.has(ing.id) || !ing.item) continue;
      const item: CatalogItemForCart = {
        id: ing.item.id,
        nameEn: ing.item.nameEn,
        nameAr: ing.item.nameAr,
        imageUrl: ing.item.imageUrl,
        units: ing.item.units,
        defaultUnit: ing.item.defaultUnit,
      };
      addToCart(cartLineFromItem(item, ing.unitId ?? undefined), ing.quantity);
    }
    setRecipeRef(data.id);
    accept.mutate({ recipeId: data.id });
    setAdded(true);
  };

  const ingredientName = (ing: { genericNameEn: string; genericNameAr: string }) =>
    locale === "ar" ? ing.genericNameAr : ing.genericNameEn;

  const unitName = (ing: (typeof matchedIngredients)[number]) => {
    const unit = ing.item?.units.find((u) => u.id === ing.unitId);
    return unit ? (locale === "ar" ? unit.nameAr : unit.nameEn) : (ing.unitLabel ?? "");
  };

  return (
    <Screen padded={false}>
      <ScreenBackHeader title={title || t("recipes.tabTitle")} className="px-4" />
      <ScrollView
        className="flex-1 px-4"
        contentContainerClassName="gap-3 pb-6"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerStyle={{ paddingBottom: bottomPadding }}
        showsVerticalScrollIndicator={false}
      >
        {recipe.isLoading ? (
          <Text className="py-8 text-center text-muted-foreground">
            {t("common.loading")}
          </Text>
        ) : null}

        {data ? (
          <>
            <Card className="gap-2">
              {description ? (
                <Text className="text-sm text-muted-foreground">{description}</Text>
              ) : null}
              <View className="flex-row items-center gap-2">
                <Ionicons name="people-outline" size={16} color="#C9A227" />
                <Text className="text-sm text-foreground">
                  {t("recipes.serves")} {data.servings ?? "-"}
                </Text>
              </View>
            </Card>

            <Text className="text-xs text-muted-foreground">
              {t("recipes.aiDisclaimer")}
            </Text>

            <Text className="font-semibold text-muted-foreground">
              {t("recipes.ingredients")}
            </Text>
            <Card className="gap-3">
              {matchedIngredients.map((ing) => {
                const off = excluded.has(ing.id);
                return (
                  <Pressable
                    key={ing.id}
                    className="flex-row items-center gap-3"
                    onPress={() =>
                      setExcluded((prev) => {
                        const next = new Set(prev);
                        if (next.has(ing.id)) next.delete(ing.id);
                        else next.add(ing.id);
                        return next;
                      })
                    }
                  >
                    <Ionicons
                      name={off ? "square-outline" : "checkbox"}
                      size={20}
                      color={off ? "#8A8577" : "#C9A227"}
                    />
                    <View className="flex-1">
                      <Text
                        className={
                          off
                            ? "text-muted-foreground line-through"
                            : "font-medium text-foreground"
                        }
                      >
                        {ingredientName(ing)}
                      </Text>
                    </View>
                    <Text className={off ? "text-muted-foreground" : "text-foreground"}>
                      {formatQty(
                        ing.quantity,
                        ing.item?.units.find((u) => u.id === ing.unitId)?.kind ?? "count",
                      )}{" "}
                      {unitName(ing)}
                    </Text>
                  </Pressable>
                );
              })}

              {unmatchedIngredients.length > 0 ? (
                <View className="gap-2 border-t border-border pt-3">
                  <Text className="text-xs font-semibold text-muted-foreground">
                    {t("recipes.notInCatalog")}
                  </Text>
                  {unmatchedIngredients.map((ing) => (
                    <View key={ing.id} className="flex-row items-center gap-2">
                      <Ionicons name="alert-circle-outline" size={16} color="#8A8577" />
                      <Text className="flex-1 text-sm text-muted-foreground">
                        {ingredientName(ing)} — {ing.quantity} {ing.unitLabel ?? ""}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>

            {added ? (
              <Card className="border-success">
                <View className="flex-row items-center gap-2">
                  <Ionicons name="checkmark-circle" size={18} color="#3E7C4A" />
                  <Text className="flex-1 font-semibold text-success">
                    {t("recipes.addedToCart")}
                  </Text>
                </View>
                <Button
                  className="mt-2"
                  label={t("shop.tabCart")}
                  onPress={() => router.push("/(customer)/cart")}
                />
              </Card>
            ) : (
              <Button
                label={`${t("recipes.addAllToCart")} (${includedCount})`}
                disabled={includedCount === 0}
                onPress={onAddAll}
              />
            )}

            {steps.length > 0 ? (
              <>
                <Text className="font-semibold text-muted-foreground">
                  {t("recipes.steps")}
                </Text>
                <Card className="gap-2">
                  {steps.map((step, i) => (
                    <View key={i} className="flex-row gap-2">
                      <Text className="font-display text-primary">{i + 1}.</Text>
                      <Text className="flex-1 text-sm text-foreground">{step}</Text>
                    </View>
                  ))}
                </Card>
              </>
            ) : null}

            <Pressable
              className="flex-row items-center justify-center gap-2 rounded-2xl border border-border bg-card p-4 active:bg-elevated"
              onPress={() => setRefineOpen((v) => !v)}
            >
              <Ionicons name="chatbubble-ellipses-outline" size={18} color="#C9A227" />
              <Text className="font-semibold text-primary">{t("recipes.refineTitle")}</Text>
            </Pressable>

            {refineOpen ? (
              <Card className="gap-3">
                <Text className="text-xs text-muted-foreground">
                  {t("recipes.refineHint")}
                </Text>
                {data.messages.map((m) => (
                  <ChatMessage
                    key={m.id}
                    body={m.content}
                    align={m.role === "user" ? "own" : "other"}
                  />
                ))}
                {refine.isPending ? (
                  <Text className="text-center text-xs text-muted-foreground">
                    {t("recipes.refining")}
                  </Text>
                ) : null}
                {refineError ? (
                  <Text className="text-sm font-semibold text-destructive">
                    {refineError}
                  </Text>
                ) : null}
                <ChatInput
                  value={message}
                  onChangeText={setMessage}
                  placeholder={t("recipes.refinePlaceholder")}
                  disabled={refine.isPending || data.status === "ordered"}
                  onSend={() => {
                    const body = message.trim();
                    if (!body || !data) return;
                    refine.mutate({ recipeId: data.id, message: body });
                  }}
                />
              </Card>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      <KeyboardSpacer />
    </Screen>
  );
}
