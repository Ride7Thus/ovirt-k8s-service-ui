import { readFileSync } from 'node:fs';
import { KUBECONFIG_SECRET } from '@k8s-ui/mock-backend';
import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';
import { injectFault, mockState, tick } from '../helpers/mock';

const S = '02-clusters';
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f ops@example';

test.describe('Clusters', () => {
  test('the list, the problems of a cluster, search', async ({ page, openApp }) => {
    await openApp('/clusters');
    const list = page.getByTestId('list-clusters');
    await expect(list.getByRole('row')).toHaveCount(7);
    for (const status of ['Active', 'Creating', 'Updating', 'Failed', 'Deleting']) await expect(list).toContainText(status);
    await expect(page.getByTestId('nodes-prod')).toContainText('5 / 6');
    await shot(page, S, '01-list');
    await shot(page, S, '02-problems-tooltip', { hover: page.getByTestId('issues-prod') });
    await page.getByPlaceholder('Search').fill('owner=platform');
    await expect(list.getByRole('row')).toHaveCount(2);
  });

  test('empty: what the first cluster needs', async ({ page, openApp }) => {
    await openApp('/clusters', { scenario: 'empty' });
    await expect(page.getByText('an OVN subnet behind a router with an external gateway')).toBeVisible();
    await expect(page.getByTestId('action-new')).toBeEnabled();
    await shot(page, S, '03-empty');
  });

  test('no version: New is off and leads to the catalog', async ({ page, openApp }) => {
    await openApp('/clusters', { scenario: 'no-versions' });
    await expect(page.getByTestId('action-new')).toBeDisabled();
    await shot(page, S, '04-no-versions');
    await page.getByTestId('creation-blocked').getByRole('link').click();
    await expect(page.getByTestId('page-title')).toHaveText('Kubernetes versions');
  });

  test('an old ovirt-autoscaling: New is off', async ({ page, openApp }) => {
    await openApp('/clusters', { scenario: 'old-autoscaling' });
    await expect(page.getByTestId('creation-blocked')).toContainText('autoscaling 2.0.0 is too old: the service needs 2.1.1 or later.');
    await expect(page.getByTestId('action-new')).toBeDisabled();
    await shot(page, S, '05-old-autoscaling');
  });

  test('edit sends only what was changed', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await selectRow(page, 'clusters', 'staging');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'cluster-edit');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.getByTestId('edit-tags-add').click();
    await d.locator('#edit-tags-key-0').fill('ovks:x');
    await expect(d.getByTestId('error-tags')).toContainText('reserved');
    await d.locator('#edit-tags-key-0').fill('env');
    await d.locator('#edit-tags-value-0').fill('staging');
    await d.locator('#edit-ssh').fill(KEY);
    await d.locator('#edit-protection').check();
    await shot(page, S, '06-edit');
    const sent = page.waitForRequest((r) => r.method() === 'PATCH');
    await d.getByTestId('dialog-ok').click();
    expect((await sent).postDataJSON()).toEqual({ tags: { env: 'staging' }, ssh_authorized_keys: [KEY], deletion_protection: true });
    await expect(page.getByText('Cluster staging updated')).toBeVisible();
    expect((await mockState(token)).clusters.find((c) => c.name === 'staging')).toMatchObject({ deletion_protection: true, tags: { env: 'staging' } });
  });

  test('remove needs the name of the cluster', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await selectRow(page, 'clusters', 'staging');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'cluster-remove');
    await expect(d.getByTestId('remove-items')).toContainText('virtual machines: 3');
    await expect(d.getByTestId('remove-items')).toContainText('203.0.113.12');
    await d.locator('#remove-name').fill('stagin');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#remove-name').fill('staging');
    await shot(page, S, '07-remove');
    await d.getByTestId('dialog-ok').click();
    await expect(d).toHaveCount(0);
    await expect(page.getByTestId('list-clusters').getByRole('row').filter({ hasText: 'staging' })).toContainText('Deleting');
    await tick(token);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('link-staging')).toHaveCount(0);
  });

  test('the persistent volumes are deleted only when asked for', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await selectRow(page, 'clusters', 'billing');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'cluster-remove');
    await d.locator('#remove-name').fill('billing');
    await expect(d.locator('#remove-volumes')).not.toBeChecked();
    const first = page.waitForRequest((r) => r.method() === 'DELETE');
    await d.getByTestId('dialog-ok').click();
    expect((await first).url()).not.toContain('delete_volumes');
    await expect(d).toContainText('The cluster has 2 persistent volumes');
    await shot(page, S, '11-remove-volumes');
    await d.locator('#remove-volumes').check();
    const second = page.waitForRequest((r) => r.method() === 'DELETE');
    await d.getByTestId('dialog-ok').click();
    expect((await second).url()).toContain('delete_volumes=true');
    await expect(d).toHaveCount(0);
    expect((await mockState(token)).clusters.find((c) => c.name === 'billing')).toMatchObject({ status: 'DELETING' });
  });

  test('upgrade: a newer image or the next version', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    const staging = page.getByTestId('list-clusters').getByRole('row').filter({ hasText: 'staging' });
    await expect(staging).toContainText('Upgrade available');
    for (const other of ['prod', 'billing', 'dev']) {
      await selectRow(page, 'clusters', other);
      await expect(page.getByTestId('action-upgrade')).toBeDisabled();
    }
    await selectRow(page, 'clusters', 'staging');
    await page.getByTestId('action-upgrade').click();
    const d = dialog(page, 'cluster-upgrade');
    await expect(d).toContainText('Kubernetes 1.35.11');
    await expect(d.locator('#upgrade-version option')).toHaveText(['Kubernetes 1.35.12', 'Kubernetes 1.36.8']);
    await d.locator('#upgrade-version').selectOption('1.36');
    await expect(d).toContainText('The Kubernetes API will not answer for some minutes');
    await shot(page, S, '12-upgrade');
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/upgrade'));
    await d.getByTestId('dialog-ok').click();
    expect((await sent).postDataJSON()).toEqual({ kubernetes_version: '1.36' });
    await expect(staging).toContainText('Updating');
    await tick(token, 4);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(staging).toContainText('Active');
    await expect(staging).toContainText('1.36.8');
  });

  test('a protected cluster leads to Edit', async ({ page, openApp }) => {
    await openApp('/clusters');
    await selectRow(page, 'clusters', 'prod');
    await page.getByTestId('action-remove').click();
    const d = dialog(page, 'cluster-remove');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '08-remove-protected');
    await d.getByTestId('remove-edit').click();
    await expect(dialog(page, 'cluster-edit').locator('#edit-protection')).toBeChecked();
  });

  test('a kubeconfig is saved as a file and stays nowhere else', { tag: '@browsers' }, async ({ page, openApp }) => {
    await openApp('/clusters');
    await selectRow(page, 'clusters', 'prod');
    await page.getByTestId('action-kubeconfig').click();
    const d = dialog(page, 'kubeconfig');
    await expect(d).toContainText('rights of an administrator');
    await expect(d.locator('#kubeconfig-ttl')).toHaveValue('24');
    await shot(page, S, '09-kubeconfig');
    await d.locator('#kubeconfig-ttl').selectOption('8');
    const [file] = await Promise.all([page.waitForEvent('download'), d.getByTestId('dialog-ok').click()]);
    expect(file.suggestedFilename()).toBe('prod.kubeconfig');
    expect(readFileSync(await file.path(), 'utf8')).toContain(KUBECONFIG_SECRET);
    await expect(d.getByTestId('kubeconfig-done')).toContainText(/Valid until Dec 28, 2026, 8:00\sPM\./);
    await expect(d.getByRole('textbox')).toHaveCount(0);
    await expect(d).toContainText('kubectl --kubeconfig prod.kubeconfig get nodes');
    await shot(page, S, '10-kubeconfig-saved');

    const left = await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + JSON.stringify(history.state));
    expect(left).not.toContain(KUBECONFIG_SECRET);
    expect(left).not.toContain('client-key-data');
  });

  test('a kubeconfig that is refused', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await injectFault(token, 'ovks:createKubeconfig', 502, 'The database is not reachable');
    await selectRow(page, 'clusters', 'prod');
    await page.getByTestId('action-kubeconfig').click();
    await dialog(page, 'kubeconfig').getByTestId('dialog-ok').click();
    await expect(dialog(page, 'kubeconfig').getByTestId('error-alert')).toContainText('The database is not reachable');
  });

  test('no kubeconfig before the API is up', async ({ page, openApp }) => {
    await openApp('/clusters');
    await selectRow(page, 'clusters', 'dev');
    await expect(page.getByTestId('action-kubeconfig')).toBeDisabled();
    await expect(page.getByTestId('kubeconfig-why')).toHaveAttribute('title', 'The API of the cluster is not up yet');
    await selectRow(page, 'clusters', 'demo');
    for (const a of ['edit', 'kubeconfig', 'remove']) await expect(page.getByTestId(`action-${a}`)).toBeDisabled();
  });
});
