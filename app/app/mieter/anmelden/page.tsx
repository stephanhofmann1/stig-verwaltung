import { MieterAnmeldung } from "@/components/MieterAnmeldung";
import { MieterSprachwahl } from "@/components/MieterSprachwahl";
import { mieterSprache } from "@/lib/mietersprache";
import { TEXTE } from "@/lib/mietertexte";

export const metadata = { title: "Mieterbereich — Anmelden" };
export const dynamic = "force-dynamic";

export default async function MieterAnmelden({
  searchParams,
}: {
  searchParams: Promise<{ abgelaufen?: string; umgezogen?: string }>;
}) {
  const { abgelaufen, umgezogen } = await searchParams;
  const sprache = await mieterSprache();
  const t = TEXTE[sprache];
  return (
    <div className="anmeldung mieterseite" lang={sprache}>
      <h1>{t.anmelden}</h1>
      <p className="hinweis">{abgelaufen ? t.linkAlt : umgezogen ? t.umgezogen : t.anmeldenText}</p>
      <MieterAnmeldung sprache={sprache} />
      <p className="hinweis einladung-fuss">{t.ersteMal}</p>
      <MieterSprachwahl sprache={sprache} />
    </div>
  );
}
