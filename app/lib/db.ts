import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { gesetzterMandant } from "./mandant";
import { KEKS_GESAMT, NUR_LESEN } from "./gesamtsicht";

declare global {
  // eslint-disable-next-line no-var
  var __stigPool: Pool | undefined;
}

export const pool =
  global.__stigPool ??
  new Pool({
    connectionString:
      process.env.DATABASE_URL ?? "postgres://stig_app:stig@127.0.0.1:5432/stig",
    max: 10,
  });

if (process.env.NODE_ENV !== "production") global.__stigPool = pool;

/**
 * Den Mandanten fuer diese Abfrage bestimmen.
 *
 * Erst der ausdrueckliche Kontext (mitMandant), dann das Sitzungscookie.
 * Das Cookie zu lesen klappt nur waehrend einer Anfrage -- ausserhalb wirft
 * next/headers, und dann bleibt es bei null.
 */
async function mandantBestimmen(): Promise<string | null> {
  const gesetzt = gesetzterMandant();
  if (gesetzt) return gesetzt;
  try {
    const { mandantAusSitzung } = await import("./anmeldung");
    return await mandantAusSitzung();
  } catch {
    return null;
  }
}

/**
 * Setzt app.mandant fuer die Dauer der Transaktion.
 *
 * SET LOCAL und nicht SET: Die Verbindung geht danach zurueck in den Pool
 * und wird vom naechsten Aufruf weiterbenutzt -- womoeglich fuer einen
 * anderen Mandanten. Eine sitzungsweite Einstellung waere genau der Fehler,
 * den die ganze Konstruktion verhindern soll.
 */
async function setzeMandant(c: PoolClient, mandantId: string) {
  await c.query(`SELECT set_config('app.mandant', $1, true)`, [mandantId]);
}

/**
 * Die Gesamtsicht (db/042): Wer mehrere Bereiche hat, kann sie zusammen
 * LESEN. Dann wird app.mandanten auf diese Bereiche gesetzt, und die
 * Transaktion laeuft READ ONLY -- in der Gesamtsicht wird nichts geaendert,
 * auch nicht aus Versehen im falschen Bereich.
 *
 * Die Liste kommt aus zugaenge_fuer() (lib/zugang.ts), also aus der
 * Datenbank, nicht aus dem Keks. Der Keks sagt nur "ich moechte die
 * Gesamtsicht"; welche Bereiche das sind, entscheidet die Datenbank.
 *
 * Nie bei ausdruecklichem Kontext (mitMandant): Naechtliche Laeufe und der
 * Maileingang arbeiten immer in genau einem Mandanten.
 */
export { KEKS_GESAMT, NUR_LESEN };

const zugangsCache = new Map<string, { bis: number; ids: string[] }>();

async function gesamtsichtBestimmen(): Promise<string[] | null> {
  if (gesetzterMandant()) return null;
  try {
    const { cookies } = await import("next/headers");
    if ((await cookies()).get(KEKS_GESAMT)?.value !== "1") return null;
    const { angemeldeteSitzung } = await import("./anmeldung");
    const sitzung = await angemeldeteSitzung();
    if (!sitzung || sitzung.rolle === "mieter") return null;
    const schluessel = `${sitzung.name}|${sitzung.heimat ?? sitzung.mandant}`;
    const gemerkt = zugangsCache.get(schluessel);
    if (gemerkt && gemerkt.bis > Date.now()) return gemerkt.ids.length > 1 ? gemerkt.ids : null;
    const { zugaengeFuer } = await import("./zugang");
    const ids = (await zugaengeFuer(sitzung)).map((z) => z.mandant);
    // 30 Sekunden: Ein entzogener Zugang wirkt spaetestens dann.
    zugangsCache.set(schluessel, { bis: Date.now() + 30_000, ids });
    return ids.length > 1 ? ids : null;
  } catch {
    return null;
  }
}

function uebersetze(e: unknown): unknown {
  // 25006: read_only_sql_transaction
  if (e && typeof e === "object" && (e as { code?: string }).code === "25006") {
    return new Error(NUR_LESEN);
  }
  return e;
}

async function beginne(c: PoolClient, mandant: string) {
  const gesamt = await gesamtsichtBestimmen();
  await c.query(gesamt ? "BEGIN READ ONLY" : "BEGIN");
  await setzeMandant(c, mandant);
  if (gesamt) {
    await c.query(`SELECT set_config('app.mandanten', $1, true)`, [gesamt.join(",")]);
  }
}

class KeinMandant extends Error {
  constructor() {
    super(
      "Kein Mandant gesetzt. Entweder fehlt die Anmeldung, oder der Aufruf " +
        "gehoert in mitMandant(...). Ohne Mandanten wuerde die Abfrage nichts " +
        "liefern — das soll auffallen statt stillzubleiben.",
    );
    this.name = "KeinMandant";
  }
}

export async function query<T extends QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const mandant = await mandantBestimmen();
  if (!mandant) throw new KeinMandant();

  const client = await pool.connect();
  try {
    await beginne(client, mandant);
    const res = await client.query<T>(sql, params);
    await client.query("COMMIT");
    return res.rows;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw uebersetze(e);
  } finally {
    client.release();
  }
}

export async function one<T extends QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

/** Führt mehrere Statements in einer Transaktion aus. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>) {
  const mandant = await mandantBestimmen();
  if (!mandant) throw new KeinMandant();

  const client = await pool.connect();
  try {
    await beginne(client, mandant);
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw uebersetze(e);
  } finally {
    client.release();
  }
}

/**
 * Der Mandant der laufenden Abfrage, als Wert zum Mitschreiben in Spalten.
 * Die Policy verlangt mandant_id bei jedem INSERT -- die Datenbank setzt
 * ihn nicht von selbst ein.
 */
export async function mandantWert(): Promise<string> {
  const m = await mandantBestimmen();
  if (!m) throw new KeinMandant();
  return m;
}
