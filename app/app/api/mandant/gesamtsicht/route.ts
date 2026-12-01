import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { KEKS_GESAMT } from "@/lib/gesamtsicht";
import { zugaengeFuer } from "@/lib/zugang";

export const dynamic = "force-dynamic";

/**
 * Gesamtsicht an oder aus (db/042, lib/db.ts).
 *
 * Der Keks sagt nur "ich möchte alle meine Bereiche lesen". Welche das
 * sind, entscheidet bei jeder Abfrage die Datenbank (zugaenge_fuer). Wer
 * nur einen Bereich hat, bekommt den Keks gar nicht erst -- es gäbe
 * nichts zusammenzulegen.
 */
export async function POST(anfrage: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle === "mieter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const roh = (await anfrage.json().catch(() => null)) as { an?: unknown } | null;
  const an = roh?.an === true;
  if (an && (await zugaengeFuer(sitzung)).length < 2) {
    return NextResponse.json({ fehler: "Es gibt nur einen Bereich." }, { status: 409 });
  }
  const antwort = NextResponse.json({ ok: true, an });
  if (an) {
    antwort.cookies.set(KEKS_GESAMT, "1", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 14 * 86_400,
    });
  } else {
    antwort.cookies.delete(KEKS_GESAMT);
  }
  return antwort;
}
