CREATE TABLE pairs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL UNIQUE,
  owner_name TEXT NOT NULL,
  partner_id INTEGER,
  partner_name TEXT NOT NULL DEFAULT 'Player 2',
  chat_id INTEGER,
  connection_id TEXT UNIQUE,
  connection_enabled INTEGER NOT NULL DEFAULT 0,
  activated_on TEXT,
  last_incoming_at TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE candidates (
  pair_id INTEGER PRIMARY KEY REFERENCES pairs(id) ON DELETE CASCADE,
  partner_id INTEGER NOT NULL,
  display_name TEXT NOT NULL,
  invite_token TEXT UNIQUE,
  owner_approved INTEGER NOT NULL DEFAULT 0,
  notified_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE scores (
  pair_id INTEGER NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  game_date TEXT NOT NULL,
  player_slot INTEGER NOT NULL CHECK (player_slot IN (1, 2)),
  dive_number INTEGER NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 700),
  source_message_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (pair_id, game_date, player_slot)
);

CREATE TABLE score_conflicts (
  pair_id INTEGER NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  game_date TEXT NOT NULL,
  player_slot INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  dive_number INTEGER NOT NULL,
  score INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (pair_id, game_date, player_slot, message_id)
);

CREATE TABLE score_corrections (
  pair_id INTEGER NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  command_message_id INTEGER NOT NULL,
  game_date TEXT NOT NULL,
  player_slot INTEGER NOT NULL,
  previous_score INTEGER NOT NULL,
  new_score INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (pair_id, command_message_id)
);

CREATE TABLE command_receipts (
  pair_id INTEGER NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  result TEXT NOT NULL,
  reply_text TEXT NOT NULL,
  PRIMARY KEY (pair_id, message_id)
);

CREATE TABLE reminder_attempts (
  pair_id INTEGER NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  game_date TEXT NOT NULL,
  status TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  PRIMARY KEY (pair_id, game_date)
);

CREATE INDEX scores_pair_date ON scores(pair_id, game_date);
CREATE INDEX pairs_active ON pairs(activated_on, connection_enabled);
CREATE TRIGGER pair_public_insert AFTER INSERT ON pairs BEGIN
  UPDATE pairs SET revision = revision + 1 WHERE id = NEW.id;
END;
CREATE TRIGGER pair_public_update AFTER UPDATE OF owner_name, partner_name, activated_on ON pairs
WHEN OLD.owner_name IS NOT NEW.owner_name OR OLD.partner_name IS NOT NEW.partner_name OR OLD.activated_on IS NOT NEW.activated_on
BEGIN
  UPDATE pairs SET revision = revision + 1 WHERE id = NEW.id;
END;
CREATE TRIGGER score_public_insert AFTER INSERT ON scores BEGIN
  UPDATE pairs SET revision = revision + 1 WHERE id = NEW.pair_id;
END;
CREATE TRIGGER score_public_update AFTER UPDATE OF score ON scores
WHEN OLD.score IS NOT NEW.score
BEGIN
  UPDATE pairs SET revision = revision + 1 WHERE id = NEW.pair_id;
END;
