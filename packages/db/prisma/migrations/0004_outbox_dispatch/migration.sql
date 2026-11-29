-- When the dispatcher last put the job on its queue; null means it must be queued.
ALTER TABLE outbox ADD COLUMN enqueued_at timestamptz;
DROP INDEX outbox_due;
CREATE INDEX outbox_due ON outbox (run_at, id) WHERE status = 'pending';
