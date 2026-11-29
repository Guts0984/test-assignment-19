import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, configureTransport } from './fetcher';

afterEach(() => {
  vi.unstubAllGlobals();
});

const answering = (status: number, code: string) => {
  const sent: RequestInit[] = [];
  vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
    sent.push(init);
    const body = JSON.stringify({ error: { code, message: 'refused' } });
    return Promise.resolve(new Response(body, { status }));
  });
  const refresh = vi.fn(() => Promise.resolve(false));
  configureTransport({ baseUrl: '', accessToken: () => 'token', refresh });
  return { sent, refresh };
};

describe('api requests', () => {
  it('lets the refresh end the session of a banned account', async () => {
    const { refresh } = answering(403, 'ACCOUNT_BANNED');
    await expect(apiFetch('/api/chats')).rejects.toMatchObject({ status: 403 });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh on other refusals', async () => {
    const { refresh } = answering(403, 'FORBIDDEN');
    await expect(apiFetch('/api/chats')).rejects.toMatchObject({ status: 403 });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('gives every request a deadline', async () => {
    const { sent } = answering(404, 'NOT_FOUND');
    await expect(apiFetch('/api/chats')).rejects.toMatchObject({ status: 404 });
    expect(sent[0]?.signal).toBeInstanceOf(AbortSignal);
  });
});
