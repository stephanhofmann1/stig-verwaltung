import { NextResponse } from "next/server";
import { mandantFuerAdresse, mitMandant } from "@/lib/mandant";
import { pruefeEmail } from "@/lib/mieterzugang";
import { pruefeTelefon, pruefeText } from "@/lib/buchungsregeln";
import { findeWarteliste, loescheWartend, trageEin, VERTRAGSHAUS } from "@/lib/zimmerbuchung";

export const dynamic = "force-dynamic";

/** Die Website liegt auf einer anderen Domain, siehe oeffentlich/anfrage. */
const CORS = { "access-control-allow-origin": "*" } as const;
const antwort = (rumpf: unknown, status = 200) => NextResponse.json(rumpf, { status, headers: CORS });

/**
 * Auf die Warteliste setzen. Antwort bei Fehlern mit `feld`, damit das
 * Formular die Stelle zeigt. Ob die Adresse schon eingetragen war, erfährt
 * niemand.
 */
export async function POST(req: Request) {
  const mandant = await mandantFuerAdresse(new URL(req.url).searchParams.get("host") ?? "");
  if (!mandant) return antwort({ feld: "host" }, 404);
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return antwort({ feld: "name" }, 400);
  // Honigtopf: unsichtbares Feld, das nur Programme ausfüllen.
  if (String(b.webseite ?? "")) return antwort({ ok: true });

  const s = (k: string) => String(b[k] ?? "").trim();
  const name = pruefeText(s("name"), 2, 120);
  const email = pruefeEmail(s("email"));
  if (!name) return antwort({ feld: "name" }, 400);
  if (!email) return antwort({ feld: "email" }, 400);
  const telefon = s("telefon") ? pruefeTelefon(s("telefon")) : null;
  if (s("telefon") && !telefon) return antwort({ feld: "telefon" }, 400);
  const ab = /^\d{4}-\d{2}-\d{2}$/.test(s("wunsch_ab")) && !Number.isNaN(Date.parse(s("wunsch_ab"))) ? s("wunsch_ab") : null;
  const max = Math.round(Number(s("max_miete")));

  try {
    const e = await mitMandant(mandant, () =>
      trageEin({
        haus: VERTRAGSHAUS, name, email, telefon, wunsch_ab: ab,
        max_miete: max >= 100 && max <= 10000 ? max : null,
        nachricht: s("nachricht").slice(0, 1000) || null,
        sprache: s("sprache") === "en" ? "en" : "de",
      }),
    );
    return e === "ok" ? antwort({ ok: true }) : antwort({ feld: e }, e === "zu_oft" ? 429 : 400);
  } catch (x) {
    console.error("[warteliste]", x);
    return antwort({ feld: "server" }, 500);
  }
}

/** Den eigenen Eintrag löschen, mit dem Code aus der E-Mail. */
export async function DELETE(req: Request) {
  const b = (await req.json().catch(() => null)) as { code?: unknown } | null;
  const w = await findeWarteliste(String(b?.code ?? ""));
  if (w) await mitMandant(w.mandant, () => loescheWartend(w.id));
  return NextResponse.json({ ok: true });
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" },
  });
}
