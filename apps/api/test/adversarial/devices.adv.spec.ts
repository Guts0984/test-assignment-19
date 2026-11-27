import { issuePushToken } from '@messenger/shared/push/token';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { expectError } from '../attacker/errors';
import { createStack, type Stack } from '../attacker/stack';
import { expectStatus, newDevice, signIn, type Device } from '../attacker/users';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(() => stack.stop());

const pushToken = (id: string) => issuePushToken(stack.env['PUSH_TOKEN_SECRET'] ?? '', id);
const register = (device: Pick<Device, 'api'>, token: string) =>
  device.api.put('/api/devices/current/push-token', { token });
const stored = async (sessionId: number) =>
  (await stack.db.session.findUniqueOrThrow({ where: { id: sessionId } })).pushToken;

describe('ending a device', () => {
  it('cuts access, refresh and pushes at once on both copies, also after Redis loss', async () => {
    const laptop = await newDevice(stack);
    const phone = await signIn(stack, laptop.user, { copy: 1 });
    expectStatus(await register(phone, pushToken('phone')), 204);
    expectStatus(await laptop.api.del(`/api/devices/${phone.sessionId}`), 204);
    const check = async () => {
      for (const copy of stack.copies) {
        expectError(await phone.api.on(copy.url).get('/api/users/me'), 401, 'UNAUTHENTICATED');
        expectError(await phone.api.on(copy.url).post('/api/auth/refresh'), 401);
      }
      expect(await stored(phone.sessionId)).toBeNull();
      expect((await laptop.api.get('/api/users/me')).status).toBe(200);
    };
    await check();
    await stack.flushRedis();
    await check();
    // Ending it again is harmless.
    expectStatus(await laptop.api.del(`/api/devices/${phone.sessionId}`), 204);
  });

  it('cannot end, or even see, another person`s device', async () => {
    const [mine, victim] = [await newDevice(stack), await newDevice(stack)];
    expectError(await mine.api.del(`/api/devices/${victim.sessionId}`), 404, 'NOT_FOUND');
    expect((await victim.api.get('/api/users/me')).status).toBe(200);
    const list = await mine.api.get('/api/devices');
    expect(list.text).not.toContain(`"id":${victim.sessionId}`);
  });
});

describe('push tokens', () => {
  it('accepts only tokens the push service issued', async () => {
    const device = await newDevice(stack);
    const forged = issuePushToken('attacker-secret-attacker-secret-00', 'x');
    for (const token of [forged, 'pt1.x.y', 'anything']) {
      expectError(await register(device, token), 400, 'PUSH_TOKEN_INVALID');
    }
    expect(await stored(device.sessionId)).toBeNull();
  });

  it('keeps a token on exactly one device under concurrent registration', async () => {
    const devices = await Promise.all(Array.from({ length: 12 }, () => newDevice(stack)));
    // Two tokens contended by devices that already hold the other one.
    const tokens = [pushToken('shared'), pushToken('other')];
    for (let round = 0; round < 30; round += 1) {
      const replies = await burst(devices.length, async (n) => {
        const device = devices[n] as Device;
        const api = device.api.on(stack.copies[n % 2]?.url ?? '');
        return register({ api }, tokens[(n + round) % 2] ?? '');
      });
      expect(replies.map((reply) => reply.status).filter((status) => status !== 204)).toEqual([]);
      for (const token of tokens) {
        expect(await stack.db.session.count({ where: { pushToken: token } })).toBeLessThanOrEqual(
          1,
        );
      }
    }
  });
});
