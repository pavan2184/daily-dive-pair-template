CREATE TABLE pair (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner_id INTEGER NOT NULL,
  owner_name TEXT NOT NULL,
  partner_id INTEGER,
  partner_name TEXT NOT NULL DEFAULT 'Player 2',
  chat_id INTEGER,
  connection_id TEXT,
  connection_enabled INTEGER NOT NULL DEFAULT 0,
  confirmed_on TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE candidates (
  peer_id INTEGER NOT NULL,
  connection_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  notified_at TEXT,
  PRIMARY KEY (peer_id, connection_id)
);

CREATE TABLE scores (
  game_date TEXT NOT NULL,
  player_slot INTEGER NOT NULL CHECK (player_slot IN (1, 2)),
  dive_number INTEGER NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 700),
  source_message_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (game_date, player_slot)
);

CREATE TABLE score_conflicts (
  game_date TEXT NOT NULL,
  player_slot INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  dive_number INTEGER NOT NULL,
  score INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_date, player_slot, message_id)
);

CREATE TABLE score_corrections (
  command_message_id INTEGER PRIMARY KEY,
  game_date TEXT NOT NULL,
  player_slot INTEGER NOT NULL,
  previous_score INTEGER NOT NULL,
  new_score INTEGER NOT NULL,
  changed_at TEXT NOT NULL
);
