-- Stock de boucles RFID et nouvelles espèces (équidés, chiens, chats).
--
-- Les numéros de boucle arrivent en stock (générés par l'autorité ou importés depuis la liste officielle) et ne sont
-- associés à un animal que par un agent de terrain. Une fois associée, une boucle ne se dissocie plus : la base l'interdit.

ALTER TABLE animals DROP CONSTRAINT animals_species_check;
ALTER TABLE animals ADD CONSTRAINT animals_species_check
  CHECK (species IN ('bovin', 'ovin', 'caprin', 'porcin', 'equide', 'chien', 'chat', 'volaille', 'lapin', 'poisson'));
ALTER TABLE campaigns DROP CONSTRAINT campaigns_species_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_species_check
  CHECK (species IN ('bovin', 'ovin', 'caprin', 'porcin', 'equide', 'chien', 'chat', 'volaille', 'lapin', 'poisson'));

CREATE TABLE rfid_tags (
  rfid        TEXT PRIMARY KEY CHECK (rfid ~ '^[0-9]{15}$' OR rfid ~ '^[0-9A-F]{10,24}$'),
  source      TEXT NOT NULL CHECK (source IN ('genere', 'importe')),
  batch       TEXT NOT NULL CHECK (char_length(batch) BETWEEN 1 AND 60),
  created_by  UUID NOT NULL REFERENCES users (id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  animal_id   UUID UNIQUE REFERENCES animals (id),          -- NULL tant que la boucle attend d'être posée
  attached_by UUID REFERENCES users (id),
  attached_at TIMESTAMPTZ,
  CHECK ((animal_id IS NULL) = (attached_at IS NULL) AND (animal_id IS NULL) = (attached_by IS NULL))
);
CREATE INDEX rfid_tags_batch_idx ON rfid_tags (batch, created_at DESC);
CREATE INDEX rfid_tags_free_idx ON rfid_tags (rfid) WHERE animal_id IS NULL;

-- Une boucle associée ne se dissocie pas, ne se réattribue pas et ne se supprime pas.
CREATE FUNCTION rfid_tags_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.animal_id IS NOT NULL THEN RAISE EXCEPTION 'Une boucle associée à un animal ne se supprime pas' USING ERRCODE = 'restrict_violation'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.animal_id IS NOT NULL AND (NEW.animal_id IS DISTINCT FROM OLD.animal_id OR NEW.rfid <> OLD.rfid) THEN
    RAISE EXCEPTION 'Une boucle ne se dissocie pas de son animal' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rfid_tags_guard BEFORE UPDATE OR DELETE ON rfid_tags FOR EACH ROW EXECUTE FUNCTION rfid_tags_guard();
