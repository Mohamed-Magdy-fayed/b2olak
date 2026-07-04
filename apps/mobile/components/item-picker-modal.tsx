import { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { useQuery } from "@tanstack/react-query";

import { AppBottomSheet, SheetScrollView } from "@/components/ui/bottom-sheet";
import { Input } from "@/components/ui/input";
import { ItemThumb } from "@/components/item-thumb";
import { itemDisplayName } from "@/components/item-utils";
import { QuantityUnitPicker } from "@/components/quantity-unit-picker";
import type { CatalogItemForCart } from "@/lib/cart-store";
import { useTranslation } from "@/lib/i18n";
import { useTRPC } from "@/lib/trpc";

type Props = {
  visible: boolean;
  onClose: () => void;
  onPick: (item: CatalogItemForCart, unitId: string, qty: number, note: string) => void;
};

/**
 * Search → pick-a-unit flow shared by order editing: "add item" (full scope)
 * and "replace" a driver-flagged line (flagged scope). ONE sheet, ONE native
 * Modal, throughout — the search results and the quantity/unit/note picker
 * are two steps of the same `AppBottomSheet`, never two stacked sheets
 * (RN handles nested Modals unreliably, which is why an earlier version of
 * this component could fail to open the second step).
 */
export function ItemPickerModal({ visible, onClose, onPick }: Props) {
  const trpc = useTRPC();
  const { t, locale } = useTranslation();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [pickedItem, setPickedItem] = useState<CatalogItemForCart | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (!visible) {
      setQuery("");
      setDebounced("");
      setPickedItem(null);
      return;
    }
    // The sheet is still sliding in when this effect fires — `autoFocus`
    // races that animation and often loses on RN. Focus once it's settled.
    const focusTimer = setTimeout(() => searchInputRef.current?.focus(), 300);
    return () => clearTimeout(focusTimer);
  }, [visible]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebounced(query), 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const search = useQuery({
    ...trpc.catalog.search.queryOptions({ query: debounced }),
    enabled: visible && debounced.trim().length >= 2,
  });

  const items = search.data?.items ?? [];

  return (
    <AppBottomSheet
      visible={visible}
      onClose={onClose}
      title={pickedItem ? itemDisplayName(pickedItem, locale) : t("shop.tabSearch")}
      subtitle={pickedItem ? t("shop.pickerTitle") : undefined}
      // The search step has no footer of its own — let the sheet fall
      // through to its default safe-area spacer. The pick step supplies its
      // own footer via `QuantityUnitPicker` (inside children), so passing a
      // real `footer` here too would double it up.
      footer={pickedItem ? null : undefined}
    >
      {pickedItem ? (
        <QuantityUnitPicker
          item={pickedItem}
          onBack={() => setPickedItem(null)}
          onClose={onClose}
          target="order"
          onConfirm={(unitId, qty, note) => {
            onPick(pickedItem, unitId, qty, note);
            setPickedItem(null);
          }}
        />
      ) : (
        <SheetScrollView contentContainerClassName="gap-3 py-4">
          <Input
            ref={searchInputRef}
            value={query}
            onChangeText={setQuery}
            placeholder={t("shop.searchPlaceholder")}
            returnKeyType="search"
          />
          <FlatList
            data={items}
            keyExtractor={(item) => item.id}
            scrollEnabled={false}
            ItemSeparatorComponent={() => <View className="h-px bg-border" />}
            renderItem={({ item }) => (
              <Pressable
                className="flex-row items-center gap-3 py-3 active:opacity-70"
                disabled={item.units.length === 0}
                onPress={() => setPickedItem(item)}
              >
                <ItemThumb uri={item.imageUrl} label={itemDisplayName(item, locale)} size={44} />
                <Text className="flex-1 text-foreground">{itemDisplayName(item, locale)}</Text>
              </Pressable>
            )}
            ListEmptyComponent={
              debounced.trim().length >= 2 && !search.isLoading ? (
                <Text className="py-6 text-center text-muted-foreground">
                  {t("shop.noResults")}
                </Text>
              ) : null
            }
          />
        </SheetScrollView>
      )}
    </AppBottomSheet>
  );
}
