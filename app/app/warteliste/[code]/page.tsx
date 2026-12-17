import type { Metadata } from "next";
import { mitMandant } from "@/lib/mandant";
import { findeWarteliste, wartend } from "@/lib/zimmerbuchung";
import { BUCHUNG, geld, langerTag } from "@/lib/buchungstexte";
import { mieterSprache } from "@/lib/mietersprache";
import { MieterSprachwahl } from "@/components/MieterSprachwahl";
import { WartelisteLoeschen } from "@/components/WartelisteLoeschen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Warteliste der Westanlage 9",
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function Warteliste({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const z = await findeWarteliste(code);
  const w = z ? await mitMandant(z.mandant, () => wartend(z.id)) : null;
  const s = await mieterSprache();
  const t = BUCHUNG[s];
  return (
    <div className="mieterseite buchung" lang={s}>
      {w ? (
        <>
          <h1>{t.wlTitel}</h1>
          <p>
            <strong>{w.name}</strong><br />
            {t.ab} {w.wunsch_ab ? langerTag(w.wunsch_ab, s) : t.sofort}
            {w.max_miete ? `, ${t.bis} ${geld(w.max_miete, s)}` : ""}
          </p>
          <p>{t.wlText}</p>
          <WartelisteLoeschen code={code} sprache={s} />
        </>
      ) : (
        <>
          <h1>{t.wlWeg}</h1>
          <p>{t.wlWegText}</p>
        </>
      )}
      <MieterSprachwahl sprache={s} />
    </div>
  );
}
