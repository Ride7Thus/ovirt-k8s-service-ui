import { IDS } from '@k8s-ui/mock-backend';
import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';
import { mockState, tick } from '../helpers/mock';

const S = '05-node-groups';
const at = (n: number) => `/clusters/${IDS.cluster(n)}/node-groups`;

test.describe('Node groups', () => {
  test('the list tells why nodes are missing', async ({ page, openApp }) => {
    await openApp(at(1));
    const db = page.getByTestId('list-node-groups').getByRole('row').filter({ hasText: 'dedicated=db:NoSchedule' });
    await expect(db).toContainText('Degraded');
    await expect(db).toContainText('Only 1 of 2 nodes are ready');
    await expect(page.getByTestId('capacity-db')).toContainText('1 / 2');
    await expect(db).toContainText('debian-13, 1.37.4');
    await shot(page, S, '01-list');
  });

  test('create: the fields are checked, then sent', async ({ page, openApp }) => {
    const token = await openApp(at(1));
    await page.getByTestId('group-new').click();
    const d = dialog(page, 'group');
    await d.locator('#group-name').fill('general');
    await expect(d.getByTestId('error-group-name')).toHaveText('The cluster has a node group with this name');
    await d.locator('#group-name').fill('gpu');
    // what a field is for is behind a question mark, for the mouse and for the keyboard
    const hint = d.getByRole('button', { name: 'Not smaller than the disk of the template' });
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await hint.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Not smaller than the disk of the template');
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await hint.focus();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await hint.blur();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(d.locator('#group-os option')).toHaveText(['rocky-9 (the one of the cluster)', 'debian-13 (Kubernetes 1.37.4)']);
    await d.locator('#group-os').selectOption('debian-13');
    await expect(d).toContainText('Left for this group: 1 of the 10 workers of a thin cluster');
    await expect(d.locator('#group-max')).toHaveValue('1');
    await d.locator('#group-max').fill('2');
    await expect(d.getByTestId('error-group-max')).toHaveText('A thin cluster can have 10 workers; left for this group: 1');
    await d.locator('#group-max').fill('1');
    await d.locator('#group-desired').fill('9');
    await expect(d.getByTestId('error-group-desired')).toHaveText('More than the maximum');
    await d.getByTestId('group-labels-add').click();
    await d.locator('#group-labels-key-0').fill('kubernetes.io/role');
    await d.getByTestId('group-taints-add').click();
    await d.locator('#taint-key-0').fill('gpu');
    await d.getByTestId('group-taints-add').click();
    await d.locator('#taint-key-1').fill('gpu');
    await expect(d.getByTestId('error-labels')).toContainText('reserved for Kubernetes');
    await expect(d.getByTestId('error-taints')).toHaveText('There is another taint with this key and effect');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await shot(page, S, '02-errors');
    await d.locator('#group-desired').fill('1');
    await d.locator('#group-labels-key-0').fill('pool');
    await d.locator('#group-labels-value-0').fill('gpu');
    await d.locator('#taint-effect-1').selectOption('NoExecute');
    await d.getByRole('button', { name: 'Advanced' }).click();
    await d.locator('#group-vnic').selectOption(IDS.profile(9));
    await shot(page, S, '03-create');
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-node-groups').getByRole('row').filter({ hasText: 'gpu' })).toContainText('Creating');
    expect((await mockState(token)).groups.find((g) => g.name === 'gpu')).toMatchObject({
      scaling: { min_size: 1, desired_size: 1, max_size: 1 },
      labels: { pool: 'gpu' },
      taints: [{ key: 'gpu', value: '', effect: 'NoSchedule' }, { key: 'gpu', value: '', effect: 'NoExecute' }],
      vnic_profile_id: IDS.profile(9),
      os: 'debian-13',
    });
    await tick(token, 4);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('capacity-gpu')).toContainText('1 / 1');
  });

  test('scale up and down', async ({ page, openApp }) => {
    const token = await openApp(at(1));
    await selectRow(page, 'node-groups', 'general');
    await page.getByTestId('action-scale').click();
    const d = dialog(page, 'scale');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.getByRole('button', { name: '+' }).click();
    await expect(d.getByTestId('scale-change')).toContainText('Nodes to be added: 1');
    await d.locator('input').fill('7');
    await expect(d.getByTestId('error-desired')).toContainText('From 2 to 6');
    await d.locator('input').fill('2');
    await expect(d.getByTestId('scale-change')).toContainText('Nodes to be removed: 1. Their pods move to other nodes first.');
    await shot(page, S, '04-scale');
    const sent = page.waitForRequest((r) => r.method() === 'PATCH');
    await d.getByTestId('dialog-ok').click();
    expect((await sent).postDataJSON()).toEqual({ scaling: { desired_size: 2 } });
    await tick(token, 2);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('capacity-general')).toContainText('2 / 2');
  });

  test('edit: another size replaces the nodes, labels do not', async ({ page, openApp }) => {
    await openApp(at(1));
    await selectRow(page, 'node-groups', 'general');
    await page.getByTestId('list-node-groups').getByTestId('action-edit').click();
    const d = dialog(page, 'group');
    await expect(d.locator('#group-name')).toBeDisabled();
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#group-labels-value-0').fill('web');
    await expect(d.getByTestId('dialog-ok')).toBeEnabled();
    await expect(d.getByTestId('group-replaces')).toHaveCount(0);
    await d.locator('#group-memory').fill('16');
    await expect(d.getByTestId('group-replaces')).toBeVisible();
    await shot(page, S, '05-edit');
    const sent = page.waitForRequest((r) => r.method() === 'PATCH');
    await d.getByTestId('dialog-ok').click();
    expect((await sent).postDataJSON()).toEqual({ memory_gb: 16, labels: { pool: 'web' } });
    await expect(page.getByTestId('list-node-groups').getByRole('row').filter({ hasText: 'general' })).toContainText('Updating');
  });

  test('autoscaling: the size follows the pods', async ({ page, openApp }) => {
    await openApp(at(2));
    const workers = page.getByTestId('list-node-groups').getByRole('row').filter({ hasText: 'workers' });
    await expect(workers).toContainText('Autoscaling');
    await selectRow(page, 'node-groups', 'workers');
    await expect(page.getByTestId('action-scale')).toBeDisabled();
    await page.getByTestId('list-node-groups').getByTestId('action-edit').click();
    const d = dialog(page, 'group');
    await expect(d.locator('#group-desired')).toBeDisabled();
    await expect(d.getByRole('button', { name: 'Follows the pods' })).toBeVisible();
    // the size of now is outside: the service moves it
    await d.locator('#group-max').fill('1');
    await expect(d.getByTestId('dialog-ok')).toBeEnabled();
    await d.locator('#group-max').fill('8');
    await shot(page, S, '09-autoscaling');
    let sent = page.waitForRequest((r) => r.method() === 'PATCH');
    await d.getByTestId('dialog-ok').click();
    expect((await sent).postDataJSON()).toEqual({ scaling: { max_size: 8 } });
    await expect(workers).toContainText('1 – 8');

    await page.getByTestId('list-node-groups').getByTestId('action-edit').click();
    await d.locator('#group-autoscaling').uncheck();
    await d.locator('#group-desired').fill('3');
    sent = page.waitForRequest((r) => r.method() === 'PATCH');
    await d.getByTestId('dialog-ok').click();
    expect((await sent).postDataJSON()).toEqual({ scaling: { desired_size: 3 }, autoscaling: false });
    await expect(workers).not.toContainText('Autoscaling');
    await expect(page.getByTestId('action-scale')).toBeEnabled();
  });

  test('upgrade: only where the catalog has another image', async ({ page, openApp }) => {
    const token = await openApp(at(1));
    const general = page.getByTestId('list-node-groups').getByRole('row').filter({ hasText: 'pool=general' });
    await expect(general).toContainText('rocky-9, 1.37.3');
    await expect(general).toContainText('Upgrade available');
    await selectRow(page, 'node-groups', 'dedicated=db');
    await expect(page.getByTestId('list-node-groups').getByTestId('action-upgrade')).toBeDisabled();
    await selectRow(page, 'node-groups', 'pool=general');
    await page.getByTestId('list-node-groups').getByTestId('action-upgrade').click();
    const d = dialog(page, 'upgrade');
    await expect(d).toContainText('Kubernetes 1.37.3');
    await expect(d).toContainText('Kubernetes 1.37.4');
    await expect(d).toContainText('All nodes of the group will be replaced, one after another');
    await shot(page, S, '08-upgrade');
    await d.getByTestId('dialog-ok').click();
    await expect(general).toContainText('Updating');
    await expect(general).not.toContainText('Upgrade available');
    await tick(token, 12);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(general).toContainText('Active');
    await expect(general).toContainText('rocky-9, 1.37.4');
  });

  test('remove, at once when asked to', async ({ page, openApp }) => {
    await openApp(at(1));
    await selectRow(page, 'node-groups', 'dedicated=db');
    await page.getByTestId('list-node-groups').getByTestId('action-remove').click();
    const d = dialog(page, 'group-remove');
    await expect(d).toContainText('Nodes to be removed: 2. Their pods move to other nodes first');
    await expect(d.locator('#group-force')).not.toBeChecked();
    await shot(page, S, '06-remove');
    await d.locator('#group-force').check();
    await expect(d).toContainText('Nodes to be removed: 2, at once.');
    const sent = page.waitForRequest((r) => r.method() === 'DELETE');
    await d.getByTestId('dialog-ok').click();
    expect((await sent).url()).toContain('force=true');
    await expect(page.getByTestId('list-node-groups').getByRole('row').filter({ hasText: 'dedicated=db' })).toContainText('Deleting');
  });

  test('while the cluster is being created, and after it failed', async ({ page, openApp }) => {
    await openApp(at(4));
    await page.getByTestId('group-new').click();
    await expect(dialog(page, 'group').getByTestId('group-later')).toContainText('The nodes start once its API is up.');
    await dialog(page, 'group').getByTestId('dialog-cancel').click();
    await openApp(at(5));
    await expect(page.getByText('No node groups')).toBeVisible();
    await expect(page.getByTestId('group-new')).toBeDisabled();
    await shot(page, S, '07-empty');
  });
});
