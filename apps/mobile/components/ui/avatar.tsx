import { Text, View } from "react-native";

/** Initials-only avatar — no user photo field exists yet. */
export function Avatar({ initial, className }: { initial: string; className?: string }) {
  return (
    <View
      className={`size-7 items-center justify-center rounded-full bg-elevated ${className ?? ""}`}
    >
      <Text className="text-xs font-medium text-muted-foreground">{initial}</Text>
    </View>
  );
}
