/*
  DIE ZEITZONE STEHT JETZT DABEI (01.12.2026)

  Der Dienst `app` laeuft ohne TZ (compose.yaml setzt sie nur fuer
  `aufgaben`), Node rechnet dort also in UTC. Jede Uhrzeit in der Akte
  stand deshalb eine Stunde zu frueh da, im Sommer zwei: Die Mail, deren
  Zitatkopf "Am 12.11.2026 um 12:39 schrieb …" sagt, erschien in der
  Akte mit 11:39. Die Formate nennen die Zone jetzt selbst -- dann stimmt
  die Anzeige unabhaengig davon, wie der Rechner eingestellt ist.
*/
const ZONE = "Europe/Berlin";

const ZEIT = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: ZONE,
});

const TAG = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: ZONE,
});

/** "2026-12-01" -- das Kalenderdatum in Deutschland, nicht in UTC. */
const ISO_TAG = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: ZONE,
});

const UHR = new Intl.DateTimeFormat("de-DE", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: ZONE,
});

const WOCHENTAG = new Intl.DateTimeFormat("de-DE", { weekday: "long", timeZone: ZONE });

const TAG_KURZ = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  timeZone: ZONE,
});

const TAG_MONAT = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  timeZone: ZONE,
});

const LANG = new Intl.DateTimeFormat("de-DE", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: ZONE,
});

/** Das heutige Datum in Deutschland als "JJJJ-MM-TT". */
export function heuteIso(jetzt: Date = new Date()): string {
  return ISO_TAG.format(jetzt);
}

/** Ganze Kalendertage von `von` bis `bis` (beides "JJJJ-MM-TT"). */
export function tageZwischen(von: string, bis: string): number {
  const a = Date.UTC(+von.slice(0, 4), +von.slice(5, 7) - 1, +von.slice(8, 10));
  const b = Date.UTC(+bis.slice(0, 4), +bis.slice(5, 7) - 1, +bis.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/**
 * Wie Apple Mail die Zeit in einer Liste zeigt: heute die Uhrzeit,
 * gestern "Gestern", in dieser Woche den Wochentag, sonst das Datum.
 */
export function listenzeit(wert: string | Date | null, jetzt: Date = new Date()): string {
  if (!wert) return "—";
  const d = new Date(wert);
  const tage = tageZwischen(ISO_TAG.format(d), ISO_TAG.format(jetzt));
  if (tage <= 0) return UHR.format(d);
  if (tage === 1) return "Gestern";
  if (tage < 7) return WOCHENTAG.format(d);
  return TAG_KURZ.format(d);
}

/**
 * Die Zeit über einer Nachricht im Verlauf: "Heute, 06:39",
 * "Gestern, 23:11", "Montag, 06:39", "19. Nov., 06:39".
 */
export function verlaufszeit(wert: string | Date | null, jetzt: Date = new Date()): string {
  if (!wert) return "—";
  const d = new Date(wert);
  const tage = tageZwischen(ISO_TAG.format(d), ISO_TAG.format(jetzt));
  const uhr = UHR.format(d);
  if (tage <= 0) return `Heute, ${uhr}`;
  if (tage === 1) return `Gestern, ${uhr}`;
  if (tage < 7) return `${WOCHENTAG.format(d)}, ${uhr}`;
  if (ISO_TAG.format(d).slice(0, 4) === ISO_TAG.format(jetzt).slice(0, 4)) {
    return `${TAG_MONAT.format(d)}, ${uhr}`;
  }
  return TAG.format(d);
}

/** "Donnerstag, 19. November 2026 um 06:39" -- für den Tooltip. */
export function zeitLang(wert: string | Date | null): string {
  if (!wert) return "—";
  return LANG.format(new Date(wert)).replace(/, (\d{2}:\d{2})$/, " um $1");
}

export function zeitpunkt(wert: string | Date | null): string {
  if (!wert) return "—";
  return ZEIT.format(new Date(wert));
}

export function tag(wert: string | Date | null): string {
  if (!wert) return "—";
  return TAG.format(new Date(wert));
}

/** "vor 3 Stunden", "gestern", "vor 4 Tagen" — kurz, für Listen. */
export function seit(wert: string | Date | null): string {
  if (!wert) return "—";
  const dann = new Date(wert).getTime();
  const min = Math.round((Date.now() - dann) / 60000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  const std = Math.round(min / 60);
  if (std < 24) return `vor ${std} Std.`;
  const tage = Math.round(std / 24);
  if (tage === 1) return "gestern";
  if (tage < 30) return `vor ${tage} Tagen`;
  return TAG.format(new Date(wert));
}

export function aktenzeichen(nummer: number): string {
  return String(nummer).padStart(4, "0");
}

/**
 * Der deutsche Name eines naechtlichen Laufs.
 *
 * Die Kennung links ist der Wert in der Datenbank und im Zeitplaner -- sie
 * bleibt, wie sie ist, sonst findet der Lauf seine Zeile nicht mehr. Nur
 * angezeigt wird der Name rechts: "sollstellungen" sagt dem Vermieter
 * nichts darueber, dass dort die Mieten gestellt und die Zahlungen
 * zugeordnet werden.
 *
 * Stand bis zum 27.11.2026 nur in app/laeufe/page.tsx; das Cockpit zeigte
 * daneben die nackten Kennungen ("bankabruf", "agent").
 *
 * Eine unbekannte Kennung bleibt sichtbar, statt zu verschwinden: Kommt ein
 * neuer Lauf dazu, soll er in der Liste auftauchen -- und zwar auffaellig
 * genug, dass jemand ihm einen Namen gibt.
 */
const LAUF_NAMEN: Record<string, string> = {
  bankabruf: "Kontoabruf",
  buchungen: "Zimmerbuchungen",
  mailabruf: "E-Mail-Abruf",
  agent: "Antwortentwürfe",
  nachfassen: "Nachfassen",
  sollstellungen: "Mieten stellen und zuordnen",
  lagebericht: "Lagebericht",
};

export function laufName(kennung: string): string {
  return LAUF_NAMEN[kennung] ?? kennung;
}
