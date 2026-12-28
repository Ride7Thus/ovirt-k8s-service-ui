import { expect, shot, test } from '../helpers/fixtures';
import { expire, newSession } from '../helpers/mock';

const S = '00-plugin-menu';

test.describe('WebAdmin integration: Compute -> Kubernetes', () => {
  test('adds Kubernetes as the last item of Compute and opens the UI with the SSO token', { tag: '@browsers' }, async ({ page, openWebAdmin }) => {
    await openWebAdmin();
    expect(await page.evaluate(() => (window as any).__harness.errors)).toEqual([]);

    await page.getByTestId('menu-compute').click();
    const items = page.getByTestId('compute-flyout').locator('a');
    await expect(items.last()).toHaveText('Kubernetes');
    await expect(items.first()).toHaveText('Virtual Machines');
    await shot(page, S, '01-compute-menu-with-kubernetes');

    await page.getByTestId('menu-kubernetes').click();
    const frame = page.frameLocator('[data-testid="place-kubernetes"]');
    await expect(frame.getByTestId('page-title')).toHaveText('Dashboard');
    await expect(frame.getByTestId('logout')).toHaveCount(0);
    await expect(frame.getByTestId('tile-clusters')).toContainText('6');
    await expect(page).toHaveURL(/#kubernetes$/);
    await shot(page, S, '02-kubernetes-place-opened');

    const msgs = await page.evaluate(() => (window as any).__harness.messages);
    expect(msgs.some((m: any) => m.type === 'k8s-ui:ready' && m.allowed)).toBe(true);
  });

  test('opens directly by history token #kubernetes', async ({ page, openWebAdmin }) => {
    await openWebAdmin({ place: 'kubernetes' });
    const frame = page.frameLocator('[data-testid="place-kubernetes"]');
    await frame.getByTestId('k8s-nav').getByRole('link', { name: 'Clusters' }).click();
    await expect(frame.getByTestId('page-title')).toHaveText('Clusters');
    await expect(frame.getByTestId('list-clusters')).toContainText('prod');
    await shot(page, S, '03-clusters-embedded');
  });

  test('uses the WebAdmin locale', async ({ page, openWebAdmin }) => {
    await openWebAdmin({ place: 'kubernetes', locale: 'ru_RU' });
    const frame = page.frameLocator('[data-testid="place-kubernetes"]');
    await expect(frame.getByTestId('page-title')).toHaveText('Панель');
    await shot(page, S, '04-locale-ru');
  });

  test('takes the new token when the old one has ended', async ({ page, openWebAdmin, tokens }) => {
    const old = await openWebAdmin({ place: 'kubernetes' });
    const frame = page.frameLocator('[data-testid="place-kubernetes"]');
    await expect(frame.getByTestId('tile-clusters')).toContainText('6');
    const fresh = await newSession('empty');
    tokens.push(fresh);
    await page.evaluate((t) => (window as any).__harness.setToken(t), fresh);
    await expire(old);
    await frame.getByTestId('k8s-nav').getByRole('link', { name: 'Clusters' }).click();
    await frame.getByRole('button', { name: 'Refresh' }).click();
    await expect(frame.getByText('No clusters')).toBeVisible();
  });
});
