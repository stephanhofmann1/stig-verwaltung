import { loeseZugangEin } from "@/lib/mieter";
import { mitMandant } from "@/lib/mandant";
import { baueSitzung, COOKIE_MAXALTER_MIETER, COOKIE_NAME } from "@/lib/sitzung";
import { sendeSystemmail } from "@/lib/versand";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Löst einen Anmelde- oder Bestätigungslink ein und setzt die Sitzung.
 *
 * Nur per POST, ausgelöst durch den Knopf auf /mieter/bestaetigen. Viele
 * Postfächer (auch an Hochschulen) rufen Links zur Virenprüfung selbst auf.
 * Beim Einlösen per GET war der Link dann verbraucht, bevor ihn jemand sah.
 *
 * Danach eine Umleitung ohne Token in der Adresse, relativ -- siehe
 * app/e/[code]/route.ts.
 */
const nach = (ort: string) =>
  new NextResponse(null, { status: 303, headers: { Location: ort, "Cache-Control": "no-store" } });

/** Links aus Mails von vor der Umstellung. */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  return nach(`/mieter/bestaetigen?token=${encodeURIComponent(token)}`);
}

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const daten = await loeseZugangEin(String(form?.get("token") ?? "")).catch((e) => {
    console.error("[mieter/einloesen]", e);
    return null;
  });
  if (!daten) return nach("/mieter/anmelden?abgelaufen=1");

  if (daten.neue_email) {
    // Die Verwaltung erfährt sofort, wer sich angemeldet hat. War es die
    // falsche Person, sperrt sie den Zugang.
    const an = process.env.LAGEBERICHT_AN ?? process.env.BERICHT_AN;
    if (an) {
      const basis = `https://${process.env.DOMAIN ?? "stig-immobilien.de"}`;
      await mitMandant(daten.mandant_id, () =>
        sendeSystemmail({
          an,
          betreff: `Mieterbereich: ${daten.anzeigename} ist angemeldet`,
          text: [
            `${daten.anzeigename} (${daten.objekt}, ${daten.einheit}) hat die Einladung angenommen.`,
            `E-Mail-Adresse: ${daten.neue_email}`,
            "",
            "Das war die falsche Person? Dann hier den Zugang sperren:",
            `${basis}/mietverhaeltnis/${daten.mietverhaeltnis_id}#mieterbereich`,
          ].join("\n"),
        }),
      ).catch((e) => console.error("[mieter/einloesen] Nachricht:", e));
    }
  }

  const antwort = nach("/mieter");
  antwort.cookies.set(
    COOKIE_NAME,
    baueSitzung({
      name: daten.anzeigename.replaceAll("|", " "),
      mandant: daten.mandant_id,
      rolle: "mieter",
      mietverhaeltnis: daten.mietverhaeltnis_id,
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: COOKIE_MAXALTER_MIETER,
    },
  );
  return antwort;
}
