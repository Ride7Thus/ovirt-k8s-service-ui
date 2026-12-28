import { expect, shot, test } from '../helpers/fixtures';
import { injectFault, newSession } from '../helpers/mock';

const S = '10-errors';

test.describe('errors of the service', () => {
  test('its message, with retry', async ({ page, openApp }) => {
    const token = await newSession();
    await injectFault(token, 'ovks:listClusters', 502, 'The database is not reachable: connection refused', 2);
    await openApp('/clusters', { token });
    const alert = page.getByTestId('error-alert');
    await expect(alert).toContainText('Error 502');
    await expect(alert).toContainText('connection refused');
    await shot(page, S, '01-list-error');
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('list-clusters')).toContainText('prod');
  });

  test('what was read stays when a refresh fails', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await expect(page.getByTestId('list-clusters')).toContainText('prod');
    await injectFault(token, 'ovks:listClusters', 502, 'The database is not reachable', 2);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('error-alert')).toContainText('The database is not reachable');
    await expect(page.getByTestId('list-clusters')).toContainText('prod');
    await shot(page, S, '02-refresh-error');
  });

  test('ovirt-k8s-service itself does not answer', async ({ page, openApp }) => {
    await page.route('**/api/ovks/**', (r) => r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ detail: 'ovirt-k8s-service is not reachable at http://127.0.0.1:8096: ECONNREFUSED' }) }));
    await openApp('/dashboard');
    await expect(page.getByTestId('error-alert')).toContainText('ovirt-k8s-service is not reachable');
  });
});
