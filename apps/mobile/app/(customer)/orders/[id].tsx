import { useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { formatQty, isMoneyKind } from "@workspace/validators/units";

import { useAppAlert } from "@/components/ui/app-alert";
import { useScreenBottomPadding } from "@/components/ui/keyboard-insets";
import { ScreenFooter } from "@/components/ui/keyboard-screen";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ItemPickerModal } from "@/components/item-picker-modal";
import { QuantityUnitSheet } from "@/components/quantity-unit-sheet";
import { Screen, ScreenBackHeader } from "@/components/ui/screen";
import { OrderDetailSkeleton } from "@/components/ui/skeleton";
import { AppBottomSheet } from "@/components/ui/bottom-sheet";
import { ChatMessage } from "@/components/ui/chat-message";
import { ChatMessageList } from "@/components/ui/chat-message-list";
import { ChatInput } from "@/components/ui/chat-input";
import { useTranslation } from "@/lib/i18n";
import { useTRPC } from "@/lib/trpc";
import { useCart } from "@/lib/cart-store";

const ACTIVE = ["placed", "assigned", "shopping", "purchased", "delivering"];
const TIMELINE = [
  "placed",
  "assigned",
  "shopping",
  "purchased",
  "delivering",
  "delivered",
] as const;

export default function OrderDetailScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { t, locale } = useTranslation();
  const appAlert = useAppAlert();
  const { id } = useLocalSearchParams<{ id: string }>();
  const cart = useCart();
  const bottomPadding = useScreenBottomPadding();
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [swapTargetId, setSwapTargetId] = useState<string | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessage, setChatMessage] = useState("");

  const orderOptions = trpc.orders.byId.queryOptions({ orderId: id! });
  const { data: order, isLoading } = useQuery({
    ...orderOptions,
    enabled: !!id,
    refetchInterval: (query) =>
      query.state.data && ACTIVE.includes(query.state.data.status)
        ? 5_000
        : false,
  });

  const cancel = useMutation(
    trpc.orders.cancel.mutationOptions({
      // Optimistically flip the status so the UI reflects the cancel instantly;
      // roll back if the server rejects it.
      onMutate: async () => {
        await queryClient.cancelQueries({ queryKey: orderOptions.queryKey });
        const prev = queryClient.getQueryData(orderOptions.queryKey);
        queryClient.setQueryData(orderOptions.queryKey, (old) =>
          old ? ({ ...old, status: "cancelled" } as typeof old) : old,
        );
        return { prev };
      },
      onError: (err, _vars, ctx) => {
        if (ctx?.prev)
          queryClient.setQueryData(orderOptions.queryKey, ctx.prev);
        appAlert(t("common.error"), err.message);
      },
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: orderOptions.queryKey });
        void queryClient.invalidateQueries({
          queryKey: trpc.orders.mine.queryKey(),
        });
      },
    }),
  );

  // Customers may fully edit items (add/remove/qty/unit) before the driver
  // starts shopping, and again — same capability, restricted to lines the
  // driver hasn't resolved yet — while the driver's shopping-edit window is
  // open. The window stays open across multiple edits; the customer submits
  // when done.
  const editable = order?.status === "placed" || order?.status === "assigned";
  const shoppingEditActive = order?.status === "shopping" && !!order?.editUnlockedAt;
  const canEditItems = editable || shoppingEditActive;
  // Full-editable lines' unit choices, enriched exactly like the "Order
  // Again" flow — reused so tapping a line opens the same qty/unit/note
  // sheet the cart already uses, instead of a bespoke picker.
  const { data: lineEnrichment } = useQuery({
    ...trpc.orders.reorderData.queryOptions({ orderId: id! }),
    enabled: !!id && canEditItems,
  });
  const enrichmentByItemId = new Map((lineEnrichment ?? []).map((e) => [e.itemId, e]));

  const invalidateOrder = () =>
    void queryClient.invalidateQueries({ queryKey: orderOptions.queryKey });

  // These three optimistically patch the order cache at the call site (see
  // buildOptimisticLine / confirmRemove below) instead of in onMutate, since
  // rendering a line needs data (item name, unit code/kind) that isn't part
  // of the mutation input but IS available where the item was picked.
  // onSettled always reconciles with the server's actual state.
  const addItem = useMutation(
    trpc.orders.addItem.mutationOptions({
      onError: (err) => appAlert(t("common.error"), err.message),
      onSettled: invalidateOrder,
    }),
  );
  const removeItem = useMutation(
    trpc.orders.removeItem.mutationOptions({
      onError: (err) => appAlert(t("common.error"), err.message),
      onSettled: invalidateOrder,
    }),
  );
  const swapItem = useMutation(
    trpc.orders.swapItem.mutationOptions({
      onError: (err) => appAlert(t("common.error"), err.message),
      onSettled: invalidateOrder,
    }),
  );
  const submitEdits = useMutation(
    trpc.orders.submitShoppingEdits.mutationOptions({
      // Hide the banner instantly; roll back if the server rejects it.
      onMutate: async () => {
        await queryClient.cancelQueries({ queryKey: orderOptions.queryKey });
        const prev = queryClient.getQueryData(orderOptions.queryKey);
        queryClient.setQueryData(orderOptions.queryKey, (old) =>
          old ? ({ ...old, editUnlockedAt: null } as typeof old) : old,
        );
        return { prev };
      },
      onError: (err, _vars, ctx) => {
        if (ctx?.prev) queryClient.setQueryData(orderOptions.queryKey, ctx.prev);
        appAlert(t("common.error"), err.message);
      },
      onSettled: invalidateOrder,
    }),
  );

  // Wallet redemption happens once, automatically, when the driver finishes
  // shopping — so `walletApplied` is genuinely empty until then. Preview the
  // balance that will be applied so it isn't a surprise.
  const prePurchase =
    order?.status === "placed" || order?.status === "assigned" || order?.status === "shopping";
  const { data: walletBalance } = useQuery({
    ...trpc.wallet.myBalance.queryOptions(),
    enabled: prePurchase,
  });

  const chatOptions = trpc.orderChat.list.queryOptions({ orderId: id! });
  const { data: chatMessages } = useQuery({
    ...chatOptions,
    enabled: !!id && !!order?.driverId,
    refetchInterval: (query) =>
      query.state.data && order && ACTIVE.includes(order.status) ? 5_000 : false,
  });
  const sendMessage = useMutation(
    trpc.orderChat.send.mutationOptions({
      // Show the message instantly instead of waiting on the round-trip; roll
      // back and restore the draft text if the server rejects it.
      onMutate: async (vars) => {
        await queryClient.cancelQueries({ queryKey: chatOptions.queryKey });
        const prev = queryClient.getQueryData(chatOptions.queryKey);
        const optimisticId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        queryClient.setQueryData(chatOptions.queryKey, (old) => [
          ...(old ?? []),
          {
            id: optimisticId,
            senderId: "",
            senderRole: "customer" as const,
            body: vars.body,
            createdAt: new Date(),
            isOwn: true as const,
          },
        ]);
        setChatMessage("");
        return { prev };
      },
      onError: (err, vars, ctx) => {
        if (ctx?.prev) queryClient.setQueryData(chatOptions.queryKey, ctx.prev);
        setChatMessage(vars.body);
        appAlert(t("common.error"), err.message);
      },
      onSettled: () => void queryClient.invalidateQueries({ queryKey: chatOptions.queryKey }),
    }),
  );

  const reorder = useMutation({
    mutationFn: () =>
      queryClient.fetchQuery(trpc.orders.reorderData.queryOptions({ orderId: id! })),
    onSuccess: (items) => {
      if (items.length === 0) {
        appAlert(t("common.error"), t("shop.reorderNoItems"));
        return;
      }
      cart.clear();
      for (const item of items) {
        if (!item.selectedUnitId) continue;
        cart.add(
          {
            itemId: item.itemId,
            nameEn: item.nameEn,
            nameAr: item.nameAr,
            units: item.units as import("@/lib/cart-store").CartUnit[],
            unitId: item.selectedUnitId,
            note: item.customerNote,
          },
          item.qty,
        );
      }
      router.push("/(customer)/cart");
    },
    onError: (err) => appAlert(t("common.error"), err.message),
  });

  if (isLoading || !order) {
    return (
      <Screen padded={false}>
        <ScreenBackHeader
          onBack={() => void router.push("/orders")}
          title=""
          className="px-4"
        />
        <OrderDetailSkeleton />
      </Screen>
    );
  }

  const reachedStatuses = new Set(
    order.statusEvents.map((event) => event.toStatus),
  );
  const cancelled = order.status === "cancelled";
  const canCancel = order.status === "placed" || order.status === "assigned";

  const orderId = order.id;

  type OrderLine = (typeof order)["items"][number];

  /** Builds the line as it'll render immediately after an add/edit/swap — the
   * server round-trip (and its market-price/audit-column fields) reconciles
   * on settle. */
  function buildOptimisticLine(
    lineId: string,
    item: import("@/lib/cart-store").CatalogItemForCart,
    unitId: string,
    qty: number,
    note: string | undefined,
  ): OrderLine {
    const unit = item.units.find((u) => u.id === unitId)!;
    return {
      id: lineId,
      orderId,
      itemId: item.id,
      nameSnapshotEn: item.nameEn,
      nameSnapshotAr: item.nameAr,
      qty: String(qty),
      unit: unit.code,
      unitKind: unit.kind,
      customerNote: note ?? null,
      status: "pending",
      actualUnitPrice: null,
      actualLineTotal: null,
      marketAvgPrice: null,
      marketSampleCount: 0,
      createdAt: new Date(),
      createdBy: null,
      updatedAt: null,
      updatedBy: null,
      deletedAt: null,
      deletedBy: null,
    };
  }

  function confirmRemove(orderItemId: string) {
    appAlert(t("shop.removeItemConfirmTitle"), t("shop.removeItemConfirmMessage"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.confirm"),
        style: "destructive",
        onPress: () => {
          const prev = queryClient.getQueryData(orderOptions.queryKey);
          queryClient.setQueryData(orderOptions.queryKey, (old) =>
            old
              ? ({ ...old, items: old.items.filter((it) => it.id !== orderItemId) } as typeof old)
              : old,
          );
          removeItem.mutate(
            { orderId, orderItemId },
            {
              onError: () => {
                if (prev) queryClient.setQueryData(orderOptions.queryKey, prev);
              },
            },
          );
        },
      },
    ]);
  }
  const isTerminal = order.status === "delivered" || order.status === "cancelled";

  const editingLine = order.items.find((l) => l.id === editingLineId) ?? null;
  const editingEnrichment = editingLine ? enrichmentByItemId.get(editingLine.itemId) : undefined;

  return (
    <Screen padded={false}>
      <ScrollView
        className="flex-1 px-4"
        contentContainerClassName="gap-4"
        // No pinned footer in mid-flight statuses — the last card must clear
        // the nav bar itself.
        contentContainerStyle={{ paddingBottom: bottomPadding }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <ScreenBackHeader
          onBack={() => void router.push("/orders")}
          title={t("shop.orderNumber", { number: String(order.orderNumber) })}
        />

        {/* timeline */}
        <Card className="gap-0">
          {cancelled ? (
            <View className="flex-row items-center gap-2">
              <Ionicons name="close-circle" size={20} color="#F0584F" />
              <Text className="text-lg font-bold text-destructive">
                {t("shop.status.cancelled")}
              </Text>
            </View>
          ) : (
            TIMELINE.map((step, i) => {
              const reached = reachedStatuses.has(step);
              const event = order.statusEvents.find((e) => e.toStatus === step);
              const last = i === TIMELINE.length - 1;
              return (
                <View key={step} className="flex-row gap-3">
                  {/* node + connector rail */}
                  <View className="items-center">
                    <View
                      className={`size-5 items-center justify-center rounded-full ${reached ? "bg-primary" : "border border-border bg-elevated"
                        }`}
                    >
                      {reached ? (
                        <Ionicons name="checkmark" size={12} color="#0E0E10" />
                      ) : null}
                    </View>
                    {!last ? (
                      <View
                        className={`my-1 w-0.5 flex-1 ${reached ? "bg-primary/50" : "bg-border"
                          }`}
                      />
                    ) : null}
                  </View>
                  <View
                    className={`flex-1 flex-row items-start justify-between ${last ? "" : "pb-4"
                      }`}
                  >
                    <Text
                      className={`flex-1 ${reached
                        ? "font-semibold text-foreground"
                        : "text-muted-foreground"
                        }`}
                    >
                      {t(`shop.status.${step}`)}
                    </Text>
                    {event ? (
                      <Text className="text-xs text-muted-foreground">
                        {new Date(event.createdAt).toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
        </Card>

        {/* driver info */}
        {order.driver?.name && !cancelled ? (() => {
          const driver = order.driver;
          return (
            <Card className="gap-3">
              <Text className="font-semibold text-foreground">
                {t("shop.driverInfo.title")}
              </Text>
              <View className="flex-1 gap-1">
                <View className="flex-row items-center gap-2">
                  <Ionicons name="bicycle-outline" size={18} color="#9B968C" />
                  <Text className="text-sm text-foreground">{driver.name}</Text>
                </View>
                {driver.driverProfile?.vehiclePlate ? (
                  <Text className="text-sm text-muted-foreground">
                    {t("shop.driverInfo.licensePlate", {
                      plate: driver.driverProfile.vehiclePlate,
                    })}
                  </Text>
                ) : null}
              </View>
              <View className="flex-row gap-2">
                <View className="flex-row items-center justify-between gap-2">
                  <Pressable
                    className="h-10 flex-row items-center justify-center gap-2 rounded-2xl border border-border px-4 active:opacity-80"
                    onPress={() => setChatOpen(true)}
                  >
                    <Ionicons name="chatbubble-outline" size={16} color="#C9A227" />
                    <Text className="text-sm font-medium text-foreground">
                      {t("chat.openChat")}
                    </Text>
                  </Pressable>
                  {driver.phone ? (
                    <Pressable
                      className="h-10 flex-row items-center justify-center gap-2 rounded-2xl border border-border px-4 active:opacity-80"
                      onPress={() => void Linking.openURL(`tel:${driver.phone}`)}
                    >
                      <Ionicons name="call-outline" size={16} color="#C9A227" />
                      <Text className="text-sm font-medium text-foreground">
                        {t("shop.driverInfo.callDriver")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </Card>
          );
        })() : null}

        {/* driver-gated shopping-edit window */}
        {shoppingEditActive ? (
          <Card className="gap-2 border-warning bg-warning/10">
            <View className="flex-row items-center gap-2">
              <Ionicons name="alert-circle-outline" size={18} color="#E5A33D" />
              <Text className="flex-1 font-semibold text-warning">
                {t("shop.editWindowBannerTitle")}
              </Text>
            </View>
            <Text className="text-sm text-warning">
              {t("shop.editWindowBannerBody")}
            </Text>
          </Card>
        ) : null}

        {/* lines */}
        <Card className="gap-2">
          {order.items.map((line) => {
            const name =
              (locale === "ar" ? line.nameSnapshotAr : line.nameSnapshotEn) ??
              line.nameSnapshotAr ??
              line.nameSnapshotEn ??
              "—";
            const unavailable = line.status === "unavailable";
            // During the shopping-edit window, only lines the driver hasn't
            // resolved yet stay editable — a found/substituted line means
            // they've already paid for it in-store.
            const canModifyLine =
              editable ||
              (shoppingEditActive && (line.status === "pending" || line.status === "unavailable"));
            const hasEnrichment = enrichmentByItemId.has(line.itemId);
            return (
              <View key={line.id} className="gap-2">
                <View className="flex-row items-center justify-between gap-2">
                  <Text
                    className={`flex-1 ${unavailable ? "text-muted-foreground line-through" : "text-foreground"
                      }`}
                  >
                    {name} —{" "}
                    {isMoneyKind(line.unitKind)
                      ? t("shop.egpWorth", { amount: Number(line.qty) })
                      : `${formatQty(Number(line.qty), line.unitKind)} ${t(`units.${line.unit}` as never)}`}
                  </Text>
                  {line.status !== "pending" ? (
                    <Text
                      className={`shrink-0 text-xs font-semibold ${unavailable ? "text-destructive" : "text-success"
                        }`}
                    >
                      {t(`shop.lineStatus.${line.status}`)}
                      {line.actualLineTotal ? ` • ${line.actualLineTotal} EGP` : ""}
                    </Text>
                  ) : null}
                  {canModifyLine ? (
                    <Pressable
                      className="flex-row items-center gap-1.5 rounded-full border border-primary px-3 py-1.5 active:opacity-70"
                      disabled={!hasEnrichment}
                      onPress={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        setEditingLineId(line.id);
                      }}
                    >
                      <Ionicons name="pencil-outline" size={13} color="#C9A227" />
                      <Text className="text-xs font-semibold text-primary">
                        {t("shop.editItem")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {canModifyLine ? (
                  <View className="flex-row gap-4">
                    <Pressable hitSlop={8} onPress={() => confirmRemove(line.id)}>
                      <Text className="text-xs font-semibold text-destructive">
                        {t("shop.remove")}
                      </Text>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => setSwapTargetId(line.id)}>
                      <Text className="text-xs font-semibold text-primary">
                        {t("shop.replaceItem")}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          })}
          {canEditItems ? (
            <Pressable
              className="flex-row items-center gap-2 rounded-2xl border border-dashed border-primary px-3 py-2.5 active:opacity-70"
              onPress={() => setAddPickerOpen(true)}
            >
              <Ionicons name="add-circle-outline" size={18} color="#C9A227" />
              <Text className="font-semibold text-primary">{t("shop.addOrderItem")}</Text>
            </Pressable>
          ) : null}
          <View className="mt-2 gap-1 border-t border-border pt-2">
            <View className="flex-row justify-between">
              <Text className="text-muted-foreground">{t("shop.deliveryFee")}</Text>
              <Text className="text-foreground">{order.deliveryFee} EGP</Text>
            </View>
            {Number(order.walletApplied) > 0 ? (
              <View className="flex-row justify-between">
                <Text className="text-muted-foreground">{t("shop.walletApplied")}</Text>
                <Text className="text-success">-{order.walletApplied} EGP</Text>
              </View>
            ) : prePurchase && Number(walletBalance?.balance) > 0 ? (
              <View className="flex-row justify-between">
                <Text className="text-muted-foreground">{t("shop.walletWillApply")}</Text>
                <Text className="text-success">{walletBalance!.balance} EGP</Text>
              </View>
            ) : null}
            {order.codTotal ? (
              <View className="flex-row justify-between">
                <Text className="font-bold text-foreground">
                  {t("shop.codTotal")}
                </Text>
                <Text className="text-lg font-black text-primary">
                  {order.codTotal} EGP
                </Text>
              </View>
            ) : null}
          </View>
        </Card>

      </ScrollView>

      {canCancel ? (
        <ScreenFooter>
          <Button
            variant="destructive"
            label={t("shop.cancelOrder")}
            loading={cancel.isPending}
            onPress={() =>
              appAlert(t("shop.cancelOrder"), t("shop.cancelConfirm"), [
                { text: t("common.cancel"), style: "cancel" },
                {
                  text: t("common.confirm"),
                  style: "destructive",
                  onPress: () => cancel.mutate({ orderId: order.id }),
                },
              ])
            }
          />
        </ScreenFooter>
      ) : null}
      {isTerminal ? (
        <ScreenFooter>
          <Button
            label={t("shop.orderAgain")}
            loading={reorder.isPending}
            onPress={() => reorder.mutate()}
          />
        </ScreenFooter>
      ) : null}
      {shoppingEditActive ? (
        <ScreenFooter>
          <Button
            label={t("shop.submitEdits")}
            loading={submitEdits.isPending}
            onPress={() => submitEdits.mutate({ orderId: order.id })}
          />
        </ScreenFooter>
      ) : null}

      <ItemPickerModal
        visible={addPickerOpen}
        onClose={() => setAddPickerOpen(false)}
        onPick={(item, unitId, qty, note) => {
          const existing = order.items.find((it) => it.itemId === item.id);
          const lineId = existing?.id ?? `optimistic-${Date.now()}`;
          const line = buildOptimisticLine(lineId, item, unitId, qty, note || undefined);
          const prev = queryClient.getQueryData(orderOptions.queryKey);
          queryClient.setQueryData(orderOptions.queryKey, (old) =>
            old
              ? ({
                ...old,
                items: existing
                  ? old.items.map((it) => (it.id === existing.id ? line : it))
                  : [...old.items, line],
              } as typeof old)
              : old,
          );
          addItem.mutate(
            { orderId: order.id, itemId: item.id, unitId, qty, note: note || undefined },
            {
              onError: () => {
                if (prev) queryClient.setQueryData(orderOptions.queryKey, prev);
              },
            },
          );
        }}
      />
      <ItemPickerModal
        visible={swapTargetId !== null}
        onClose={() => setSwapTargetId(null)}
        onPick={(item, unitId, qty, note) => {
          if (!swapTargetId) return;
          const targetId = swapTargetId;
          const line = buildOptimisticLine(targetId, item, unitId, qty, note || undefined);
          const prev = queryClient.getQueryData(orderOptions.queryKey);
          queryClient.setQueryData(orderOptions.queryKey, (old) =>
            old
              ? ({ ...old, items: old.items.map((it) => (it.id === targetId ? line : it)) } as typeof old)
              : old,
          );
          swapItem.mutate(
            { orderId: order.id, orderItemId: targetId, itemId: item.id, unitId, qty, note: note || undefined },
            {
              onError: () => {
                if (prev) queryClient.setQueryData(orderOptions.queryKey, prev);
              },
            },
          );
          setSwapTargetId(null);
        }}
      />

      {editingLine && editingEnrichment ? (
        <QuantityUnitSheet
          item={{
            id: editingLine.itemId,
            nameEn: editingEnrichment.nameEn,
            nameAr: editingEnrichment.nameAr,
            units: editingEnrichment.units as import("@/lib/cart-store").CartUnit[],
            defaultUnit: null,
          }}
          visible={editingLine !== null}
          onClose={() => setEditingLineId(null)}
          initialUnitId={editingEnrichment.selectedUnitId}
          initialQty={Number(editingLine.qty)}
          initialNote={editingLine.customerNote ?? undefined}
          target="order"
          onConfirm={(unitId, qty, note) => {
            const line = buildOptimisticLine(
              editingLine.id,
              {
                id: editingLine.itemId,
                nameEn: editingEnrichment.nameEn,
                nameAr: editingEnrichment.nameAr,
                units: editingEnrichment.units as import("@/lib/cart-store").CartUnit[],
                defaultUnit: null,
              },
              unitId,
              qty,
              note || undefined,
            );
            const prev = queryClient.getQueryData(orderOptions.queryKey);
            queryClient.setQueryData(orderOptions.queryKey, (old) =>
              old
                ? ({
                  ...old,
                  items: old.items.map((it) => (it.id === editingLine.id ? line : it)),
                } as typeof old)
                : old,
            );
            addItem.mutate(
              { orderId: order.id, itemId: editingLine.itemId, unitId, qty, note: note || undefined },
              {
                onError: () => {
                  if (prev) queryClient.setQueryData(orderOptions.queryKey, prev);
                },
              },
            );
          }}
          onRemove={() => {
            const orderItemId = editingLine.id;
            setEditingLineId(null);
            confirmRemove(orderItemId);
          }}
        />
      ) : null}

      <AppBottomSheet
        visible={chatOpen}
        onClose={() => setChatOpen(false)}
        title={t("chat.title")}
        avoid="inset"
        footer={
          <ChatInput
            value={chatMessage}
            onChangeText={setChatMessage}
            onSend={() => sendMessage.mutate({ orderId: order.id, body: chatMessage.trim() })}
            placeholder={t("chat.placeholder")}
          />
        }
      >
        <ChatMessageList itemCount={chatMessages?.length ?? 0} visible={chatOpen}>
          {chatMessages?.length === 0 ? (
            <Text className="text-center text-sm text-muted-foreground">{t("chat.empty")}</Text>
          ) : null}
          {chatMessages?.map((message) => (
            <ChatMessage
              key={message.id}
              body={message.body}
              align={message.isOwn ? "own" : "other"}
              senderInitial={
                message.isOwn
                  ? undefined
                  : (message.senderRole === "driver" ? t("chat.driver") : t("chat.customer")).charAt(0)
              }
              timestamp={new Date(message.createdAt).toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
              })}
            />
          ))}
        </ChatMessageList>
      </AppBottomSheet>
    </Screen>
  );
}
