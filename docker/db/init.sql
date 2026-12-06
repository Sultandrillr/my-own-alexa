-- Runs once, the first time the db volume is created.
-- user_id columns are nullable: there are no accounts yet, but they can be added later.

CREATE TABLE lights (
    id          TEXT PRIMARY KEY,           -- Zigbee friendly name
    name        TEXT NOT NULL,
    room        TEXT,
    capabilities JSONB NOT NULL DEFAULT '{}',
    state       JSONB NOT NULL DEFAULT '{}', -- {on, brightness, color_temp, ...}
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE devices (
    id          TEXT PRIMARY KEY,           -- ESP32 id
    name        TEXT NOT NULL,
    room        TEXT,
    type        TEXT NOT NULL,              -- sensor | mic
    last_seen   TIMESTAMPTZ
);

CREATE TABLE events (
    id          BIGSERIAL PRIMARY KEY,
    device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,
    type        TEXT NOT NULL,              -- motion | motion_cleared
    at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE voice_commands (
    id          BIGSERIAL PRIMARY KEY,
    device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,
    transcript  TEXT NOT NULL,
    intent      TEXT,
    target      TEXT,
    confidence  REAL,
    executed    BOOLEAN NOT NULL DEFAULT false,
    user_id     UUID,
    at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE scenes (
    id          BIGSERIAL PRIMARY KEY,
    name        TEXT NOT NULL,
    states      JSONB NOT NULL DEFAULT '{}', -- {light_id: state}
    user_id     UUID
);

CREATE TABLE automations (
    id          BIGSERIAL PRIMARY KEY,
    name        TEXT NOT NULL,
    enabled     BOOLEAN NOT NULL DEFAULT true,
    rule        JSONB NOT NULL,             -- trigger + action
    user_id     UUID
);

CREATE INDEX events_at_idx ON events (at DESC);
CREATE INDEX voice_commands_at_idx ON voice_commands (at DESC);
