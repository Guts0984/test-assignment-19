import type { Page } from '@playwright/test';
import { createGroup, directChat, send } from '../../../apps/api/test/attacker/chats';
import {
  act,
  bubble,
  bubbles,
  composer,
  expect,
  openChat,
  row,
  say,
  test,
} from '../src/support/ui';
import { apiDevice, person } from '../src/support/world';

/** The question itself: the reply to it shows the same words in its quote. */
const question = (page: Page) => bubbles(page).filter({ hasText: 'are you there?' }).first();

test('E:two-devices: message, reply, reaction and read converge on all three', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const [setup, other] = [await apiDevice(alice), await apiDevice(bob)];
  const chatId = await directChat(setup, other);
  const quiet = await createGroup(other, [setup], { title: 'elsewhere' });
  const first = await open(alice);
  const second = await open(alice);
  const peer = await open(bob);
  await openChat(first, chatId);
  await openChat(second, quiet);

  await say(first, 'are you there?');
  await expect(question(first).getByTestId('status')).toHaveAttribute(
    'data-status',
    /sent|delivered/,
  );
  // The other device of the author learns it, and the peer counts it as unread.
  await expect(row(second, chatId)).toContainText('are you there?');
  await expect(row(peer, chatId).getByTestId('unread')).toHaveText('1');

  await openChat(peer, chatId);
  await expect(question(first).getByTestId('status')).toHaveAttribute('data-status', 'read');
  await act(peer, 'are you there?', 'Reply');
  await say(peer, 'yes, here');
  await expect(bubble(first, 'yes, here').getByRole('button').first()).toContainText(
    'are you there?',
  );
  await question(peer).getByRole('button', { name: 'Message actions' }).click();
  await peer.getByRole('button', { name: 'React 👍' }).click();
  await expect(question(first).getByTestId('reaction')).toHaveText('👍 1');
  await openChat(second, chatId);
  await expect(question(second).getByTestId('reaction')).toHaveText('👍 1');
  await expect(bubble(second, 'yes, here').getByRole('button').first()).toContainText(
    'are you there?',
  );
  await expect(question(second).getByTestId('status')).toHaveAttribute('data-status', 'read');

  // Counters: unread on both devices of one person, cleared everywhere by one reading.
  await openChat(first, quiet);
  await openChat(second, quiet);
  await openChat(peer, quiet);
  await send(other, chatId, 'one more');
  await send(other, chatId, 'and another');
  for (const page of [first, second]) {
    await expect(row(page, chatId).getByTestId('unread')).toHaveText('2');
    await expect(page.getByTestId('total-unread')).toHaveText('2');
  }
  await openChat(first, chatId);
  await expect(composer(first)).toBeVisible();
  for (const page of [first, second]) {
    await expect(row(page, chatId).getByTestId('unread')).toHaveCount(0);
    await expect(page.getByTestId('total-unread')).toHaveText('');
  }
  await expect(peer.getByTestId('total-unread')).toHaveText('');
});
