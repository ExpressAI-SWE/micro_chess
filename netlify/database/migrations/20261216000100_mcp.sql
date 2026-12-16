CREATE TABLE mcp_sessions (
  id text PRIMARY KEY,
  game_id text,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE INDEX mcp_expiry ON mcp_sessions(expires_at);

CREATE TABLE mcp_games (
  owner_id text REFERENCES mcp_sessions ON DELETE CASCADE,
  game_id text NOT NULL,
  state jsonb NOT NULL,
  PRIMARY KEY(owner_id, game_id)
);

CREATE TABLE mcp_requests (
  client text PRIMARY KEY,
  minute timestamptz NOT NULL,
  hits integer NOT NULL
);
