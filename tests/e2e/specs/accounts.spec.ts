import { randomBytes } from 'node:crypto';
import { expect, signInOn, test } from '../src/support/ui';
import { mailLink } from '../src/support/world';

test('E:auth-devices: register by mail, sign in twice, end the other device', async ({
  browser,
}) => {
  const name = `e2e_${randomBytes(5).toString('hex')}`;
  const email = `${name}@e2e.test`;
  const password = 'a long enough password';
  const [one, two] = [await browser.newContext(), await browser.newContext()];
  const [first, second] = [await one.newPage(), await two.newPage()];
  await first.goto('/register');
  await first.getByLabel('Email').fill(email);
  await first.getByLabel('Username').fill(name);
  await first.getByLabel('Password').fill(password);
  await first.getByRole('button', { name: 'Register' }).click();
  await expect(first.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  let link = '';
  await expect.poll(async () => (link = await mailLink(email).catch(() => ''))).not.toBe('');
  await first.goto(new URL(link).pathname + new URL(link).search);
  await expect(first.getByRole('heading', { name: 'Account ready' })).toBeVisible();

  await signInOn(first, email, password);
  await signInOn(second, email, password);
  await first.goto('/settings');
  await expect(first.getByTestId('device')).toHaveCount(2);
  await first.getByTestId('device').getByRole('button', { name: 'End' }).click();
  await expect(second.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(first.getByTestId('device')).toHaveCount(1);
  await second.reload();
  await expect(second.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await one.close();
  await two.close();
});

test('E:forms: every mistake is shown next to its field', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Not any alert: Next.js announces routes with one of its own.
  await expect(page.locator('form').getByRole('alert')).toHaveCount(2);
  await page.goto('/register');
  await page.getByLabel('Email').fill('not an address');
  await page.getByLabel('Username').fill('a');
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Register' }).click();
  const field = (label: string) => page.locator('label', { hasText: label });
  await expect(field('Username')).toContainText('3 to 32');
  await expect(field('Password')).toContainText('at least 10');
  await expect(field('Email')).toContainText(/email/i);
  await page.goto('/login');
  await page.getByLabel('Email').fill('nobody@e2e.test');
  await page.getByLabel('Password').fill('wrong password here');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText(/wrong|incorrect|invalid/i);
});
