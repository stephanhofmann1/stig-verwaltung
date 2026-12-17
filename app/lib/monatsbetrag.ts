// Eigene Datei ohne Datenbank, damit auch der Browser damit rechnen kann
// (components/Buchungsverwaltung.tsx). Sollstellung und Buchung rechnen gleich.

/** Tage im Monat, den dieses Datum trifft. */
function tageImMonat(jahr: number, monat1bis12: number): number {
  return new Date(Date.UTC(jahr, monat1bis12, 0)).getUTCDate();
}

/**
 * Betrag für einen Monat. Voller Monat, außer der Mieter zieht mittendrin
 * ein oder aus — dann anteilig nach Tagen.
 */
export function monatsbetrag(
  monatErster: Date,
  beginn: Date,
  ende: Date | null,
  gesamt: number,
): { betrag: number; anteilig: boolean; tage: number; vonTagen: number } {
  const jahr = monatErster.getUTCFullYear();
  const monat = monatErster.getUTCMonth() + 1;
  const tage = tageImMonat(jahr, monat);
  const letzter = new Date(Date.UTC(jahr, monat - 1, tage));

  const von = beginn > monatErster ? beginn : monatErster;
  const bis = ende && ende < letzter ? ende : letzter;

  if (bis < von) return { betrag: 0, anteilig: true, tage: 0, vonTagen: tage };

  const belegt =
    Math.round((bis.getTime() - von.getTime()) / 86_400_000) + 1;

  if (belegt >= tage) {
    return { betrag: gesamt, anteilig: false, tage, vonTagen: tage };
  }
  return {
    betrag: Math.round((gesamt * belegt) / tage * 100) / 100,
    anteilig: true,
    tage: belegt,
    vonTagen: tage,
  };
}
