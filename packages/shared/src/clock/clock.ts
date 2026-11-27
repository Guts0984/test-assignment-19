/** Every time read goes through an injected clock, so tests can substitute time. */
export interface Clock {
  readonly now: () => Promise<Date>;
}

export interface TestClockSetting {
  /** A fixed instant, or null to run the wall clock shifted by `offsetMs`. */
  readonly frozenAt: Date | null;
  readonly offsetMs: number;
}

export const createClock = (wall: () => Date): Clock => ({
  now: () => Promise.resolve(wall()),
});

export const createTestClock = (
  readSetting: () => Promise<TestClockSetting>,
  wall: () => Date,
): Clock => ({
  now: async () => {
    const { frozenAt, offsetMs } = await readSetting();
    return new Date((frozenAt ?? wall()).getTime() + offsetMs);
  },
});
