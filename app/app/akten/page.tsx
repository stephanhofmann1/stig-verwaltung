import { redirect } from "next/navigation";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { objektSicht } from "@/lib/objektsicht";
import { Akten } from "@/components/Akten";

export const dynamic = "force-dynamic";

/**
 * Die Akten: alles, was zur Hausverwaltung an Papier gehört, an einem Ort
 * (lib/akten.ts). Je Haus ein Ordnerbaum, dazu "Allgemein" für das, was zu
 * keinem Haus gehört -- Gesellschaft, Steuer, Bank.
 *
 * Steht die Objektwahl links auf einem Haus, öffnen die Akten dort.
 */
export default async function AktenSeite({
  searchParams,
}: {
  searchParams: Promise<{ bereich?: string; ordner?: string }>;
}) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung) redirect("/anmelden");
  if (sitzung.rolle === "mieter") redirect("/mieter");

  const { objekte, gewaehlt } = await objektSicht();
  const sp = await searchParams;
  const bereich =
    sp.bereich && (sp.bereich === "allgemein" || objekte.some((o) => o.id === sp.bereich))
      ? sp.bereich
      : (gewaehlt?.id ?? "allgemein");

  return (
    <>
      <div className="titelzeile">
        <h1>Akten</h1>
        <span className="knopfreihe">
          {sitzung.rolle === "verwalter" && <a className="verweis" href="/akten/import">Import mit Sortierplan</a>}
          <a className="verweis" href="/posteingang">Posteingang</a>
        </span>
      </div>
      <Akten
        objekte={objekte.map((o) => ({ id: o.id, name: o.name }))}
        darfSchreiben={sitzung.rolle === "verwalter"}
        start={{ bereich, ordner: sp.ordner ?? "" }}
      />
    </>
  );
}
