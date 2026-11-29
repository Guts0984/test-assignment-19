import { createGroup, send } from '../../../apps/api/test/attacker/chats';
import { act, bubble, expect, openChat, row, say, test } from '../src/support/ui';
import { apiDevice, db, person } from '../src/support/world';

test('E:group-invite: create a group, share a link, the limit holds', async ({ open }) => {
  const [alice, bob, carol] = [await person(), await person(), await person()];
  const page = await open(alice);
  await page.getByRole('link', { name: 'New chat' }).click();
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.locator('label', { hasText: 'Group name' })).toContainText('Enter a name');
  await page.getByLabel('Group name').fill('hiking club');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'hiking club' })).toBeVisible();
  const chatId = Number(new URL(page.url()).pathname.split('/').at(-1));

  await page.goto(`/chats/${chatId}/info`);
  await page.getByLabel('Number of uses').fill('0');
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(
    page.locator('label', { hasText: 'Number of uses' }).getByRole('alert'),
  ).toBeVisible();
  await page.getByLabel('Number of uses').fill('1');
  await page.getByRole('button', { name: 'Create link' }).click();
  const link = new URL(await page.getByTestId('invite-link').innerText()).pathname;

  const guest = await open(bob);
  await guest.goto(link);
  await guest.getByRole('button', { name: 'Join group' }).click();
  await say(guest, 'glad to be here');
  await openChat(page, chatId);
  await expect(bubble(page, 'glad to be here')).toBeVisible();
  const late = await open(carol);
  await late.goto(link);
  await expect(late.getByText('This invite link has no uses left')).toBeVisible();
  await expect(late.getByRole('button', { name: 'Join group' })).toHaveCount(0);

  await page.goto(`/chats/${chatId}/info`);
  await page.getByLabel('Add people by username').fill(carol.username);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(row(late, chatId)).toBeVisible();
});

test('E:group-admin: settings, admins, pins, moderation, history and slow mode', async ({
  open,
}) => {
  const [alice, bob, carol] = [await person(), await person(), await person()];
  const [owner, member] = [await apiDevice(alice), await apiDevice(bob)];
  const chatId = await createGroup(owner, [member], { title: 'committee' });
  await send(owner, chatId, 'before anyone else');
  await send(member, chatId, 'off topic');
  const page = await open(alice);
  const peer = await open(bob);
  await openChat(peer, chatId);

  await page.goto(`/chats/${chatId}/info`);
  await page.getByLabel('Name', { exact: true }).fill('the committee');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(peer.getByRole('heading', { name: 'the committee' })).toBeVisible();
  const entry = (name: string) => page.locator(`[data-testid="member"][data-username="${name}"]`);
  await entry(bob.username).getByRole('button', { name: 'Make admin' }).click();
  await expect(entry(bob.username).locator('em')).toHaveText('admin');
  await entry(bob.username).getByRole('button', { name: 'Remove admin' }).click();
  await expect(entry(bob.username).getByRole('button', { name: 'Make admin' })).toBeVisible();

  await openChat(page, chatId);
  await act(page, 'before anyone else', 'Pin');
  await expect(peer.getByTestId('pinned')).toContainText('before anyone else');
  page.on('dialog', (dialog) => void dialog.accept());
  await act(page, 'off topic', 'Delete for everyone');
  await expect(peer.getByTestId('feed').getByText('Message deleted')).toBeVisible();

  await page.goto(`/chats/${chatId}/info`);
  await page.getByLabel('New members see earlier messages').click();
  await expect(page.getByLabel('New members see earlier messages')).toBeChecked();
  await page.getByLabel('Slow mode').selectOption('60');
  await expect
    .poll(async () => (await db.chat.findUnique({ where: { id: chatId } }))?.slowModeSeconds)
    .toBe(60);
  await page.getByLabel('Add people by username').fill(carol.username);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const newcomer = await open(carol);
  await openChat(newcomer, chatId);
  await expect(bubble(newcomer, 'before anyone else')).toBeVisible();
  await say(newcomer, 'my one message');
  await expect(bubble(peer, 'my one message')).toBeVisible();
  await say(newcomer, 'too soon');
  await expect(
    newcomer.getByTestId('pending').filter({ hasText: 'too soon' }).getByTestId('status'),
  ).toHaveAttribute('data-status', 'failed');
  await expect(peer.getByTestId('feed').getByText('too soon')).toHaveCount(0);

  await page.goto(`/chats/${chatId}/info`);
  await entry(carol.username).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(row(newcomer, chatId)).toHaveCount(0);
});
