-- Belege, die nicht über ein Konto der Gesellschaft bezahlt wurden.
--
-- Beispiel: Ein Gesellschafter zahlt eine Steuer oder Rechnung der
-- Gesellschaft von seinem eigenen Konto. Der Beleg gehört in die
-- Buchhaltung der Gesellschaft, hat aber keine Kontobewegung, an der er
-- hängen könnte. Ohne Kennzeichen sucht der Abgleich ewig nach einer
-- Zahlung, die es nicht gibt, und das Steuerpaket lässt den Beleg weg.
ALTER TABLE beleg ADD COLUMN IF NOT EXISTS bezahlt_ausserhalb text;

COMMENT ON COLUMN beleg.bezahlt_ausserhalb IS
  'Wer hat bezahlt, wenn nicht ein Konto der Gesellschaft (z. B. Gesellschafter privat). NULL = normaler Beleg.';
