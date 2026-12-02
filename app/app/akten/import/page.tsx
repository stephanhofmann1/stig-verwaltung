import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { query } from "@/lib/db";
import { KEKS_GESAMT } from "@/lib/gesamtsicht";
import { zugaengeFuer } from "@/lib/zugang";
import { AktenImport } from "@/components/AktenImport";

export const dynamic = "force-dynamic";

/**
 * Import mit Sortierplan (lib/sortierplan.ts): die iCloud-Ablage geordnet
 * in die Akten übernehmen. Läuft je Bereich: Dateien des anderen Bereichs
 * werden gezählt und für den zweiten Durchgang nach dem Wechsel stehen
 * gelassen.
 */
export default async function AktenImportSeite() {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung) redirect("/anmelden");
  if (sitzung.rolle !== "verwalter") redirect("/akten");

  const zugaenge = await zugaengeFuer(sitzung);
  const aktiv = zugaenge.find((z) => z.mandant === sitzung.mandant);
  const gesamt = zugaenge.length > 1 && (await cookies()).get(KEKS_GESAMT)?.value === "1";
  const objekte = gesamt
    ? []
    : await query<{ id: string; name: string }>(`SELECT id, name FROM objekt ORDER BY name`);

  return (
    <>
      <div className="titelzeile">
        <h1>Import mit Sortierplan</h1>
        <a className="verweis" href="/akten">Zu den Akten</a>
      </div>
      {gesamt ? (
        <div className="meldung" data-art="warnung">
          In der Gesamtsicht wird nur gelesen. Zum Import links oben einen Bereich wählen.
        </div>
      ) : (
        <AktenImport
          bereich={{ kuerzel: aktiv?.kuerzel ?? "", name: aktiv?.name ?? "" }}
          objekte={objekte}
        />
      )}
    </>
  );
}
