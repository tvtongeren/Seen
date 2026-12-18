-- Points waiting for Seen to collect them. Rows are deleted once Seen
-- acknowledges it has saved them, so this table stays small.
CREATE TABLE IF NOT EXISTS points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  t INTEGER NOT NULL,          -- fix time, ms since epoch
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  acc REAL,                    -- horizontal accuracy in metres, if reported
  UNIQUE (t, lat, lng)         -- Overland retries batches; ignore repeats
);
