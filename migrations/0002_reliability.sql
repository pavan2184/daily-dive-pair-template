CREATE TABLE command_receipts (
  message_id INTEGER PRIMARY KEY,
  command TEXT NOT NULL,
  result TEXT NOT NULL,
  reply_text TEXT NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE public_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO public_revision (id, revision) VALUES (1, 0);

CREATE TRIGGER pair_public_insert AFTER INSERT ON pair BEGIN
  UPDATE public_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER pair_public_names AFTER UPDATE OF owner_name, partner_name, confirmed_on ON pair
WHEN OLD.owner_name IS NOT NEW.owner_name OR OLD.partner_name IS NOT NEW.partner_name OR OLD.confirmed_on IS NOT NEW.confirmed_on
BEGIN
  UPDATE public_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER score_public_insert AFTER INSERT ON scores BEGIN
  UPDATE public_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER score_public_update AFTER UPDATE OF score ON scores
WHEN OLD.score IS NOT NEW.score
BEGIN
  UPDATE public_revision SET revision = revision + 1 WHERE id = 1;
END;
