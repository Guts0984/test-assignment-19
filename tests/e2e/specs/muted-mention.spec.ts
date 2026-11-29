import { createGroup, send } from '../../../apps/api/test/attacker/chats';
import { expect, openChat, row, test } from '../src/support/ui';
import { apiDevice, db, person, pushesFor } from '../src/support/world';

test('E:muted-mention: a muted chat pushes nothing, a mention pushes', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const owner = await apiDevice(alice);
  const member = await apiDevice(bob);
  const chatId = await createGroup(owner, [member], { title: 'quiet' });
  const page = await open(bob);
  await openChat(page, chatId);
  await page.getByRole('button', { name: 'Notifications' }).click();
  await page.getByRole('button', { name: 'Mute forever' }).click();
  await expect(row(page, chatId).getByTitle('muted')).toBeVisible();
  await page.goto('/settings');
  const device = await page.getByTestId('push-device').innerText();
  // The browser goes away: only an offline device is pushed to.
  await page.context().close();

  await send(owner, chatId, 'nothing for you');
  // Past the five-second window, so that a push for it would have left by now.
  await expect
    .poll(
      async () =>
        db.outboxJob.count({
          where: { type: 'messageFanout', status: 'pending' },
        }),
      { timeout: 40_000 },
    )
    .toBe(0);
  await new Promise((done) => setTimeout(done, 8_000));
  expect(await pushesFor(chatId)).toEqual([]);
  await send(owner, chatId, `wake up @${bob.username}`);
  await expect.poll(async () => (await pushesFor(chatId)).length, { timeout: 40_000 }).toBe(1);
  const [push] = await pushesFor(chatId);
  expect(push?.text).toContain('mentioned you');
  expect(push?.text).not.toContain('nothing for you');
  expect(push?.token).toContain(device);
});
