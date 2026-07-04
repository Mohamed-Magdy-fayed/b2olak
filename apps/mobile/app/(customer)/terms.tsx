import { ScrollView, Text, View } from "react-native";

import { useScreenBottomPadding } from "@/components/ui/keyboard-insets";
import { Screen, ScreenBackHeader } from "@/components/ui/screen";
import { useTranslation } from "@/lib/i18n";

export default function TermsScreen() {
  const { t } = useTranslation();
  const bottomPadding = useScreenBottomPadding();

  const sections = [
    { title: t("terms.s1Title"), body: t("terms.s1Body") },
    { title: t("terms.s2Title"), body: t("terms.s2Body") },
    { title: t("terms.s3Title"), body: t("terms.s3Body") },
    { title: t("terms.s4Title"), body: t("terms.s4Body") },
    { title: t("terms.s5Title"), body: t("terms.s5Body") },
    { title: t("terms.s6Title"), body: t("terms.s6Body") },
    { title: t("terms.s7Title"), body: t("terms.s7Body") },
  ];

  return (
    <Screen padded={false}>
      <ScreenBackHeader title={t("terms.title")} className="px-4" />
      <ScrollView
        className="flex-1 px-4"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottomPadding }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text className="mb-5 text-sm text-muted-foreground">
          {t("terms.lastUpdated")}
        </Text>
        {sections.map((s) => (
          <View key={s.title} className="mb-5 gap-2">
            <Text className="font-display text-lg text-foreground">
              {s.title}
            </Text>
            <Text className="text-base leading-relaxed text-muted-foreground">
              {s.body}
            </Text>
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}
