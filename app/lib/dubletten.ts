/**
 * Doppelt gelieferte Kontoumsätze aussortieren.
 *
 * Dieselbe Bankbuchung kann zweimal ankommen: einmal als CSV-Export, einmal
 * über die Bankanbindung. Die Bank liefert den Verwendungszweck dabei nicht
 * zeichengleich (Zeilenumbruch statt Leerzeichen, Zusätze wie
 * "DAUERAUFTRAG"), der Fingerabdruck unterscheidet sich, und der
 * Unique-Schlüssel greift nicht. Am 07.12.2026 waren so rund 80 Bewegungen
 * doppelt -- und bei acht Mietern dieselbe Zahlung zweimal angerechnet.
 *
 * Was als doppelt gilt, entscheidet die Datenbank (doppelte_buchungen,
 * Migration 045), damit Import, Bankabruf und Bestandsbereinigung dieselbe
 * Regel benutzen. Hier wird sie am Ende jeder Einlieferung angewandt, noch
 * in deren Transaktion: Was gerade eingefügt wurde und einer früher
 * gelieferten Buchung entspricht, fällt wieder heraus. Die ältere Buchung
 * mit ihren Zuordnungen und Belegen bleibt unberührt.
 *
 * Zwei echte, gleichlautende Zahlungen am selben Tag kommen in derselben
 * Einlieferung an und haben deshalb dasselbe importiert_am -- die Regel
 * lässt sie in Ruhe.
 */
export async function streicheDubletten(c: {
  query: (sql: string) => Promise<{ rowCount: number | null }>;
}): Promise<number> {
  const r = await c.query(
    `DELETE FROM buchung
      WHERE id IN (SELECT entfaellt FROM doppelte_buchungen(now()))`,
  );
  return r.rowCount ?? 0;
}
