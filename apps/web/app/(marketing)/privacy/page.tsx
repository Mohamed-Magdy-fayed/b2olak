import { H1, H2, Muted, P } from "@workspace/ui/components/typography";

import { BackHome } from "@/features/marketing/back-home";
import { getT } from "@/lib/i18n";

/** Sourced from the shared i18n dictionary — one edit updates web + mobile. */
export default async function PrivacyPage() {
  const { t } = await getT();

  const sections = [
    { title: t("privacy.s1Title"), body: t("privacy.s1Body") },
    { title: t("privacy.s2Title"), body: t("privacy.s2Body") },
    { title: t("privacy.s3Title"), body: t("privacy.s3Body") },
    { title: t("privacy.s4Title"), body: t("privacy.s4Body") },
    { title: t("privacy.s6Title"), body: t("privacy.s6Body") },
    { title: t("privacy.s7Title"), body: t("privacy.s7Body") },
    { title: t("privacy.s5Title"), body: t("privacy.s5Body") },
  ];

  return (
    <>
      <BackHome />
      <article className="mx-auto w-full max-w-3xl px-4 py-12">
        <H1 className="mb-6">{t("privacy.title")}</H1>
        <div className="flex flex-col gap-4 leading-relaxed">
          <Muted>{t("privacy.lastUpdated")}</Muted>
          {sections.map((s) => (
            <section key={s.title} className="flex flex-col gap-2">
              <H2>{s.title}</H2>
              <P>{s.body}</P>
            </section>
          ))}
        </div>
      </article>
    </>
  );
}
