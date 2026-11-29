import { createGroup, send, uploadId } from '../../../apps/api/test/attacker/chats';
import { bubble, expect, openChat, row, test } from '../src/support/ui';
import { apiDevice, person } from '../src/support/world';

test('E:remove-member: nothing arrives any more and old file links stop opening', async ({
  open,
}) => {
  const [alice, bob] = [await person(), await person()];
  const [owner, member] = [await apiDevice(alice), await apiDevice(bob)];
  const chatId = await createGroup(owner, [member], { title: 'leaving' });
  const fileId = await uploadId(owner, Buffer.from('the plans'), 'plans.txt');
  await send(owner, chatId, { text: 'see the file', attachmentIds: [fileId] });
  const admin = await open(alice);
  const removed = await open(bob);
  await openChat(removed, chatId);

  const opened = removed.context().waitForEvent('request', (r) => r.url().includes('/content'));
  await removed.getByRole('button', { name: 'Open plans.txt' }).click();
  const link = (await opened).url();
  expect((await removed.request.get(link)).status()).toBe(200);

  await admin.goto(`/chats/${chatId}/info`);
  await admin
    .locator(`[data-testid="member"][data-username="${bob.username}"]`)
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(removed.getByText('This chat is not available.')).toBeVisible();
  await expect(row(removed, chatId)).toHaveCount(0);

  await send(owner, chatId, 'after the removal');
  await openChat(admin, chatId);
  await expect(bubble(admin, 'after the removal')).toBeVisible();
  await removed.reload();
  await expect(removed.getByText('This chat is not available.')).toBeVisible();
  await expect(removed.getByText('after the removal')).toHaveCount(0);
  // What a person may not read does not exist for them.
  expect((await removed.request.get(link)).status()).toBe(404);
});
