import { expect, shot, test } from '../helpers/fixtures';

const S = '01-dashboard';

test.describe('Dashboard', () => {
  test('tiles, what needs attention and the clusters', async ({ page, openApp }) => {
    await openApp('/dashboard');
    const tile = page.getByTestId('tile-clusters');
    await expect(tile).toContainText('6');
    for (const part of ['Active: 2', 'Creating: 1', 'Updating: 1', 'Failed: 1', 'Deleting: 1']) await expect(tile).toContainText(part);
    await expect(page.getByTestId('tile-nodes-value')).toContainText('9 / 16');
    await expect(page.getByTestId('tile-versions')).toContainText('1.37.4');
    await expect(page.getByTestId('tile-versions')).not.toContainText('1.35.12');
    await expect(page.getByTestId('tile-service')).toContainText('Healthy');
    const attention = page.getByTestId('dash-attention');
    await expect(attention).toContainText('prod: The service did not recognize a VM as a node');
    await expect(attention).toContainText('prod: The load balancer has an error');
    await expect(attention).toContainText('staging: version 1.35 is deprecated');
    await expect(attention).toContainText('billing: A certificate expires soon');
    await expect(attention).toContainText('dev: the creation has taken 42 min so far');
    await expect(attention).toContainText('lab: the creation has failed: ControlPlaneInit');
    await expect(page.getByTestId('list-dash-clusters').getByRole('row')).toHaveCount(7);
    await expect(page.getByTestId('app-version')).toHaveText(/^UI 0\.1\.0-test · 1a2b3c4 · Dec 20, 2026, 10:00\sAM$/);
    const events = page.getByTestId('dash-events').getByRole('listitem');
    await expect(events.first()).toContainText('Dec 28, 2026');
    await expect(events.filter({ hasText: 'NodeIdentityRejected' })).toHaveAttribute('data-type', 'Warning');
    await expect(events.filter({ hasText: 'NodeIdentityRejected' }).getByRole('link')).toHaveText('prod');
    await shot(page, S, '01-dashboard');
    await attention.getByRole('link', { name: 'lab' }).click();
    await expect(page.getByTestId('cluster-failed')).toBeVisible();
  });

  test('empty', async ({ page, openApp }) => {
    await openApp('/dashboard', { scenario: 'empty' });
    await expect(page.getByTestId('dash-attention')).toContainText('All clusters are healthy.');
    await expect(page.getByTestId('dash-events')).toContainText('No events');
    await shot(page, S, '02-dashboard-empty');
  });

  test('an old ovirt-autoscaling', async ({ page, openApp }) => {
    await openApp('/dashboard', { scenario: 'old-autoscaling' });
    await expect(page.getByTestId('dash-attention')).toContainText('ovirt-autoscaling: ovirt-autoscaling 2.0.0 is too old: 2.1.1 or later is needed');
  });

  test('a service that does not work', async ({ page, openApp }) => {
    await openApp('/dashboard', { scenario: 'unavailable' });
    await expect(page.getByTestId('tile-service')).toContainText('Not healthy');
    await expect(page.getByTestId('dash-attention')).toContainText('Controller: it does not work: nothing changes in the clusters');
    await expect(page.getByTestId('dash-attention')).toContainText('ovirt-provider-ovn does not answer');
    await shot(page, S, '03-dashboard-unavailable');
  });

  test('fits a screen of 1280 pixels', async ({ page, openApp }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const route of ['/dashboard', '/clusters', '/versions', '/service']) {
      await openApp(route);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), route).toBeLessThanOrEqual(0);
    }
  });
});
