import { useEffect, useRef, type ReactNode } from "react";
import { Keyboard, Platform } from "react-native";
import {
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewRef,
} from "react-native-keyboard-controller";

/**
 * Body of a chat sheet (`AppBottomSheet avoid="inset"`). Must be keyboard-aware
 * like every other inset-sheet body (`SheetFormScrollView`) — a plain
 * `ScrollView` with `flex-1` collapses to zero height inside the sheet's
 * `max-h-[85%]` card (no definite height to grow into), and the sticky footer
 * then renders on top of nothing, looking like the whole sheet vanished.
 * `"shrink"` (not `flex-1`) matches the working sheet-body pattern.
 */
export function ChatMessageList({
  children,
  itemCount,
  visible,
}: {
  children: ReactNode;
  itemCount: number;
  /** Sheet's open state — re-scrolls to bottom on open, not just on new messages. */
  visible?: boolean;
}) {
  const scrollRef = useRef<KeyboardAwareScrollViewRef>(null);
  const scrollToEnd = () => scrollRef.current?.scrollToEnd({ animated: true });

  useEffect(() => {
    scrollToEnd();
  }, [itemCount, visible]);

  // The chat input lives in the sheet's footer, outside this scroll view, so
  // there's no focused field inside it to auto-lift when the keyboard opens —
  // without this, the keyboard just covers the latest messages.
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const sub = Keyboard.addListener(showEvent, scrollToEnd);
    return () => sub.remove();
  }, []);

  return (
    <KeyboardAwareScrollView
      ref={scrollRef}
      className="shrink"
      contentContainerClassName="gap-3 p-3"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </KeyboardAwareScrollView>
  );
}
