import { createGroup, edit, history, remove, send } from '../../../apps/api/test/attacker/chats';
import { bubble, bubbles, expect, openChat, say, test } from '../src/support/ui';
import { apiDevice, db, person } from '../src/support/world';

test('E:offline-sync: edits, deletions and new messages arrive after reconnecting', async ({
  open,
}) => {
  const [alice, bob] = [await person(), await person()];
  const other = await apiDevice(bob);
  const chatId = await createGroup(other, [await apiDevice(alice)], { title: 'sync' });
  const kept = await send(other, chatId, 'will be edited');
  const gone = await send(other, chatId, 'will be deleted');
  const page = await open(alice);
  await openChat(page, chatId);
  await expect(bubble(page, 'will be deleted')).toBeVisible();

  await page.context().setOffline(true);
  await edit(other, chatId, kept.seq, 'edited while away');
  await remove(other, chatId, gone.seq);
  // Within the limit of 20 messages per 10 s, counting the two above.
  for (let n = 1; n <= 15; n += 1) await send(other, chatId, `missed ${n}`);
  await expect(bubble(page, 'will be deleted')).toBeVisible();
  await page.context().setOffline(false);

  await expect(bubble(page, 'missed 15')).toBeVisible();
  await expect(bubble(page, 'edited while away')).toHaveAttribute('data-state', 'edited');
  await expect(page.locator(`[data-seq="${gone.seq}"]`)).toContainText('Message deleted');
  await expect(page.getByText('will be deleted')).toHaveCount(0);
  const server = await history(other, chatId, '?limit=100');
  for (const message of server.slice(-8)) {
    await expect(page.locator(`[data-seq="${message.seq}"]`)).toContainText(
      message.text ?? 'Message deleted',
    );
  }
});

test('E:offline-send: written offline, kept over a reload, sent exactly once', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const other = await apiDevice(bob);
  const chatId = await createGroup(other, [await apiDevice(alice)], { title: 'outbox' });
  const page = await open(alice);
  const peer = await open(bob);
  await openChat(peer, chatId);
  await openChat(page, chatId);
  // The shell must be cached before the network goes: a reload happens offline.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();

  await page.context().setOffline(true);
  await say(page, 'written on a plane');
  const pending = page.getByTestId('pending').filter({ hasText: 'written on a plane' });
  await expect(pending.getByTestId('status')).toHaveAttribute('data-status', 'sending');
  await page.reload();
  await expect(pending.getByTestId('status')).toHaveAttribute('data-status', 'sending');
  await expect(bubbles(peer).filter({ hasText: 'written on a plane' })).toHaveCount(0);

  await page.context().setOffline(false);
  await expect(bubble(peer, 'written on a plane')).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(bubbles(page).filter({ hasText: 'written on a plane' })).toHaveCount(1);
  // A second copy would come with the next sync or flush: both are asked for.
  await page.reload();
  await expect(bubble(page, 'written on a plane')).toBeVisible();
  await say(page, 'landed');
  await expect(bubble(peer, 'landed')).toBeVisible();
  await expect(bubbles(peer).filter({ hasText: 'written on a plane' })).toHaveCount(1);
  expect(await db.message.count({ where: { chatId, text: 'written on a plane' } })).toBe(1);
});
