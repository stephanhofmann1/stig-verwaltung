import type { Metadata } from "next";
import Link from "next/link";
import { siehEinladung } from "@/lib/mieterzugang";
import { mieterSprache } from "@/lib/mietersprache";
import { TEXTE } from "@/lib/mietertexte";
import { MieterEinladung } from "@/components/MieterEinladung";
import { MieterSprachwahl } from "@/components/MieterSprachwahl";

export const dynamic = "force-dynamic";
// Ohne Namen und Wohnung: Dieser Titel erscheint in der Linkvorschau.
export const metadata: Metadata = {
  title: "Einladung zum Mieterbereich",
  description: "Persönlicher Zugang für Mieter",
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function Einladung({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const sprache = await mieterSprache();
  const t = TEXTE[sprache];
  const e = await siehEinladung(code);

  return (
    <div className="anmeldung mieterseite" lang={sprache}>
      {!e ? (
        <>
          <h1>{t.einladungAlt}</h1>
          <p className="hinweis">{t.einladungAltText}</p>
          <p>
            <Link href="/mieter/anmelden" className="verweis">{t.zurAnmeldung}</Link>
          </p>
        </>
      ) : (
        <>
          <h1>{t.hallo} {e.rufname || e.anzeigename}</h1>
          <p className="einladung-ort">{e.objekt}, {e.einheit}</p>
          {e.offen ? (
            <MieterEinladung code={code} sprache={sprache} />
          ) : (
            <p className="hinweis">
              {t.einladungSpaeter}{" "}
              <strong>
                {new Date(e.beginn + "T12:00:00Z").toLocaleDateString(
                  sprache === "en" ? "en-GB" : "de-DE",
                  { day: "numeric", month: "long", year: "numeric" },
                )}
              </strong>
              . {t.einladungSpaeterText}
            </p>
          )}
        </>
      )}
      <MieterSprachwahl sprache={sprache} />
    </div>
  );
}
