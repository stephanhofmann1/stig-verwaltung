import { redirect } from "next/navigation";
import Link from "next/link";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { istBetreiber } from "@/lib/einstellungen";
import { ladeWuensche } from "@/lib/wuensche";
import { Wuensche } from "@/components/Wuensche";

export const dynamic = "force-dynamic";

/**
 * Weiterentwickeln: Wünsche an die Software. Ablauf und Schutz in
 * lib/wuensche.ts. Nur für den Betreiber -- ein Wunsch ändert die
 * Anwendung für alle, die sie nutzen.
 */
export default async function WuenscheSeite() {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung) redirect("/anmelden");
  if (sitzung.rolle !== "verwalter" || !(await istBetreiber())) redirect("/einstellungen");

  const wuensche = await ladeWuensche();
  return (
    <>
      <Link className="zurueck" href="/einstellungen">‹ Einstellungen</Link>
      <div className="titelzeile">
        <h1>Weiterentwickeln</h1>
      </div>
      <p className="hinweis">
        Beschreib, was die Software können soll. Die KI baut es als Vorschlag und lässt alle Prüfungen laufen. Live
        geht es erst, wenn du „Übernehmen“ klickst -- und nur, wenn die Prüfung grün ist.
      </p>
      <Wuensche anfang={wuensche} zugang={!!process.env.GITHUB_TOKEN} />
    </>
  );
}
