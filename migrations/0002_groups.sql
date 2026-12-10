CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  chat_id INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE group_players (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  display_name TEXT NOT NULL,
  color_index INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE group_memberships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  joined_on TEXT NOT NULL,
  left_on TEXT,
  joined_at TEXT NOT NULL,
  FOREIGN KEY (group_id, user_id) REFERENCES group_players(group_id, user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX group_active_membership ON group_memberships(group_id, user_id) WHERE left_on IS NULL;
CREATE INDEX group_membership_dates ON group_memberships(group_id, joined_on, left_on);

CREATE TABLE group_scores (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  game_date TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  dive_number INTEGER NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 700),
  source_message_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (group_id, game_date, user_id),
  FOREIGN KEY (group_id, user_id) REFERENCES group_players(group_id, user_id) ON DELETE CASCADE
);
CREATE INDEX group_scores_date ON group_scores(group_id, game_date);

CREATE TABLE group_score_conflicts (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  game_date TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  dive_number INTEGER NOT NULL,
  score INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, game_date, user_id, message_id)
);

CREATE TABLE group_score_corrections (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  command_message_id INTEGER NOT NULL,
  game_date TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  previous_score INTEGER NOT NULL,
  new_score INTEGER NOT NULL,
  actor_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (group_id, command_message_id)
);

CREATE TABLE group_action_receipts (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  action_key TEXT NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (group_id, action_key)
);

CREATE TABLE group_reminders (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  singapore_date TEXT NOT NULL,
  status TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  message_id INTEGER,
  PRIMARY KEY (group_id, singapore_date)
);

CREATE TRIGGER group_player_revision_insert AFTER INSERT ON group_players BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = NEW.group_id;
END;
CREATE TRIGGER group_player_revision_update AFTER UPDATE OF display_name ON group_players BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = NEW.group_id;
END;
CREATE TRIGGER group_player_revision_delete AFTER DELETE ON group_players BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = OLD.group_id;
END;
CREATE TRIGGER group_membership_revision_insert AFTER INSERT ON group_memberships BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = NEW.group_id;
END;
CREATE TRIGGER group_membership_revision_update AFTER UPDATE OF left_on ON group_memberships BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = NEW.group_id;
END;
CREATE TRIGGER group_membership_revision_delete AFTER DELETE ON group_memberships BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = OLD.group_id;
END;
CREATE TRIGGER group_score_revision_insert AFTER INSERT ON group_scores BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = NEW.group_id;
END;
CREATE TRIGGER group_score_revision_update AFTER UPDATE OF score ON group_scores BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = NEW.group_id;
END;
CREATE TRIGGER group_score_revision_delete AFTER DELETE ON group_scores BEGIN
  UPDATE groups SET revision = revision + 1 WHERE id = OLD.group_id;
END;
