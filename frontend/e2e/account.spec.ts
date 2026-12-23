import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('signs up, stays signed in, signs out and logs in again', async ({ page }) => {
  const email = `fan-${randomUUID()}@example.com`;
  const password = randomUUID();
  const account = page.getByRole('button', { name: 'Your account' });

  await page.goto('/signup');
  await page.getByLabel('Name').fill('Asha Rao');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL('/');
  await account.click();
  await expect(page.getByText(email)).toBeVisible();

  await page.reload();
  await account.click();
  await expect(page.getByText('Asha Rao')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(account).toHaveCount(0);

  await page.getByRole('link', { name: 'Log in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('not the password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toContainText('don’t match');

  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(account).toBeVisible();
  // A signed-in user has no use for the login page.
  await page.goto('/login');
  await expect(page).toHaveURL('/');
});

test('says that an email address is already in use', async ({ page }) => {
  const user = { email: `fan-${randomUUID()}@example.com`, password: randomUUID(), name: 'Asha' };
  expect((await page.request.post('/api/auth/signup', { data: user })).status()).toBe(201);

  await page.goto('/signup');
  await page.getByLabel('Name').fill(user.name);
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('alert')).toContainText('already exists');
});
