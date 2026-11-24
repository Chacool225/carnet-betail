-- Agents de terrain créés par l'autorité, codes uniques (agents et éleveurs) et boucles attribuées à un agent.
--
-- Le code est donné par la base elle-même à l'insertion (déclencheur) : agents « AG-XXXXXX », éleveurs « EL-XXXXXX ».
-- Il ne change plus jamais. Les caractères ambigus (0/O, 1/I/L) sont exclus pour qu'un code se dicte ou se recopie sans erreur.

ALTER TABLE users ADD COLUMN code TEXT UNIQUE CHECK (code ~ '^(AG|EL)-[A-Z0-9]{6}$');
ALTER TABLE users ADD COLUMN active BOOLEAN NOT NULL DEFAULT true;

CREATE FUNCTION gen_user_code(prefix TEXT) RETURNS TEXT AS $$
DECLARE
  alphabet CONSTANT TEXT := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  candidate TEXT;
  i INT;
BEGIN
  LOOP
    candidate := prefix || '-';
    FOR i IN 1..6 LOOP
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE code = candidate);
  END LOOP;
  RETURN candidate;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION users_code_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.code IS NULL THEN
      IF NEW.role = 'agent' THEN NEW.code := gen_user_code('AG');
      ELSIF NEW.role = 'eleveur' THEN NEW.code := gen_user_code('EL');
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.code IS NOT NULL AND NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'Le code d''un compte ne change pas' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER users_code_guard BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION users_code_guard();

-- Comptes déjà existants : on leur donne leur code.
UPDATE users SET code = gen_user_code('AG') WHERE role = 'agent' AND code IS NULL;
UPDATE users SET code = gen_user_code('EL') WHERE role = 'eleveur' AND code IS NULL;

-- Informations propres à l'agent, définies par l'autorité.
CREATE TABLE agents (
  user_id      UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  organisation TEXT CHECK (char_length(organisation) <= 120),
  title        TEXT CHECK (char_length(title) <= 80),
  notes        TEXT CHECK (char_length(notes) <= 500),
  created_by   UUID REFERENCES users (id)
);
INSERT INTO agents (user_id) SELECT id FROM users WHERE role = 'agent' ON CONFLICT DO NOTHING;

-- Boucles attribuées à un agent : il les voit dans l'application et les pose.
ALTER TABLE rfid_tags ADD COLUMN assigned_to UUID REFERENCES users (id);
ALTER TABLE rfid_tags ADD COLUMN assigned_at TIMESTAMPTZ;
ALTER TABLE rfid_tags ADD CONSTRAINT rfid_tags_assigned_pair CHECK ((assigned_to IS NULL) = (assigned_at IS NULL));
CREATE INDEX rfid_tags_assigned_idx ON rfid_tags (assigned_to) WHERE animal_id IS NULL AND assigned_to IS NOT NULL;
