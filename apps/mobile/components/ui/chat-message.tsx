import { Text, View } from "react-native";

import { Avatar } from "@/components/ui/avatar";

export type ChatMessageAlign = "own" | "other";

export function ChatMessage({
  body,
  timestamp,
  senderLabel,
  senderInitial,
  align,
}: {
  body: string;
  timestamp?: string;
  senderLabel?: string;
  senderInitial?: string;
  align: ChatMessageAlign;
}) {
  const own = align === "own";
  return (
    <View className={`flex-row gap-2 ${own ? "flex-row-reverse self-end" : "self-start"}`}>
      {!own && senderInitial ? <Avatar initial={senderInitial} /> : null}
      <View className={`max-w-[80%] gap-1 ${own ? "items-end" : "items-start"}`}>
        <View
          className={`rounded-2xl px-3.5 py-2 ${
            own ? "rounded-ee-sm bg-primary" : "rounded-ss-sm bg-elevated"
          }`}
        >
          <Text className={`text-sm ${own ? "text-primary-foreground" : "text-foreground"}`}>
            {body}
          </Text>
        </View>
        {senderLabel || timestamp ? (
          <Text className="px-1 text-xs text-muted-foreground">
            {senderLabel}
            {senderLabel && timestamp ? " · " : ""}
            {timestamp}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
