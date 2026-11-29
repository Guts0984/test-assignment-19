import type { Pool } from 'pg';
import { compareChats } from './domain/compare';
import { inBatches } from './infra/batches';
import type { VirtualDevice } from './infra/device';
import { deviceFacts } from './infra/facts';
import { userTruth } from './infra/truth';

const PATIENCE_MS = 300_000;

/** Brings every device online and waits until nothing is queued or moving. */
export const settle = async (
  devices: readonly VirtualDevice[],
  sleep: (ms: number) => Promise<void>,
  now: () => number,
): Promise<number> => {
  for (const device of devices) if (!device.online()) device.connect();
  const deadline = now() + PATIENCE_MS;
  while (now() < deadline && devices.some((d) => d.unsent() > 0)) {
    await inBatches(devices, 50, (d) => d.flush());
    await sleep(1000);
  }
  // Requests still in flight finish, then every device asks twice with a pause between.
  for (let round = 0; round < 2; round += 1) {
    await sleep(5000);
    await inBatches(devices, 50, (d) => d.sync());
  }
  return devices.reduce((sum, d) => sum + d.unsent(), 0);
};

/** Every device against the server's tables. */
export const compareAll = async (
  db: Pool,
  devices: readonly VirtualDevice[],
): Promise<readonly string[]> => {
  const users = [...new Set(devices.map((d) => d.userId))];
  const found = await inBatches(users, 8, async (userId) => {
    const truth = await userTruth(db, userId);
    return devices
      .filter((device) => device.userId === userId)
      .flatMap((device, index) =>
        compareChats(truth, deviceFacts(device.state())).map(
          (difference) => `user ${userId} device ${index}: ${difference}`,
        ),
      );
  });
  return found.flat();
};
