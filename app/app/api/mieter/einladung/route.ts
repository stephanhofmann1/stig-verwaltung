import { NextResponse } from "next/server";
import { one } from "@/lib/db";
import { mitMandant } from "@/lib/mandant";
import { pruefeEmail, siehEinladung, trageEmailEin } from "@/lib/mieterzugang";
import { sendeSystemmail } from "@/lib/versand";

export const dynamic = "force-dynamic";

/**
 * Adresse zu einer Einladung eintragen (ohne Anmeldung erreichbar).
 *
 * Der Schutz ist der Code (59 Bit, 14 Tage). Mehr als fünf Mails je Stunde
 * gehen je Einladung nicht hinaus (db/050). Antwort nur als Kennwort; den
 * Satz dazu wählt die Seite in der Sprache des Mieters.
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { code?: unknown; email?: unknown } | null;
  const email = pruefeEmail(String(b?.email ?? ""));
  if (!email) return NextResponse.json({ grund: "email" }, { status: 400 });

  const code = String(b?.code ?? "");
  const ort = await siehEinladung(code);
  const e = await trageEmailEin(code, email);
  if (e.ergebnis !== "ok" || !ort) {
    const grund = e.ergebnis === "ok" ? "ungueltig" : e.ergebnis;
    return NextResponse.json({ grund }, { status: grund === "zu_oft" ? 429 : 409 });
  }

  const basis = `https://${process.env.DOMAIN ?? "stig-immobilien.de"}`;
  const link = `${basis}/mieter/bestaetigen?token=${encodeURIComponent(e.token)}`;
  // Haus, Wohnung und Vermieter stehen ausdrücklich da. Die erste Fassung
  // ("Bitte bestätigen", ein Link, zwei Sätze) hat GMX am 17.12.2026 trotz
  // gültigem SPF, DKIM und DMARC als Spam einsortiert.
  const r = await mitMandant(e.mandant, async () => {
    const vermieter = await one<{ name: string }>(`SELECT name FROM mandant WHERE id = aktueller_mandant()`);
    return sendeSystemmail({
      an: email,
      betreff: `Ihr Mieterbereich für ${ort.objekt}, ${ort.einheit}`,
      text: [
        `Hallo ${e.anzeigename},`,
        "",
        `Sie haben diese E-Mail-Adresse gerade für Ihren Mieterbereich eingetragen (${ort.objekt}, ${ort.einheit}).`,
        "",
        "Hier öffnen Sie Ihren Bereich:",
        link,
        "",
        "Dort finden Sie Ihre Unterlagen und Infos zum Haus und können Schäden melden. Der Link gilt 24 Stunden. Danach melden Sie sich einfach mit dieser E-Mail-Adresse an.",
        "",
        "Haben Sie sich nicht eingetragen? Dann löschen Sie diese E-Mail. Es passiert nichts.",
        "",
        "Viele Grüße",
        vermieter?.name ?? "Ihre Hausverwaltung",
        "",
        "---",
        "",
        `Hello ${e.anzeigename},`,
        "",
        `you just entered this email address for your tenant area (${ort.objekt}, ${ort.einheit}). Use the link above to open it. It is valid for 24 hours. After that, just log in with this email address.`,
      ].join("\n"),
    });
  }).catch((x) => ({ ok: false, fehler: String(x) }));
  if (!r.ok) {
    console.error("[mieter/einladung] Versand:", r.fehler);
    return NextResponse.json({ grund: "versand" }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
