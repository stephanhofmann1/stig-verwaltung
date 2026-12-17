/**
 * Seiten, die Mieter und Interessenten sehen: ohne Menü der Verwaltung, ohne
 * Fußleiste, ohne Assistent. Auch dann, wenn jemand aus der Verwaltung sie
 * angemeldet öffnet.
 */
export function istGastseite(pfad: string): boolean {
  return ["/mieter", "/buchen", "/warteliste"].some((p) => pfad === p || pfad.startsWith(p + "/"));
}
