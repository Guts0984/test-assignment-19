/** At most `max` calls per key in any `windowMs`, kept in this process only. */
export const createThrottle = (max: number, windowMs: number) => {
  const calls = new Map<string, number[]>();
  let sweptAt = 0;
  return (key: string, now: number): boolean => {
    if (now - sweptAt > 60_000) {
      sweptAt = now;
      for (const [name, times] of calls) {
        if (now - (times.at(-1) ?? 0) >= windowMs) calls.delete(name);
      }
    }
    const recent = (calls.get(key) ?? []).filter((time) => now - time < windowMs);
    const allowed = recent.length < max;
    if (allowed) recent.push(now);
    calls.set(key, recent);
    return allowed;
  };
};
