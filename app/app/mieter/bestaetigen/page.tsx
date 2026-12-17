import type { Metadata } from "next";
import { mieterSprache } from "@/lib/mietersprache";
import { TEXTE } from "@/lib/mietertexte";
import { MieterSprachwahl } from "@/components/MieterSprachwahl";

export const dynamic = "force-dynamic";
// no-referrer: Der Schlüssel steht in der Adresse und soll nirgends mitgehen.
export const metadata: Metadata = {
  title: "Mieterbereich",
  referrer: "no-referrer",
  robots: { index: false },
};

/** Der eine Klick zwischen Mail und Anmeldung (siehe einloesen/route.ts). */
export default async function Bestaetigen({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const sprache = await mieterSprache();
  const t = TEXTE[sprache];
  return (
    <div className="anmeldung mieterseite" lang={sprache}>
      <h1>{t.titel}</h1>
      <p className="hinweis">{t.weiterText}</p>
      <form method="post" action="/mieter/einloesen">
        <input type="hidden" name="token" value={token ?? ""} />
        <div className="knopfreihe">
          <button type="submit">{t.weiter}</button>
        </div>
      </form>
      <MieterSprachwahl sprache={sprache} />
    </div>
  );
}
