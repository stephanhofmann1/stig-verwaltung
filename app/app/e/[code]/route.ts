import { normalisiereCode } from "@/lib/mieterzugang";

/**
 * Kurze Schreibweise der Einladung, für Briefe und QR-Codes.
 *
 * Der Verweis ist relativ: Hinter dem Proxy kennt die Anwendung ihre
 * öffentliche Adresse nicht zuverlässig, der Browser schon.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const c = normalisiereCode((await params).code);
  return new Response(null, {
    status: 302,
    headers: { Location: `/mieter/einladung/${c ?? "ungueltig"}`, "Cache-Control": "no-store" },
  });
}
