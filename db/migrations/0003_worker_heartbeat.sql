CREATE TABLE worker_heartbeat (
  id           BOOLEAN PRIMARY KEY DEFAULT TRUE,
  locked_by    TEXT NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT worker_heartbeat_singleton CHECK (id = TRUE)
);
