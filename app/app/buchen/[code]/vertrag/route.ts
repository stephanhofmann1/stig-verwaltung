import { mitMandant } from "@/lib/mandant";
import { buchung, findeBuchung, vertragspdf } from "@/lib/zimmerbuchung";

export const dynamic = "force-dynamic";

/** Der Mietvertrag zum persönlichen Link, vor und nach der Unterschrift. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const z = await findeBuchung((await params).code);
  const dok = z && (await mitMandant(z.mandant, async () => {
    const b = await buchung(z.id);
    return b?.daten_am && !["abgelaufen", "storniert"].includes(b.status) ? vertragspdf(b) : null;
  }));
  if (!dok) return new Response("Nicht gefunden", { status: 404 });
  return new Response(new Uint8Array(dok.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${dok.dateiname}"`,
      "Cache-Control": "no-store, private",
      "X-Robots-Tag": "noindex",
    },
  });
}
