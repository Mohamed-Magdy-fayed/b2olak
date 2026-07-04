import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Input } from "@/components/ui/input";
import { useTranslation } from "@/lib/i18n";

export function ChatInput({
  value,
  onChangeText,
  onSend,
  placeholder,
  disabled,
}: {
  value: string;
  onChangeText: (value: string) => void;
  onSend: () => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const { locale } = useTranslation();
  return (
    <View className="flex-row items-end gap-2">
      <Input
        className="flex-1"
        multiline
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        editable={!disabled}
      />
      <Pressable
        disabled={disabled || !value.trim()}
        className="size-12 items-center justify-center rounded-full bg-primary active:opacity-80 disabled:opacity-50"
        onPress={onSend}
      >
        <Ionicons
          name="send"
          size={18}
          color="#0E0E10"
          style={locale === "ar" ? { transform: [{ scaleX: -1 }] } : undefined}
        />
      </Pressable>
    </View>
  );
}
