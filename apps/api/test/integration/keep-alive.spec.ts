import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStack, type Stack } from '../attacker/stack';

let stack: Stack;
beforeAll(async () => {
  stack = await createStack({ copies: 1 });
});
afterAll(() => stack.stop());

describe('connections from the proxy', () => {
  it('stay usable after the idle time at which Node would close them by default', async () => {
    const url = new URL(stack.copies[0]?.url ?? '');
    const socket = connect(Number(url.port), url.hostname);
    let received = '';
    socket.on('data', (data) => (received += data.toString()));
    const answers = () => received.split('HTTP/1.1 200').length - 1;
    const ask = async (nth: number) => {
      socket.write(`GET /api/health HTTP/1.1\r\nHost: ${url.host}\r\n\r\n`);
      await expect.poll(answers).toBe(nth);
    };
    await ask(1);
    // The idle period itself is under test: nothing to poll for.
    await sleep(7_000);
    expect(socket.readableEnded).toBe(false);
    await ask(2);
    socket.destroy();
  });
});
