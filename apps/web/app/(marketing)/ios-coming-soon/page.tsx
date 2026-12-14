import Link from "next/link";

import { H1, P } from "@workspace/ui/components/typography";

import { BackHome } from "@/features/marketing/back-home";
import { WaitlistForm } from "@/features/marketing/waitlist-form";
import { getT } from "@/lib/i18n";

/** Where the "Download for iPhone" button lands until the App Store link is set. */
export default async function IosComingSoonPage() {
  const { t } = await getT();

  return (
    <>
      <BackHome />
      <section className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
        <H1>{t("landing.download.iosSoonTitle")}</H1>
        <P className="text-muted-foreground">{t("landing.download.iosSoonBody")}</P>
        <WaitlistForm />
        <Link href="/shop" className="underline underline-offset-4">
          {t("landing.download.orderOnWeb")}
        </Link>
      </section>
    </>
  );
}
