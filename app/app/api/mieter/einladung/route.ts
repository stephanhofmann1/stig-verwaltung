import { NextResponse } from "next/server";
import { mitMandant } from "@/lib/mandant";
import { pruefeEmail, trageEmailEin } from "@/lib/mieterzugang";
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

  const e = await trageEmailEin(String(b?.code ?? ""), email);
  if (e.ergebnis !== "ok") {
    return NextResponse.json({ grund: e.ergebnis }, { status: e.ergebnis === "zu_oft" ? 429 : 409 });
  }

  const basis = `https://${process.env.DOMAIN ?? "stig-immobilien.de"}`;
  const link = `${basis}/mieter/bestaetigen?token=${encodeURIComponent(e.token)}`;
  const r = await mitMandant(e.mandant, () =>
    sendeSystemmail({
      an: email,
      betreff: "Bitte bestätigen: Ihr Mieterbereich / Please confirm your email",
      text: [
        `Hallo ${e.anzeigename},`,
        "",
        "mit diesem Link bestätigen Sie Ihre E-Mail-Adresse und öffnen Ihren Mieterbereich:",
        "",
        link,
        "",
        "Der Link gilt 24 Stunden. Haben Sie das nicht angefordert, können Sie diese Mail ignorieren.",
        "",
        "---",
        "",
        "Use the link above to confirm your email address and open your tenant area.",
        "It is valid for 24 hours. If you did not request this, ignore this email.",
      ].join("\n"),
    }),
  ).catch((x) => ({ ok: false, fehler: String(x) }));
  if (!r.ok) {
    console.error("[mieter/einladung] Versand:", r.fehler);
    return NextResponse.json({ grund: "versand" }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
