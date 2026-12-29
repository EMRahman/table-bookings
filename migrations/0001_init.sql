-- The Worker runs these files itself, in order, the first time a new version is used
-- (src/worker/schema.ts). Never edit a file that has been deployed: add a new one.
-- Statements are separated by a semicolon at the end of a line.

CREATE TABLE bookings (
  id             TEXT PRIMARY KEY,
  ref            TEXT NOT NULL UNIQUE,
  token_hash     TEXT NOT NULL,
  service_date   TEXT NOT NULL,
  start_min      INTEGER NOT NULL,
  end_min        INTEGER NOT NULL CHECK (end_min > start_min),
  unit_id        TEXT NOT NULL,
  party_size     INTEGER NOT NULL,
  status         TEXT NOT NULL CHECK (status IN
                 ('held','confirmed','seated','completed','no_show','cancelled','expired','blocked')),
  expires_at     INTEGER,
  name           TEXT,
  phone          TEXT,
  email          TEXT,
  notes          TEXT,
  deposit_minor  INTEGER NOT NULL DEFAULT 0,
  deposit_status TEXT NOT NULL DEFAULT 'none' CHECK (deposit_status IN
                 ('none','due','paid','used','kept','refunded')),
  payment_id     TEXT,
  demo           INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
CREATE INDEX bookings_day ON bookings (service_date);
CREATE INDEX bookings_phone ON bookings (phone, service_date);
CREATE INDEX bookings_demo ON bookings (demo) WHERE demo = 1;

-- The lock. One row per physical table per 15 minutes, so the primary key makes any
-- overlap impossible. block is minutes / 15: 19:00 is 76. expires_at is NULL once confirmed.
CREATE TABLE table_claims (
  service_date TEXT NOT NULL,
  table_id     TEXT NOT NULL,
  block        INTEGER NOT NULL,
  booking_id   TEXT NOT NULL REFERENCES bookings(id),
  expires_at   INTEGER,
  PRIMARY KEY (service_date, table_id, block)
) WITHOUT ROWID;
CREATE INDEX claims_booking ON table_claims (booking_id);
CREATE INDEX claims_expiry ON table_claims (expires_at) WHERE expires_at IS NOT NULL;
