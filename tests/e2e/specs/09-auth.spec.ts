import { expect, shot, test, UI_PATH } from '../helpers/fixtures';
import { expire } from '../helpers/mock';

const S = '09-auth';

test.describe('standalone login (POST /v1/tokens)', () => {
  test('login form, failure and success', { tag: '@browsers' }, async ({ page }) => {
    await page.goto(`${UI_PATH}?noanim=1`);
    await expect(page.getByTestId('login-card')).toBeVisible();
    await shot(page, S, '01-login-form');

    await page.getByLabel('User name').fill('admin@internal');
    await page.getByLabel('Password').fill('wrong');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toContainText('does not accept the user name and the password');
    await shot(page, S, '02-login-failed');

    await page.getByLabel('Password').fill('secret');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('page-title')).toHaveText('Dashboard');

    await page.getByTestId('logout').click();
    await expect(page.getByTestId('login-card')).toBeVisible();
  });

  test('a session that has ended leads to the form', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await expect(page.getByTestId('list-clusters')).toContainText('prod');
    await expire(token);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('login-card')).toBeVisible();
  });

  test('a user without the role: told once, not asked for in circles', async ({ page }) => {
    await page.goto(`${UI_PATH}?noanim=1&autorefresh=0#/clusters`);
    await page.getByLabel('User name').fill('norole@internal');
    await page.getByLabel('Password').fill('secret');
    let calls = 0;
    page.on('request', (r) => (calls += r.url().includes('/v1/clusters') ? 1 : 0));
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('error-alert')).toContainText('The user does not have the role for this service');
    await expect(page.getByTestId('error-alert')).toContainText('An administrator of the engine can give your user the role.');
    await shot(page, S, '03-no-role');
    expect(calls).toBeLessThanOrEqual(2);
  });
});

test.describe('embedded without WebAdmin', () => {
  test('shows an error when no SSO token arrives', async ({ page }) => {
    await page.clock.install();
    await page.goto(`${UI_PATH}?noanim=1&embedded=1`);
    await expect(page.getByTestId('auth-waiting')).toBeVisible();
    await page.clock.runFor(9000);
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await shot(page, S, '04-embedded-no-token');
  });
});
