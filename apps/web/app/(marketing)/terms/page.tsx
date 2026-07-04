import { H1, H2, Muted, P } from "@workspace/ui/components/typography";

import { BackHome } from "@/features/marketing/back-home";
import { getT } from "@/lib/i18n";

/** Sourced from the shared i18n dictionary — one edit updates web + mobile. */
export default async function TermsPage() {
  const { t } = await getT();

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
    <>
      <BackHome />
      <article className="mx-auto w-full max-w-3xl px-4 py-12">
        <H1 className="mb-6">{t("terms.title")}</H1>
        <div className="flex flex-col gap-4 leading-relaxed">
          <Muted>{t("terms.lastUpdated")}</Muted>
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
