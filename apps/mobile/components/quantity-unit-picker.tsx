import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  clampQty,
  defaultQtyForKind,
  formatQty,
  isMoneyKind,
  presetsForKind,
  stepForKind,
  type UnitKind,
} from "@workspace/validators/units";

import { SheetFooter, SheetScrollView } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAppAlert } from "@/components/ui/app-alert";
import {
  cartLineFromItem,
  defaultUnitOf,
  useCart,
  type CartUnit,
  type CatalogItemForCart,
} from "@/lib/cart-store";
import { useTranslation } from "@/lib/i18n";
import { useSignedIn } from "@/lib/auth-gate";
import { useTRPC } from "@/lib/trpc";
import { itemDisplayName, unitAvgPriceHint } from "./item-utils";

type Props = {
  item: CatalogItemForCart;
  /** Preselect this unit + qty (edit mode); otherwise the item default. */
  initialUnitId?: string;
  initialQty?: number;
  /** Seed the per-item note (edit mode) so it survives a re-open. */
  initialNote?: string;
  /**
   * When provided, called instead of writing to the global cart — lets a
   * caller (e.g. order editing) drive the picker without touching `useCart`.
   */
  onConfirm?: (unitId: string, qty: number, note: string) => void;
  /** When provided, renders a destructive "remove from order" footer action. */
  onRemove?: () => void;
  /** When provided, renders a back chevron (e.g. return to search results). */
  onBack?: () => void;
  onClose: () => void;
  /** Confirm-button wording — "order" when `onConfirm` targets an order line, not the cart. */
  target?: "cart" | "order";
};

function unitName(u: CartUnit | undefined, locale: string): string {
  return u ? (locale === "ar" ? u.nameAr : u.nameEn) : "";
}

/**
 * The unit + quantity + note picker body — extracted so it can render either
 * as its own sheet (`QuantityUnitSheet`) or as a step inside another sheet
 * (`ItemPickerModal`'s search → pick flow). Never wrap two of these in
 * separate `AppBottomSheet`s at once — stacking two native Modals is
 * unreliable on RN; nest as a step within ONE sheet instead.
 */
export function QuantityUnitPicker({
  item,
  initialUnitId,
  initialQty,
  initialNote,
  onConfirm: onConfirmOverride,
  onRemove,
  onBack,
  onClose,
  target = "cart",
}: Props) {
  const trpc = useTRPC();
  const { t, locale } = useTranslation();
  const appAlert = useAppAlert();
  const add = useCart((s) => s.add);
  const setLineNote = useCart((s) => s.setNote);
  const rememberQty = useCart((s) => s.rememberQty);
  const recentQty = useCart((s) => s.recentQty);

  const [unitId, setUnitId] = useState("");
  const [qty, setQty] = useState(1);
  const [inputText, setInputText] = useState("");
  const [note, setNote] = useState("");

  const selectedUnit = item.units.find((u) => u.id === unitId);
  const kind: UnitKind = selectedUnit?.kind ?? "count";

  // (Re)seed whenever the target item changes.
  useEffect(() => {
    const start =
      item.units.find((u) => u.id === initialUnitId) ?? defaultUnitOf(item);
    const startQty = initialQty ?? (start ? defaultQtyForKind(start.kind) : 1);
    setUnitId(start?.id ?? "");
    setQty(startQty);
    setInputText(String(startQty));
    setNote(initialNote ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, initialUnitId, initialQty, initialNote]);

  const presets = useMemo(() => {
    if (!selectedUnit) return [] as number[];
    const recent = recentQty[selectedUnit.code] ?? [];
    return [...new Set([...presetsForKind(kind), ...recent])];
  }, [selectedUnit, kind, recentQty]);

  const applyQty = (next: number) => {
    const clamped = clampQty(next, kind);
    setQty(clamped);
    setInputText(String(clamped));
  };

  const onPickUnit = (u: CartUnit) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (u.id === unitId) return;
    setUnitId(u.id);
    // Reset to the new kind's default so we never carry e.g. 0.5 over to EGP.
    const def = defaultQtyForKind(u.kind);
    setQty(def);
    setInputText(String(def));
  };

  const summary = isMoneyKind(kind)
    ? t("shop.egpWorth", { amount: qty })
    : `${formatQty(qty, kind)} ${unitName(selectedUnit, locale)}`;

  const avgPriceHint = unitAvgPriceHint(selectedUnit);

  const onConfirm = () => {
    if (!selectedUnit) return;
    if (onConfirmOverride) {
      onConfirmOverride(selectedUnit.id, qty, note.trim());
    } else {
      add(cartLineFromItem(item, selectedUnit.id), qty);
      setLineNote(item.id, note.trim());
    }
    rememberQty(selectedUnit.code, qty);
    onClose();
  };

  const editing = initialQty != null;
  const confirmLabel =
    target === "order"
      ? editing
        ? t("shop.updateOrderItem")
        : t("shop.addToOrder")
      : editing
        ? t("shop.pickerUpdate")
        : t("shop.addToCart");

  // "Add to Order #N instead" only makes sense in the default cart-writing
  // mode — order-editing callers (order-line edit, ItemPickerModal's swap)
  // already pass an override, so this never doubles up with their own flow.
  const signedIn = useSignedIn();
  const { data: editableOrder } = useQuery({
    ...trpc.orders.myEditableOrder.queryOptions(),
    // guests have no orders; asking anyway just logs UNAUTHORIZED server-side
    enabled: !onConfirmOverride && signedIn === true,
  });
  const addToOrder = useMutation(
    trpc.orders.addItem.mutationOptions({
      onSuccess: () => {
        appAlert(t("common.success"), t("shop.addedToOrder", { number: editableOrder?.orderNumber ?? 0 }));
        onClose();
      },
      onError: (err) => appAlert(t("common.error"), err.message),
    }),
  );

  return (
    <>
      <SheetScrollView>
        {/* Unit picker */}
        {item.units.length > 1 ? (
          <View className="gap-2">
            <Text className="font-medium text-foreground">{t("shop.pickerUnit")}</Text>
            <View className="flex-row flex-wrap gap-2">
              {item.units.map((u) => {
                const active = u.id === unitId;
                return (
                  <Pressable
                    key={u.id}
                    onPress={() => onPickUnit(u)}
                    className={`rounded-full border px-3 py-1.5 ${active ? "border-primary bg-primary/10" : "border-border bg-elevated"
                      }`}
                  >
                    <Text className={active ? "font-semibold text-primary" : "text-foreground"}>
                      {unitName(u, locale)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Quantity presets */}
        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Text className="font-medium text-foreground">{t("shop.pickerQuantity")}</Text>
            {avgPriceHint ? (
              <Text className="text-xs text-muted-foreground">
                {t("shop.avgPrice", { price: avgPriceHint })}
              </Text>
            ) : null}
          </View>
          <View className="flex-row flex-wrap gap-2">
            {presets.map((p) => {
              const active = p === qty;
              const label = isMoneyKind(kind)
                ? t("shop.egpWorth", { amount: p })
                : formatQty(p, kind);
              return (
                <Pressable
                  key={p}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    applyQty(p);
                  }}
                  className={`rounded-full border px-3 py-1.5 ${active ? "border-primary bg-primary/10" : "border-border bg-elevated"
                    }`}
                >
                  <Text className={active ? "font-semibold text-primary" : "text-foreground"}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Stepper + custom amount */}
        <View className="flex-row items-center gap-3">
          <Pressable
            className="size-11 items-center justify-center rounded-full bg-elevated active:opacity-70"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              applyQty(qty - stepForKind(kind));
            }}
          >
            <Ionicons name="remove" size={20} color="#9B968C" />
          </Pressable>
          <Input
            className="flex-1"
            multiline
            style={{ textAlign: "center", textAlignVertical: "center", direction: "ltr", writingDirection: "ltr" }}
            keyboardType={kind === "weight" ? "decimal-pad" : "number-pad"}
            value={inputText}
            onChangeText={(text) => {
              setInputText(text);
              const parsed = Number(text);
              if (Number.isFinite(parsed) && parsed > 0) setQty(parsed);
            }}
            onBlur={() => applyQty(qty)}
            placeholder={t("shop.pickerCustom")}
          />
          <Pressable
            className="size-11 items-center justify-center rounded-full bg-primary active:opacity-70"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              applyQty(qty + stepForKind(kind));
            }}
          >
            <Ionicons name="add" size={20} color="#0E0E10" />
          </Pressable>
        </View>

        {/* Per-item note for the driver (e.g. brand, ripeness). */}
        <View className="gap-2">
          <Text className="font-medium text-foreground">{t("shop.itemNote")}</Text>
          <Input
            value={note}
            onChangeText={setNote}
            multiline
            placeholder={t("shop.itemNote")}
          />
        </View>
      </SheetScrollView>

      <SheetFooter>
        {onBack ? (
          <Pressable
            hitSlop={8}
            className="mb-1 flex-row items-center gap-1 self-start"
            onPress={onBack}
          >
            <Ionicons
              name={locale === "ar" ? "chevron-forward" : "chevron-back"}
              size={16}
              color="#C9A227"
            />
            <Text className="text-sm font-medium text-primary">{t("common.back")}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={!selectedUnit}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onConfirm();
          }}
          className="min-h-14 flex-row items-center justify-center rounded-2xl bg-primary px-6 py-3 text-primary-foreground active:opacity-90"
        >
          {!selectedUnit ? (
            <ActivityIndicator size="small" color={"#0E0E10"} />
          ) : (
            <Text>{`${confirmLabel} · ${summary}`}</Text>
          )}
        </Pressable>
        {editableOrder ? (
          <Pressable
            accessibilityRole="button"
            disabled={!selectedUnit || addToOrder.isPending}
            onPress={() => {
              if (!selectedUnit) return;
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              addToOrder.mutate({
                orderId: editableOrder.id,
                itemId: item.id,
                unitId: selectedUnit.id,
                qty,
                note: note.trim() || undefined,
              });
            }}
            className="min-h-12 flex-row items-center justify-center rounded-2xl border border-primary px-6 py-2.5 active:opacity-80"
          >
            {addToOrder.isPending ? (
              <ActivityIndicator size="small" color="#C9A227" />
            ) : (
              <Text className="font-medium text-primary">
                {t("shop.addToOrderInstead", { number: editableOrder.orderNumber })}
              </Text>
            )}
          </Pressable>
        ) : null}
        {onRemove ? (
          <Button variant="destructive" label={t("shop.remove")} onPress={onRemove} />
        ) : null}
        <Button variant="ghost" label={t("common.cancel")} onPress={onClose} />
      </SheetFooter>
    </>
  );
}
