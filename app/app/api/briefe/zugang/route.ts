import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { darfSchreiben } from "@/lib/dokumente";
import { guthaben, setzePostanschrift, speichereZugang } from "@/lib/briefe";
import type { LxpModus } from "@/lib/letterxpress";

export const dynamic = "force-dynamic";

/**
 * Den LetterXpress-Zugang und die Absenderanschrift pflegen; das Guthaben
 * abfragen.
 *
 * Der API-Schlüssel kommt hier einmal herein und geht nie wieder hinaus:
 * Keine Antwort dieser Route enthält ihn, und gespeichert wird er nur
 * verschlüsselt (lib/briefe.ts, speichereZugang).
 */

export async function GET() {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || !darfSchreiben(sitzung.rolle)) {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  try {
    const g = await guthaben();
    return NextResponse.json({ ok: true, guthaben: g.betrag, waehrung: g.waehrung });
  } catch (e) {
    return NextResponse.json({ fehler: (e as Error).message }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || !darfSchreiben(sitzung.rolle)) {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    benutzer?: string;
    schluessel?: string;
    modus?: string;
    postanschrift?: string;
  };

  try {
    if (typeof body.postanschrift === "string") {
      await setzePostanschrift(body.postanschrift);
    }
    if (typeof body.benutzer === "string") {
      await speichereZugang({
        benutzer: body.benutzer,
        schluessel: String(body.schluessel ?? ""),
        modus: (body.modus === "live" ? "live" : "test") as LxpModus,
        wer: sitzung.name,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ fehler: (e as Error).message }, { status: 422 });
  }
}
