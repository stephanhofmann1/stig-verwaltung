/**
 * Wie der Stand eines Briefs heißt -- im Postausgang, beim Mieter, am
 * Vorgang und in den Akten dasselbe Wort.
 *
 * Eigene Datei ohne Datenbank und Dateisystem, damit auch die Akten im
 * Browser (components/Akten.tsx) sie laden dürfen. lib/briefe.ts reicht
 * sie weiter.
 */
export const BRIEF_STATUS_TEXT: Record<string, string> = {
  entwurf: "Entwurf",
  wird_uebermittelt: "wird übermittelt …",
  uebermittelt: "übermittelt",
  versendet: "an die Post übergeben",
  zugestellt: "zugestellt",
  fehler: "Fehler",
  verworfen: "verworfen",
};
