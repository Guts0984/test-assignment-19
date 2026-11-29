import { createGroup, directChat, send } from '../../../apps/api/test/attacker/chats';
import { act, bubble, expect, openChat, test } from '../src/support/ui';
import { apiDevice, db, person, pushesFor } from '../src/support/world';
import { env } from '../src/config/env';

test('E:moderator: reports, bans, failed jobs and load', async ({ open }) => {
  const [alice, bob, moderator] = [await person(), await person(), await person(true)];
  const other = await apiDevice(bob);
  const chatId = await directChat(await apiDevice(alice), other);
  const offence = `rude words ${Date.now()}`;
  await send(other, chatId, offence);
  const page = await open(alice);
  await openChat(page, chatId);
  await act(page, offence, 'Report');
  await page.getByLabel('What is wrong?').fill('insulting');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText('A moderator will look at it.')).toBeVisible();

  const [job] = await db.$queryRaw<{ id: bigint }[]>`
    INSERT INTO outbox (type, payload, status, attempts, run_at, created_at, last_error)
    VALUES ('fileDelete', '{"fileId": 999999999}', 'failed', 5, now(), now(), 'e2e failure')
    RETURNING id`;
  const offender = await open(bob);
  const desk = await open(moderator);
  await desk.goto('/moderator');
  await expect(desk.getByTestId('load')).toContainText('Delivery latency p95');
  const report = desk.getByTestId('report').filter({ hasText: offence });
  await expect(report).toContainText('insulting');
  const failed = desk.getByTestId('failed-job').filter({ hasText: new RegExp(`#${job?.id}\\b`) });
  await failed.getByRole('button', { name: 'Run again' }).click();
  await expect(failed).toHaveCount(0);
  await report.getByRole('button', { name: `Ban ${bob.username}` }).click();
  await expect(report.getByRole('button', { name: 'Banned' })).toBeDisabled();
  await expect(offender.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await report.getByRole('button', { name: 'Resolve' }).click();
  await expect(report).toHaveCount(0);
  await desk.getByLabel('Find a user').fill(bob.username);
  await desk
    .locator(`[data-testid="moderated-user"][data-username="${bob.username}"]`)
    .getByRole('button', { name: 'Unban' })
    .click();
  await page.goto('/moderator');
  await expect(page.getByText('Only service moderators can open this page.')).toBeVisible();
});

test('E:xss: hostile text stays text everywhere', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const [owner, member] = [await apiDevice(alice), await apiDevice(bob)];
  const title = '<img src=x onerror="window.pwned=1">';
  const chatId = await createGroup(owner, [member], { title });
  const attack = '<script>window.pwned=2</script> javascript:window.pwned=3 [x](javascript:1)';
  // A push token without a connected device, so the text also reaches the push page.
  await member.api.put('/api/devices/current/push-token', {
    token: ((await member.api.post('/push-stub/tokens')).body as { token: string }).token,
  });
  await send(owner, chatId, attack);
  const page = await open(alice);
  page.on('dialog', () => {
    throw new Error('a script ran');
  });
  await openChat(page, chatId);
  await expect(bubble(page, '<script>window.pwned=2</script>')).toBeVisible();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
  await expect(page.locator('[data-testid="feed"] script, img[src="x"]')).toHaveCount(0);
  await page.goto(`/search?q=pwned`);
  await expect(page.getByTestId('search-hit').first()).toBeVisible();
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);

  await expect.poll(async () => (await pushesFor(chatId)).length, { timeout: 40_000 }).toBe(1);
  await page.goto(`http://127.0.0.1:${env.PUSH_STUB_PORT}/`);
  await expect(page.getByText('<script>', { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});
