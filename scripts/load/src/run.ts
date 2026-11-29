import type { Random } from './domain/random';
import type { VirtualDevice } from './infra/device';
import { createTick, TICK_MS } from './traffic';

const DROP_EVERY_MS = 10_000;
const SYNC_EVERY_MS = 30_000;

export interface Run {
  readonly devices: readonly VirtualDevice[];
  readonly random: Random;
  readonly durationMs: number;
  readonly messagesPerSecond: number;
  readonly dropRate: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  /** Called once, `flushAtMs` into the run. */
  readonly flush: (() => Promise<void>) | null;
  readonly flushAtMs: number;
}

export interface Drops {
  readonly dropped: number;
  readonly flushed: boolean;
}

/** Writes, reads, drops and returns until the time is up. */
export const drive = async (run: Run): Promise<Drops> => {
  const tick = createTick(run);
  const started = run.now();
  const back = new Map<VirtualDevice, number>();
  let dropped = 0;
  let flushed = false;
  let nextDrop = DROP_EVERY_MS;
  let cursor = 0;
  for (let at = 0; at < run.durationMs; at = run.now() - started) {
    tick();
    if (run.flush && !flushed && at >= run.flushAtMs) {
      flushed = true;
      await run.flush();
    }
    if (at >= nextDrop) {
      nextDrop += DROP_EVERY_MS;
      for (const device of run.devices) {
        if (!device.online() || !run.random.chance(run.dropRate)) continue;
        device.disconnect();
        back.set(device, at + 5000 + run.random.below(15_000));
        dropped += 1;
      }
    }
    for (const [device, when] of back) {
      if (when > at) continue;
      back.delete(device);
      device.connect();
    }
    // Every device also asks now and then, as the web client does.
    const share = Math.ceil((run.devices.length * TICK_MS) / SYNC_EVERY_MS);
    for (let i = 0; i < share; i += 1) {
      cursor = (cursor + 1) % run.devices.length;
      const device = run.devices[cursor];
      if (device?.online()) void device.sync().then(device.flush);
    }
    await run.sleep(TICK_MS);
  }
  return { dropped, flushed };
};
