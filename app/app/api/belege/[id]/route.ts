import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { one } from "@/lib/db";
import { pruefeKostenart } from "@/lib/kostenarten";

export const dynamic = "force-dynamic";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ctx = { params: Promise<{ id: string }> };

/**
 * Einen Beleg berichtigen.
 *
 * WOFÜR
 *
 * Belege kommen mit Feldern herein, die jemand abgelesen hat -- von
 * Hand, per Texterkennung oder aus einem Dateinamen. Ein Kassenbon über
 * 62,68 € stand so als 62,08 € in den Büchern, weil der Dateiname es so
 * sagte, und weil es keine Kontobewegung über 62,08 € gab, galt er
 * obendrein als "außerhalb der Konten bezahlt". Bisher ließ sich ein
 * solcher Fehler nur beheben, indem man den Beleg ein zweites Mal
 * hochlud. Dann stand er zweimal in den Büchern.
 *
 * WAS GEÄNDERT WERDEN DARF
 *
 * Nur die Felder, die beim Hochladen gesetzt werden: Aussteller,
 * Belegnummer, Belegdatum, Bruttobetrag, Objekt, Kostenart,
 * Umlagefähigkeit und "bezahlt außerhalb". Nicht die Datei, nicht der
 * Ablagepfad und keine Zuordnung zu Kontobewegungen -- dafür gibt es
 * eigene Wege. Es wird nur geändert, was im Körper steht; ein fehlendes
 * Feld bleibt, wie es ist. `null` löscht einen Wert ausdrücklich.
 *
 * Kostenart nur aus der bekannten Liste, wie beim Hochladen. Wer die
 * Kostenart auf "anschaffung" setzt, macht den Beleg zum Anlagegut;
 * wer sie davon wegnimmt, nimmt die Markierung zurück.
 */
export async function PATCH(anfrage: Request, ctx: Ctx) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle === "mieter" || sitzung.rolle === "lesen") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }

  const { id } = await ctx.params;
  if (!UUID.test(id)) {
    return NextResponse.json({ fehler: "Ungültige Beleg-ID." }, { status: 400 });
  }

  let roh: Record<string, unknown>;
  try {
    roh = (await anfrage.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ fehler: "Kein gültiges JSON." }, { status: 400 });
  }
  if (!roh || typeof roh !== "object") {
    return NextResponse.json({ fehler: "Kein gültiges JSON." }, { status: 400 });
  }

  const setzen: string[] = [];
  const werte: unknown[] = [id];
  const feld = (spalte: string, wert: unknown) => {
    werte.push(wert);
    setzen.push(`${spalte} = $${werte.length}`);
  };
  const text = (w: unknown, max: number) =>
    w === null ? null : String(w).trim().slice(0, max) || null;

  if ("aussteller" in roh) feld("aussteller", text(roh.aussteller, 120));
  if ("belegnummer" in roh) feld("belegnummer", text(roh.belegnummer, 60));

  if ("belegdatum" in roh) {
    const d = roh.belegdatum;
    if (d !== null && !(typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))) {
      return NextResponse.json(
        { fehler: "Belegdatum bitte als JJJJ-MM-TT." },
        { status: 400 },
      );
    }
    feld("belegdatum", d);
  }

  if ("betrag_brutto" in roh) {
    const b = roh.betrag_brutto;
    if (b !== null && !(typeof b === "number" && Number.isFinite(b) && b > 0)) {
      return NextResponse.json(
        { fehler: "Der Bruttobetrag muss eine positive Zahl sein." },
        { status: 400 },
      );
    }
    feld("betrag_brutto", b === null ? null : Math.round(b * 100) / 100);
  }

  if ("objekt_id" in roh) {
    const o = roh.objekt_id;
    if (o !== null && !(typeof o === "string" && UUID.test(o))) {
      return NextResponse.json({ fehler: "Ungültige Objekt-ID." }, { status: 400 });
    }
    feld("objekt_id", o);
  }

  if ("kostenart" in roh) {
    if (roh.kostenart === null) {
      feld("kostenart", null);
      feld("anlagegut", null);
    } else {
      const art = pruefeKostenart(roh.kostenart);
      if (!art) {
        return NextResponse.json({ fehler: "Unbekannte Kostenart." }, { status: 400 });
      }
      feld("kostenart", art.schluessel);
      feld("anlagegut", art.schluessel === "anschaffung" ? true : null);
    }
  }

  if ("umlagefaehig" in roh) {
    const u = roh.umlagefaehig;
    feld("umlagefaehig", u === "ja" ? true : u === "nein" ? false : null);
  }

  if ("bezahlt_ausserhalb" in roh) {
    feld("bezahlt_ausserhalb", text(roh.bezahlt_ausserhalb, 200));
  }

  if (setzen.length === 0) {
    return NextResponse.json({ fehler: "Nichts zu ändern." }, { status: 400 });
  }

  const beleg = await one<{ id: string }>(
    `UPDATE beleg SET ${setzen.join(", ")} WHERE id = $1
     RETURNING id, aussteller, belegnummer, belegdatum::text,
               betrag_brutto::text, objekt_id, kostenart, umlagefaehig,
               anlagegut, bezahlt_ausserhalb`,
    werte,
  );
  if (!beleg) {
    return NextResponse.json({ fehler: "Beleg nicht gefunden." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, beleg });
}
