import { createGroup, directChat, send } from '../../../apps/api/test/attacker/chats';
import { bubble, bubbles, expect, openChat, row, test } from '../src/support/ui';
import { apiDevice, db, person } from '../src/support/world';

const setting = async (messages: number) => {
  const [alice, bob] = [await person(), await person()];
  const owner = await apiDevice(alice);
  const chatId = await createGroup(owner, [await apiDevice(bob)], { title: 'archive' });
  // Written by both in turn, to stay within the message limit.
  const other = await apiDevice(bob);
  for (let n = 1; n <= messages; n += 1) {
    await send(n % 2 ? owner : other, chatId, `entry number ${n}`);
  }
  return { alice, bob, chatId };
};

test('E:search: finds own messages and jumps to them', async ({ open }) => {
  const [alice, bob] = [await person(), await person()];
  const owner = await apiDevice(alice);
  const chatId = await directChat(owner, await apiDevice(bob));
  const word = `lighthouse${Date.now()}`;
  await send(owner, chatId, `the ${word} stands alone`);
  for (let n = 0; n < 15; n += 1) await send(owner, chatId, `filler ${n}`);
  const page = await open(alice);
  await page.getByRole('link', { name: 'Search' }).click();
  await page.getByRole('searchbox', { name: 'Search' }).fill(word);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByTestId('search-hit')).toHaveCount(1);
  await page.getByTestId('search-hit').getByRole('link').click();
  await expect(bubble(page, word)).toBeInViewport();
  await page.goBack();
  await expect(page.getByTestId('search-hit')).toHaveCount(1);
});

test('E:url-state: reload and Back restore the chat, the message and the query', async ({
  open,
}) => {
  const { alice, chatId } = await setting(30);
  const page = await open(alice);
  await row(page, chatId).getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/chats/${chatId}$`));
  await page.reload();
  await expect(bubble(page, 'entry number 30')).toBeVisible();
  await page.goto(`/chats/${chatId}?msg=3`);
  await expect(page.locator('[data-seq="3"]')).toBeInViewport();
  await page.reload();
  await expect(page.locator('[data-seq="3"]')).toBeInViewport();
  // Every target, not just one near the top of its page.
  for (const seq of [12, 1, 20]) {
    await page.goto(`/chats/${chatId}?msg=${seq}`);
    await expect(page.locator(`[data-seq="${seq}"]`)).toBeInViewport();
  }
  await page.goto(`/chats/${chatId}?msg=3`);
  await page.goto(`/search?q=entry&chat=${chatId}`);
  await expect(page.getByTestId('search-hit').first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue('entry');
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/chats/${chatId}\\?msg=3$`));
  await expect(page.locator('[data-seq="3"]')).toBeInViewport();
});

test('E:feed-virtualized: only visible rows are in the DOM, and scrolling holds its place', async ({
  open,
}) => {
  const viewer = await person();
  const device = await apiDevice(viewer);
  const big = await db.chat.findUniqueOrThrow({ where: { id: 1 } });
  // The seeded group of a million messages (ten thousand on the small seed).
  const owner = await db.membership.findFirstOrThrow({ where: { chatId: 1, role: 'owner' } });
  await db.membership.create({
    data: {
      chatId: 1,
      userId: device.user.id,
      role: 'member',
      joinedSeq: big.lastSeq,
      historyFromSeq: 0,
      readUpTo: big.lastSeq,
      joinedAt: new Date(),
    },
  });
  await db.chat.update({ where: { id: 1 }, data: { memberCount: { increment: 1 } } });
  expect(owner).toBeDefined();
  const page = await open(viewer);
  await openChat(page, 1);
  await expect(bubbles(page).first()).toBeVisible();
  const feed = page.getByTestId('feed');
  const nodes = () => page.locator('[data-testid="feed"] *').count();
  const lowest = async () =>
    Math.min(
      ...(await bubbles(page).evaluateAll((all) =>
        all.map((node) => Number(node.getAttribute('data-seq'))),
      )),
    );
  const start = await lowest();
  for (let step = 0; step < 25; step += 1) {
    await feed.evaluate((node) => {
      node.scrollBy(0, -1500);
    });
    await page.waitForFunction(() => !document.body.innerText.includes('Loading earlier'));
    expect(await bubbles(page).count()).toBeLessThan(80);
  }
  expect(await lowest()).toBeLessThan(start - 150);
  expect(await nodes()).toBeLessThan(2500);
  // The anchor: after older pages arrive, what was on screen is still there.
  const middle = bubbles(page).nth(Math.floor((await bubbles(page).count()) / 2));
  const seq = await middle.getAttribute('data-seq');
  await page.waitForLoadState('networkidle');
  await expect(page.locator(`[data-seq="${seq}"]`)).toBeAttached();
  await page.getByRole('button', { name: '↓ Latest' }).click();
  await expect(page.locator(`[data-seq="${Number(big.lastSeq)}"]`)).toBeVisible();
  // Leave the seeded group as it was.
  await db.membership.delete({
    where: { chatId_userId: { chatId: 1, userId: device.user.id } },
  });
  await db.chat.update({ where: { id: 1 }, data: { memberCount: { decrement: 1 } } });
});

test('E:mobile-375: every screen works at 375 px without sideways scrolling', async ({ open }) => {
  const { alice, chatId } = await setting(8);
  const page = await open(alice, { width: 375 });
  const fits = async (path: string) => {
    await page.goto(path);
    await expect(
      page.locator('h1:visible, nav[aria-label="Chats"] strong:visible').first(),
    ).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, path).toBeLessThanOrEqual(375);
  };
  for (const path of [
    '/',
    '/new',
    '/search?q=entry',
    '/settings',
    `/chats/${chatId}`,
    `/chats/${chatId}/info`,
    '/moderator',
  ]) {
    await fits(path);
  }
  await openChat(page, chatId);
  await expect(page.getByRole('navigation', { name: 'Chats' })).toBeHidden();
  await page.getByRole('link', { name: 'Back to chats' }).click();
  await expect(row(page, chatId)).toBeVisible();
  await page.context().clearCookies();
  for (const path of ['/login', '/register', '/reset-password']) {
    await fits(path);
  }
});

test('E:old-messages: a jump lands on its target, and a deletion reaches an old page', async ({
  open,
}) => {
  const [alice, bob] = [await person(), await person()];
  const owner = await apiDevice(alice);
  const chatId = await createGroup(owner, [await apiDevice(bob)], { title: 'long' });
  // Written as the API writes them: 400 sends would take minutes under the limit.
  await db.$transaction([
    db.$executeRaw`INSERT INTO messages (chat_id, seq, sender_id, client_msg_id, text, created_at)
      SELECT ${chatId}, n, ${owner.user.id}, gen_random_uuid(), 'line number ' || n, now()
      FROM generate_series(1, 400) n`,
    db.$executeRaw`INSERT INTO change_events (chat_id, kind, ref, created_at)
      SELECT ${chatId}, 'message', n, now() FROM generate_series(1, 400) n`,
    db.$executeRaw`UPDATE chats SET last_seq = 400, last_message_at = now() WHERE id = ${chatId}`,
  ]);
  const page = await open(bob);
  await openChat(page, chatId);
  await expect(bubble(page, 'line number 400')).toBeVisible();
  for (const seq of [40, 57, 200, 391]) {
    await page.goto(`/chats/${chatId}?msg=${seq}`);
    await expect(page.locator(`[data-seq="${seq}"]`)).toBeInViewport();
  }
  // Without a reload: the device holds other messages while the page loads, and the
  // second jump to a message must work like the first, also after scrolling away.
  expect((await owner.api.put(`/api/chats/${chatId}/pins/60`)).status).toBeLessThan(300);
  await openChat(page, chatId);
  const pin = page.getByTestId('pinned').getByRole('button');
  const pinned = page.locator('[data-seq="60"]');
  await pin.click();
  await expect(pinned).toBeInViewport();
  await page.getByRole('button', { name: '↓ Latest' }).click();
  await expect(page.locator('[data-seq="400"]')).toBeInViewport();
  await pin.click();
  await expect(pinned).toBeInViewport();
  await page.getByTestId('feed').evaluate((node) => {
    node.scrollBy(0, 3000);
  });
  await expect(pinned).not.toBeInViewport();
  await pin.click();
  await expect(pinned).toBeInViewport();
  await page.goto(`/chats/${chatId}?msg=40`);
  const old = page.locator('[data-seq="40"]');
  await expect(old).toContainText('line number 40');
  await owner.api.del(`/api/chats/${chatId}/messages/40?scope=everyone`);
  await expect(old).toContainText('Message deleted');
  await expect(page.getByText('line number 40', { exact: true })).toHaveCount(0);
});
