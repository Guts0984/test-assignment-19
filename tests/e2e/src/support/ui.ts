import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { env } from '../config/env';
import { PASSWORD, type Account } from '../../../../apps/api/test/attacker/users';

export { expect };

export interface Options {
  readonly width?: number;
}

type Open = (account: Account, options?: Options) => Promise<Page>;

export const signInOn = async (page: Page, email: string, password = PASSWORD) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Chats' })).toBeVisible();
};

/**
 * `open` signs a person in on a new device: its own browser context, with its own
 * storage. A script error on any of them fails the test.
 */
export const test = base.extend<{ open: Open }>({
  // For `page` and contexts made by hand too.
  baseURL: env.APP_PUBLIC_URL,
  open: async ({ browser }, use) => {
    const closers: (() => Promise<void>)[] = [];
    const errors: string[] = [];
    await use(async (account, options = {}) => {
      const context = await browser.newContext({
        viewport: { width: options.width ?? 1200, height: 800 },
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      closers.push(() => context.close());
      await signInOn(page, account.email);
      return page;
    });
    for (const close of closers) await close().catch(() => undefined);
    expect(errors).toEqual([]);
  },
});

export const composer = (page: Page): Locator =>
  page.getByRole('textbox', { name: 'Message', exact: true });

export const say = async (page: Page, text: string): Promise<void> => {
  await composer(page).fill(text);
  await composer(page).press('Enter');
};

export const bubbles = (page: Page): Locator => page.getByTestId('message');

export const bubble = (page: Page, text: string): Locator =>
  bubbles(page).filter({ hasText: text }).last();

export const openChat = async (page: Page, chatId: number): Promise<void> => {
  await page.goto(`/chats/${chatId}`);
  await expect(composer(page)).toBeVisible();
};

export const row = (page: Page, chatId: number): Locator =>
  page.locator(`[data-testid="chat-row"][data-chat-id="${chatId}"]`);

/** Opens the menu of the message with this text and chooses one entry. */
export const act = async (page: Page, text: string, action: string): Promise<void> => {
  await bubble(page, text).getByRole('button', { name: 'Message actions' }).click();
  await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click();
};
