-- Campagnes de vaccination lancées par l'autorité : une maladie ciblée, une zone (ou tout le pays), une espèce (ou toutes), une période.
-- Le taux de couverture n'est pas stocké : il est recalculé à partir des vaccins réellement enregistrés sur les fiches.
CREATE TABLE campaigns (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title      TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  vaccine    TEXT NOT NULL CHECK (char_length(vaccine) BETWEEN 2 AND 120),   -- comparé au libellé des vaccins enregistrés (sans casse ni accents)
  species    TEXT CHECK (species IN ('bovin', 'ovin', 'caprin', 'porcin', 'volaille', 'lapin', 'poisson')),  -- NULL = toutes
  zone_id    UUID REFERENCES zones (id),                                      -- NULL = tout le pays
  starts_on  DATE NOT NULL,
  ends_on    DATE NOT NULL,
  note       TEXT CHECK (char_length(note) <= 500),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'close')),
  created_by UUID NOT NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at  TIMESTAMPTZ,
  CHECK (ends_on >= starts_on)
);
CREATE INDEX campaigns_status_idx ON campaigns (status, ends_on DESC);
