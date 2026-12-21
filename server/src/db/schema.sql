-- Krikbuzz schema. Safe to run repeatedly (everything is IF NOT EXISTS).
-- Overs are 0-based: the first over is over_no 0, and ball 12.3 is in over_no 12.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id         TEXT PRIMARY KEY,
  team_a     TEXT NOT NULL,
  team_b     TEXT NOT NULL,
  overs      INTEGER NOT NULL CHECK (overs > 0),
  cycle      INTEGER NOT NULL DEFAULT 1,  -- how many times the demo match has looped
  last_seq   INTEGER NOT NULL DEFAULT 0,  -- seq of the newest ball; next ball is last_seq + 1
  sim_state  JSONB,                       -- lets the simulator resume after a restart
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  match_id          TEXT NOT NULL REFERENCES matches(id),
  seq               INTEGER NOT NULL,     -- only ever goes up, never reused, continues across cycles
  cycle             INTEGER NOT NULL,
  innings           SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  batting_team      TEXT NOT NULL CHECK (batting_team IN ('a', 'b')),
  over_no           INTEGER NOT NULL,
  ball_in_over      INTEGER NOT NULL,     -- legal balls bowled in this over after this delivery
  legal             BOOLEAN NOT NULL,     -- false for wides and no-balls
  batter            TEXT NOT NULL,
  non_striker       TEXT NOT NULL,
  bowler            TEXT NOT NULL,
  bat_runs          INTEGER NOT NULL,
  extras            INTEGER NOT NULL,
  extra_type        TEXT CHECK (extra_type IN ('wide', 'noball', 'legbye')),
  runs              INTEGER NOT NULL,     -- bat_runs + extras
  wicket            BOOLEAN NOT NULL,
  wicket_kind       TEXT,
  player_out        TEXT,
  score_runs        INTEGER NOT NULL,     -- innings total AFTER this ball
  score_wickets     INTEGER NOT NULL,
  legal_balls       INTEGER NOT NULL,
  target            INTEGER,              -- set in the 2nd innings
  innings_end       BOOLEAN NOT NULL DEFAULT false,
  match_end         BOOLEAN NOT NULL DEFAULT false,
  commentary        TEXT,
  commentary_source TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_innings_idx ON balls (match_id, cycle, innings, seq);

CREATE TABLE IF NOT EXISTS predictions (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  cycle      INTEGER NOT NULL,
  innings    SMALLINT NOT NULL,
  over_no    INTEGER NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     INTEGER,                     -- null until the over is scored
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, user_id, cycle, innings, over_no)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  cycle      INTEGER NOT NULL,
  innings    SMALLINT NOT NULL,
  summary    TEXT NOT NULL,
  highlights JSONB NOT NULL,
  source     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, cycle, innings)
);
