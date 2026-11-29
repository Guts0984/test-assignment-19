import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGroup, edit, history, people, remove, send } from '../attacker/chats';
import { createHeadless } from '../attacker/device';
import { freePort } from '../attacker/process';
import { settled } from '../attacker/pushes';
import { createStack, type Stack } from '../attacker/stack';
import type { Device } from '../attacker/users';
import { html, startWebServer, type WebServer } from '../attacker/web-server';

let stack: Stack;
let site: WebServer;
let inner: WebServer;
let flaky = 0;
let broken = 0;

beforeAll(async () => {
  const port = await freePort();
  const allowed = `127.0.0.1:${port}`;
  stack = await createStack({
    workers: 2,
    env: {
      LINK_PREVIEW_TEST_ALLOW_HOSTS: allowed,
      LINK_PREVIEW_TIMEOUT_MS: '800',
      LINK_PREVIEW_MAX_BYTES: '5000',
      JOB_MAX_ATTEMPTS: '3',
      JOB_BACKOFF_BASE_MS: '50',
    },
  });
  // An internal service the preview fetcher must never reach.
  inner = await startWebServer((_path, response) => {
    html(response, '<title>INTERNAL SECRET</title>');
  });
  site = await startWebServer((path, response) => {
    const redirect = (to: string) => {
      response.writeHead(302, { location: to });
      response.end();
    };
    if (path === '/ok')
      html(
        response,
        '<meta property="og:title" content="A &amp; B"><meta name="description" content="<script>x</script>">',
      );
    else if (path === '/slow') {
      setTimeout(() => {
        html(response, '<title>late</title>');
      }, 3000);
    } else if (path === '/huge')
      html(response, `<!--${'x'.repeat(100_000)}--><title>too far</title>`);
    else if (path === '/loop') redirect('/loop');
    else if (path === '/to-inner') redirect(inner.url('/secret'));
    else if (path === '/to-localhost')
      redirect(`http://localhost:${inner.host.split(':')[1]}/secret`);
    else if (path === '/to-metadata') redirect('http://169.254.169.254/latest/meta-data/');
    else if (path === '/to-file') redirect('file:///etc/passwd');
    else if (path === '/flaky') {
      flaky += 1;
      if (flaky < 3) {
        response.writeHead(500);
        response.end();
      } else html(response, '<title>third time</title>');
    } else if (path === '/broken') {
      broken += 1;
      response.writeHead(500);
      response.end();
    } else if (path === '/image') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end('<title>not html</title>');
    } else html(response, `<title>page ${path}</title>`);
  }, port);
});
afterAll(async () => {
  await stack.stop();
  site.close();
  inner.close();
});

const chat = async () => {
  const [a, b] = (await people(stack, 2)) as [Device, Device];
  return { a, b, chatId: await createGroup(a, [b]) };
};
const previewOf = async (url: string) => {
  const { a, b, chatId } = await chat();
  const message = await send(a, chatId, `see ${url} now`);
  await settled(stack);
  const [stored] = await history(b, chatId);
  expect(stored?.text).toBe(message.text);
  return stored?.linkPreview ?? null;
};

describe('link previews', () => {
  it('adds title and description as plain text, once, without cookies', async () => {
    const { a, b, chatId } = await chat();
    const device = createHeadless(b);
    await device.bootstrap();
    await send(a, chatId, site.url('/ok'));
    await settled(stack);
    await device.sync();
    const preview = { url: site.url('/ok'), title: 'A & B', description: '<script>x</script>' };
    expect(device.snapshot()[0]?.messages[0]?.linkPreview).toEqual(preview);
    await stack.db.outboxJob.updateMany({
      where: { type: 'linkPreview' },
      data: { status: 'pending', enqueuedAt: null },
    });
    await settled(stack);
    expect(Number((await stack.db.message.findFirstOrThrow({ where: { chatId } })).rev)).toBe(2);
    expect(site.hits.at(-1)?.headers.cookie).toBeUndefined();
    expect(site.hits.at(-1)?.headers.authorization).toBeUndefined();
  });

  it('retries a failing site and writes the preview once', async () => {
    expect(await previewOf(site.url('/flaky'))).toMatchObject({ title: 'third time' });
    expect(flaky).toBe(3);
  });

  it('retries a site that stays broken, then ends without a failed job', async () => {
    expect(await previewOf(site.url('/broken'))).toBeNull();
    expect(broken).toBe(3);
    const where = { type: 'linkPreview', status: 'failed' };
    expect(await stack.db.outboxJob.count({ where })).toBe(0);
  });

  it.each(['/slow', '/huge', '/loop', '/image'])(
    'leaves the message alone for %s',
    async (path) => {
      expect(await previewOf(site.url(path))).toBeNull();
    },
  );

  it('follows the current text only: edits and deletions win', async () => {
    const { a, b, chatId } = await chat();
    const message = await send(a, chatId, site.url('/first'));
    await edit(a, chatId, message.seq, site.url('/second'));
    const doomed = await send(a, chatId, site.url('/doomed'));
    await remove(a, chatId, doomed.seq);
    await settled(stack);
    const stored = await history(b, chatId);
    expect(stored[0]?.linkPreview?.title).toBe('page /second');
    expect(stored[1]?.linkPreview).toBeNull();
    await edit(a, chatId, message.seq, 'no link any more', 2);
    expect((await history(b, chatId))[0]?.linkPreview).toBeNull();
  });
});

describe('SSRF', () => {
  const targets = () => {
    const port = inner.host.split(':')[1] ?? '';
    return [
      inner.url('/secret'),
      `http://localhost:${port}/secret`,
      `http://[::1]:${port}/secret`,
      `http://[::ffff:127.0.0.1]:${port}/secret`,
      `http://2130706433:${port}/secret`,
      `http://0.0.0.0:${port}/secret`,
      'http://localhost/secret',
      'http://127.0.0.1/',
      'http://10.0.0.1/',
      'http://172.16.0.1/',
      'http://192.168.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      site.url('/to-inner'),
      site.url('/to-localhost'),
      site.url('/to-metadata'),
      site.url('/to-file'),
    ];
  };

  it('never reaches an internal address, directly or through a redirect', async () => {
    const { a, b, chatId } = await chat();
    // The messages are spread over time, past the sending limit.
    for (const target of targets()) {
      await stack.clock.advance(11_000);
      await send(a, chatId, target);
    }
    await settled(stack);
    expect(inner.hits).toEqual([]);
    const messages = await history(b, chatId);
    expect(messages).toHaveLength(targets().length);
    expect(messages.filter((m) => m.linkPreview !== null)).toEqual([]);
    expect(JSON.stringify(messages)).not.toContain('INTERNAL SECRET');
  });
});
