CREATE TYPE job_type   AS ENUM ('vision_catalog','stock_verify','discovery_run');
CREATE TYPE job_status AS ENUM ('queued','running','done','failed','canceled');

CREATE TABLE jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type          job_type   NOT NULL,
  status        job_status NOT NULL DEFAULT 'queued',
  priority      SMALLINT   NOT NULL DEFAULT 0,        -- vision/discovery > stock
  payload       JSONB      NOT NULL DEFAULT '{}'::jsonb,  -- {item_id} | {recommendation_id?} | {anchors,count} | {batch:true,batch_id?}
  dedupe_key    TEXT,                                  -- natural-key dedupe
  run_after     TIMESTAMPTZ NOT NULL DEFAULT now(),    -- backoff / scheduled-soon / batch poll delay
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5,
  locked_by     TEXT,
  last_error    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at    TIMESTAMPTZ,
  finished_at   TIMESTAMPTZ
);
CREATE INDEX idx_jobs_due ON jobs (run_after) WHERE status = 'queued';
CREATE UNIQUE INDEX idx_jobs_dedupe ON jobs (type, dedupe_key)
  WHERE status IN ('queued','running') AND dedupe_key IS NOT NULL;
