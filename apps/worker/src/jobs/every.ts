/** Runs `task` every `intervalMs`, never overlapping. Returns a function that stops it. */
export const every = (intervalMs: number, task: () => Promise<unknown>): (() => void) => {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    // A failure (Redis or Postgres away) is retried on the next turn.
    void task()
      .catch(() => undefined)
      .finally(() => (running = false));
  }, intervalMs);
  return () => {
    clearInterval(timer);
  };
};
