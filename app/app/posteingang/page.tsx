import { redirect } from "next/navigation";
import Link from "next/link";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { ladeAutonomie, ladeBriefe } from "@/lib/posteingang";
import { Posteingang, type Brief } from "@/components/Posteingang";
import { PostReiter } from "@/components/PostReiter";

export const dynamic = "force-dynamic";

/**
 * Der Posteingang: Briefe einreichen, lesen lassen, entscheiden.
 * Wie es arbeitet und was es nie ohne Mensch tut: lib/posteingang.ts.
 */
export default async function PosteingangSeite() {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung) redirect("/anmelden");
  if (sitzung.rolle === "mieter") redirect("/mieter");

  const [offen, erledigt, autonomie] = await Promise.all([
    ladeBriefe({ erledigte: false }),
    ladeBriefe({ erledigte: true }),
    ladeAutonomie(),
  ]);
  const zuEntscheiden = offen.reduce(
    (n, b) => n + b.handlungen.filter((h) => h.status === "vorgeschlagen").length,
    0,
  );
  const selbst = autonomie.arten.filter((a) => a.stufe === "selbst").length;
  const reif = autonomie.arten.filter((a) => a.vorschlagen);

  return (
    <>
      <PostReiter aktiv="eingang" />
      <div className="titelzeile">
        <h1>Posteingang</h1>
        <span className="zaehler">
          {zuEntscheiden === 0 ? "nichts offen" : `${zuEntscheiden} zu entscheiden`}
        </span>
      </div>

      <p className="hinweis">
        {autonomie.notaus
          ? "Notaus ist an: Es läuft nichts selbsttätig."
          : selbst === 0
            ? "Jeder Schritt wartet auf dein Ja."
            : `${selbst} Art(en) von Schritten laufen selbsttätig.`}{" "}
        <Link href="/einstellungen#selbststaendigkeit">Selbstständigkeit einstellen</Link>
      </p>
      {reif.length > 0 && !autonomie.notaus && (
        <div className="meldung" data-art="info">
          <strong>Vorschlag</strong>
          {reif.map((r) => r.art).join(", ")}: Die letzten {reif[0].serie} Vorschläge hast du unverändert
          angenommen. Unter Einstellungen kannst du diese Schritte künftig selbsttätig laufen lassen.
        </div>
      )}

      <Posteingang
        offen={offen as unknown as Brief[]}
        erledigt={erledigt as unknown as Brief[]}
        darfSchreiben={sitzung.rolle === "verwalter"}
      />
    </>
  );
}
