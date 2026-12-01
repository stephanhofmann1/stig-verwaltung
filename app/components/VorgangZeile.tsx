import Link from "next/link";
import { KATEGORIE_LABEL } from "@/lib/typen";
import { listenzeit } from "@/lib/formate";
import { initialen, vorschau } from "@/lib/mailtext";
import { fristAngabe } from "@/lib/vorgangslage";
import type { VorgangZeileDaten } from "@/lib/vorgangsliste";
import { NeuerVorgangKnopf, type VorgangVorlage } from "@/components/NeuerVorgang";

/**
 * Eine Zeile wie in Mail: links der Kreis mit den Initialen, oben der
 * Betreff und die Zeit, darunter wer zuletzt was geschrieben hat, ganz
 * unten wo und was -- und die Pillen, die eine Handlung verlangen.
 *
 * Dieselbe Zeile steht in der Liste unter /vorgaenge und auf den Seiten
 * von Einheit, Haus und Mietverhältnis (VorgangKurzliste).
 */
export function VorgangZeile({
  z,
  heute,
  ohneHaus,
  mitStatus,
}: {
  z: VorgangZeileDaten;
  heute: string;
  /** Ist das Haus schon klar (oben gewählt, eigene Seite), steht es nicht in jeder Zeile. */
  ohneHaus?: boolean;
  /** Ohne Gruppen ringsum (Kurzliste) sagt die Zeile selbst, ob sie wartet oder erledigt ist. */
  mitStatus?: boolean;
}) {
  const wer = z.kontakt_name ?? z.letzte_von ?? null;
  const text = z.letzte_text ? vorschau(z.letzte_text, 180) : null;
  const zuletztWir = z.letzte_richtung === "aus";
  const frist = z.frist && z.status !== "erledigt" ? fristAngabe(z.frist, heute) : null;
  const ort = [ohneHaus ? null : z.objekt_name, z.einheit_name].filter(Boolean).join(" · ");

  return (
    <Link href={`/vorgang/${z.id}`} className="vorgangszeile" data-status={z.status}>
      <span className="absenderkreis" aria-hidden="true">
        {initialen(wer ?? z.betreff)}
      </span>
      <span className="vorgangszeile-titel">{z.betreff}</span>
      <time className="zeit" dateTime={new Date(z.letzte_am ?? z.geaendert_am).toISOString()}>
        {listenzeit(z.letzte_am ?? z.geaendert_am)}
      </time>
      <span className="vorgangszeile-text">
        {text ? (
          <>
            <span className="vorgangszeile-wer">{zuletztWir ? "Wir" : (wer ?? "Unbekannt")}:</span>{" "}
            {text}
          </>
        ) : (
          <span className="vorgangszeile-wer">{wer ?? "Noch keine Nachricht"}</span>
        )}
      </span>
      <span className="vorgangszeile-fuss">
        {z.offene_entwuerfe > 0 && z.status !== "erledigt" && (
          <span className="marker" data-art="agent">
            Antwort bereit
          </span>
        )}
        {z.heikel && z.status !== "erledigt" && (
          <span className="marker" data-art="heikel">
            Heikel
          </span>
        )}
        {frist && frist.draengt && (
          <span className="marker" data-art={frist.vorbei ? "fehl" : "warn"}>
            {frist.text}
          </span>
        )}
        {mitStatus && z.status === "wartet" && <span>wartet</span>}
        {mitStatus && z.status === "erledigt" && <span>erledigt</span>}
        {ort && <span>{ort}</span>}
        <span>{KATEGORIE_LABEL[z.kategorie]}</span>
      </span>
    </Link>
  );
}

/**
 * Die Vorgänge, die zu etwas gehören -- auf der Seite von Einheit, Haus
 * oder Mietverhältnis. Mit "Neuer Vorgang", das Haus, Einheit und Mieter
 * schon eingetragen mitbringt.
 */
export function VorgangKurzliste({
  titel = "Vorgänge",
  zeilen,
  heute,
  grenze,
  vorlage,
  leer,
  ohneHaus,
}: {
  titel?: string;
  zeilen: VorgangZeileDaten[];
  heute: string;
  /** Wie viele gezeigt werden; eine Zeile mehr geladen heisst: es gibt weitere. */
  grenze: number;
  vorlage?: VorgangVorlage;
  leer: string;
  ohneHaus?: boolean;
}) {
  const sichtbar = zeilen.slice(0, grenze);
  const offen = zeilen.filter((z) => z.status !== "erledigt").length;
  return (
    <section className="kurzliste">
      <div className="titelzeile">
        <h2>
          {titel}{" "}
          {offen > 0 && <span className="zaehler ziffern">{offen} offen</span>}
        </h2>
        {vorlage && <NeuerVorgangKnopf text="Neuer Vorgang" vorlage={vorlage} still />}
      </div>
      {sichtbar.length === 0 ? (
        <p className="hinweis">{leer}</p>
      ) : (
        <div className="vorgangsliste">
          {sichtbar.map((z) => (
            <VorgangZeile key={z.id} z={z} heute={heute} ohneHaus={ohneHaus} mitStatus />
          ))}
        </div>
      )}
      {zeilen.length > grenze && (
        <Link className="verweis" href="/vorgaenge">
          Alle Vorgänge
        </Link>
      )}
    </section>
  );
}
