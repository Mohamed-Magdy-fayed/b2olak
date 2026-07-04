import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ACTIVE_ORDER_STATUSES } from "@workspace/validators/order-status";

import { useAppAlert } from "@/components/ui/app-alert";
import { ChatInput } from "@/components/ui/chat-input";
import { ChatMessage } from "@/components/ui/chat-message";
import { ScreenFooter } from "@/components/ui/keyboard-screen";
import { Screen, ScreenBackHeader } from "@/components/ui/screen";
import { useTranslation } from "@/lib/i18n";
import { useTRPC } from "@/lib/trpc";

/**
 * Standalone chat page (as opposed to the in-order bottom sheet in
 * `orders/[id].tsx`) — deep-linked to directly from a "new message" push
 * notification, where mutating an already-mounted order screen's sheet state
 * proved unreliable. Shows a not-available state instead of a broken chat
 * when the order can't be chatted on (not found, no access, no driver yet,
 * or cancelled).
 */
export function OrderChatScreen({ role }: { role: "customer" | "driver" }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const appAlert = useAppAlert();
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const base = role === "driver" ? "/(driver)" : "/(customer)";
  const [chatMessage, setChatMessage] = useState("");
  const scrollRef = useRef<ScrollView>(null);

  const goToOrder = () => router.replace(`${base}/orders/${orderId}` as never);

  const orderOptions = trpc.orders.byId.queryOptions({ orderId: orderId! });
  const { data: order, isLoading, error } = useQuery({
    ...orderOptions,
    enabled: !!orderId,
  });
  const chatActive = !!order && !!order.driverId && order.status !== "cancelled";

  const chatOptions = trpc.orderChat.list.queryOptions({ orderId: orderId! });
  const { data: chatMessages } = useQuery({
    ...chatOptions,
    enabled: !!orderId && chatActive,
    refetchInterval: () =>
      order && ACTIVE_ORDER_STATUSES.includes(order.status) ? 5_000 : false,
  });

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [chatMessages?.length]);

  // The chat input lives in the pinned footer, outside this scroll view, so
  // there's no focused field inside it to auto-lift when the keyboard opens.
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const sub = Keyboard.addListener(showEvent, () =>
      scrollRef.current?.scrollToEnd({ animated: true }),
    );
    return () => sub.remove();
  }, []);

  const sendMessage = useMutation(
    trpc.orderChat.send.mutationOptions({
      onMutate: async (vars) => {
        await queryClient.cancelQueries({ queryKey: chatOptions.queryKey });
        const prev = queryClient.getQueryData(chatOptions.queryKey);
        const optimisticId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        queryClient.setQueryData(chatOptions.queryKey, (old) => [
          ...(old ?? []),
          {
            id: optimisticId,
            senderId: "",
            senderRole: role,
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

  if (isLoading) {
    return (
      <Screen padded={false}>
        <ScreenBackHeader title={t("chat.title")} onBack={goToOrder} className="px-4" />
      </Screen>
    );
  }

  if (error || !order || !chatActive) {
    return (
      <Screen padded={false}>
        <ScreenBackHeader title={t("chat.title")} onBack={goToOrder} className="px-4" />
        <View className="flex-1 items-center justify-center px-4">
          <Text className="text-center text-muted-foreground">{t("chat.notAvailable")}</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <ScreenBackHeader
        title={t("shop.orderNumber", { number: String(order.orderNumber) })}
        onBack={goToOrder}
        className="px-4"
      />
      <ScrollView
        ref={scrollRef}
        className="flex-1 px-4"
        contentContainerClassName="gap-3 pb-4"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
      >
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
      </ScrollView>
      <ScreenFooter>
        <ChatInput
          value={chatMessage}
          onChangeText={setChatMessage}
          onSend={() => sendMessage.mutate({ orderId: orderId!, body: chatMessage.trim() })}
          placeholder={t("chat.placeholder")}
        />
      </ScreenFooter>
    </Screen>
  );
}
