import { createGroup, directChat, send } from '../../../apps/api/test/attacker/chats';
import { act, bubble, bubbles, composer, expect, openChat, say, test } from '../src/support/ui';
import { apiDevice, person } from '../src/support/world';

test('E:direct-chat: find a person, write, forward, block', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const other = await apiDevice(bob);
  const aside = await createGroup(await apiDevice(alice), [], { title: 'saved' });
  const page = await open(alice);
  await page.getByRole('link', { name: 'New chat' }).click();
  await page.getByLabel('Find people by username').fill(bob.username);
  await page
    .locator(`[data-testid="user-result"][data-username="${bob.username}"]`)
    .getByRole('button', { name: 'Message' })
    .click();
  await say(page, 'hello there');
  const peer = await open(bob);
  const chatId = Number(new URL(page.url()).pathname.split('/').at(-1));
  await openChat(peer, chatId);
  await expect(bubble(peer, 'hello there')).toBeVisible();

  await act(page, 'hello there', 'Forward');
  await page.getByRole('dialog').getByRole('button', { name: 'saved' }).click();
  await expect(page).toHaveURL(new RegExp(`/chats/${aside}$`));
  await expect(bubble(page, 'hello there')).toContainText(`Forwarded from ${alice.username}`);

  await peer.goto(`/chats/${chatId}/info`);
  await peer.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(peer.getByRole('button', { name: 'Unblock' })).toBeVisible();
  await openChat(page, chatId);
  await say(page, 'can you hear me');
  const refused = page.getByTestId('pending').filter({ hasText: 'can you hear me' });
  await expect(refused.getByTestId('status')).toHaveAttribute('data-status', 'failed');
  await expect(refused.getByRole('button', { name: 'Retry' })).toBeVisible();
  await peer.goto(`/chats/${chatId}`);
  await expect(peer.getByText('Unblock this user to send messages.')).toBeVisible();
  await expect(bubbles(peer).filter({ hasText: 'can you hear me' })).toHaveCount(0);
  expect(other).toBeDefined();
});

test('E:edit-delete: edits and both kinds of deletion', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const chatId = await directChat(await apiDevice(alice), await apiDevice(bob));
  const page = await open(alice);
  const peer = await open(bob);
  await openChat(page, chatId);
  await openChat(peer, chatId);
  await say(page, 'first draft');
  await say(page, 'only mine to lose');
  await expect(bubble(peer, 'only mine to lose')).toBeVisible();

  await act(page, 'first draft', 'Edit');
  await page.getByLabel('Message text').fill('final wording');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(bubble(peer, 'final wording')).toContainText('edited');

  await act(page, 'only mine to lose', 'Delete for me');
  await expect(bubbles(page).filter({ hasText: 'only mine to lose' })).toHaveCount(0);
  await expect(bubble(peer, 'only mine to lose')).toBeVisible();

  page.on('dialog', (dialog) => void dialog.accept());
  await act(page, 'final wording', 'Delete for everyone');
  for (const view of [page, peer]) {
    await expect(view.getByTestId('feed').getByText('Message deleted')).toBeVisible();
    await expect(view.getByTestId('feed').getByText('final wording')).toHaveCount(0);
  }
});

test('E:presence: online, typing, last seen and hiding it', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const chatId = await directChat(await apiDevice(alice), await apiDevice(bob));
  const page = await open(alice);
  await openChat(page, chatId);
  const status = page.getByTestId('chat-status');
  await expect(status).not.toHaveText('online');
  const peer = await open(bob);
  await openChat(peer, chatId);
  await expect(status).toHaveText('online');
  await composer(peer).pressSequentially('typing something', { delay: 150 });
  await expect(status).toHaveText(`${bob.username} is typing…`);
  await expect(status).toHaveText('online');
  await peer.context().close();
  await expect(status).toContainText('last seen', { timeout: 40_000 });
  const again = await open(bob);
  await again.goto('/settings');
  // The box shows what the server stored, so it changes after the answer.
  await again.getByLabel('Hide when I was last seen').click();
  await expect(again.getByLabel('Hide when I was last seen')).toBeChecked();
  await again.context().close();
  await expect(status).toHaveText('', { timeout: 40_000 });
});

test('E:attachments: images, files and a link preview', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const chatId = await directChat(await apiDevice(alice), await apiDevice(bob));
  const page = await open(alice);
  const peer = await open(bob);
  await openChat(page, chatId);
  await openChat(peer, chatId);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.getByTestId('file-input').setInputFiles([
    { name: 'dot.png', mimeType: 'image/png', buffer: png },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('meeting notes') },
  ]);
  await say(page, 'two files');
  await expect(bubble(peer, 'two files').getByRole('img', { name: 'dot.png' })).toBeVisible();
  const [download] = await Promise.all([
    peer
      .context()
      .waitForEvent('request', (r) => r.isNavigationRequest() && r.url().includes('/content')),
    peer.getByRole('button', { name: 'Open notes.txt' }).click(),
  ]);
  expect((await peer.request.get(download.url())).headers()['content-disposition']).toContain(
    'attachment',
  );

  await page.getByTestId('file-input').setInputFiles({
    name: 'huge.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
  });
  await composer(page).press('Enter');
  await expect(page.locator('form').getByRole('alert')).toContainText(/20|large/i);

  await send(await apiDevice(bob), chatId, 'read https://example.com/');
  await expect(bubble(page, 'read https://example.com/').getByTestId('link-preview')).toContainText(
    'Example Domain',
    { timeout: 40_000 },
  );
});
