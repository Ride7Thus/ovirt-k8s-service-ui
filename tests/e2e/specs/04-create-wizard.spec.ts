import type { Page } from '@playwright/test';
import { IDS } from '@k8s-ui/mock-backend';
import { dialog, expect, selectByText, shot, test } from '../helpers/fixtures';
import { injectFault, mockState, newSession, tick } from '../helpers/mock';

const S = '04-create-wizard';
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f ops@example';

const wizard = (page: Page) => page.getByTestId('cluster-wizard');
const next = (page: Page) => wizard(page).getByRole('button', { name: 'Next', exact: true });
const create = (page: Page) => wizard(page).getByRole('button', { name: 'Create', exact: true });

async function open(page: Page, name = 'web') {
  await page.getByTestId('action-new').click();
  await page.locator('#wiz-name').fill(name);
  await expect(page.locator('#wiz-version')).toHaveValue('1.37');
}

async function network(page: Page) {
  await next(page).click();
  // those of the groups of ovirt-autoscaling are not to be chosen
  await expect(page.locator('#wiz-vnic option', { hasText: 'asg-' })).toHaveCount(0);
  await selectByText(page.locator('#wiz-vnic'), 'k8s-nodes (k8s-nodes)');
  await page.locator('#wiz-subnet-k8s-nodes-v4').check();
}

test.describe('Create cluster', () => {
  test('from the first step to the page of the cluster', { tag: '@browsers' }, async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await page.getByTestId('action-new').click();
    await expect(next(page)).toBeDisabled();
    await page.locator('#wiz-name').fill('Web');
    await expect(page.getByTestId('error-wiz-name')).toBeVisible();
    await page.locator('#wiz-name').fill('prod');
    await expect(page.getByTestId('error-wiz-name')).toHaveText('There is a cluster with this name');
    await expect(next(page)).toBeDisabled();
    await page.locator('#wiz-name').fill('web');
    // the newest, and none that is deprecated
    await expect(page.locator('#wiz-version option')).toHaveText(['1.37', '1.36']);
    await expect(page.locator('#wiz-os')).toHaveValue('rocky-9');
    await page.locator('#wiz-os').selectOption('debian-13');
    await page.locator('#wiz-version').selectOption('1.36');
    await expect(page.locator('#wiz-os option')).toHaveText(['rocky-9 (Kubernetes 1.36.8)']);
    await page.locator('#wiz-version').selectOption('1.37');
    await page.locator('#wiz-os').selectOption('debian-13');
    await page.getByTestId('wiz-tags-add').click();
    await page.locator('#wiz-tags-key-0').fill('env');
    await page.locator('#wiz-tags-value-0').fill('test');
    await shot(page, S, '01-details');

    // the cluster of oVirt by its name, not by the template it comes from
    await expect(page.locator('#wiz-ovirt-cluster option').first()).toHaveText('Default (default)');
    await next(page).click();
    await expect(next(page)).toBeDisabled();
    await selectByText(page.locator('#wiz-vnic'), 'k8s-nodes (k8s-nodes)');
    // the subnets of the network of the profile first
    await expect(page.getByTestId('wiz-subnets').getByRole('radio')).toHaveCount(1);
    await page.locator('#wiz-subnet-k8s-nodes-v4').check();
    await expect(page.locator('#wiz-external')).toHaveValue(IDS.network(6));
    await expect(page.locator('#wiz-vip-subnet option')).toHaveText(['k8s-nodes-v4 — 10.0.0.0/24 (the one of the nodes)', 'k8s-vip-v4 — 10.0.1.0/24 (k8s-vip)']);
    await selectByText(page.locator('#wiz-vip-subnet'), 'k8s-vip-v4');
    await shot(page, S, '02-network');

    await next(page).click();
    await expect(page.locator('#wiz-replicas')).toHaveValue('1');
    await expect(page.locator('#wiz-replicas option')).toHaveText([
      'Thin cluster (1 control plane node)',
      'Standard cluster (3 control plane nodes)',
      'Fault-tolerant cluster (5 control plane nodes), not available yet',
    ]);
    await expect(page.locator('#wiz-replicas option[value="5"]')).toBeDisabled();
    await expect(wizard(page).getByRole('button', { name: 'all data is on one disk. Up to 10 workers.' })).toBeVisible();
    await page.locator('#wiz-ssh').fill(KEY);
    await shot(page, S, '03-control-plane');

    await next(page).click();
    await page.locator('#group-name').fill('workers');
    await shot(page, S, '04-node-group');

    await next(page).click();
    await expect(wizard(page)).toContainText('2 (min 1, max 5)');
    await shot(page, S, '05-review');
    await page.getByTestId('wiz-view-yaml').click();
    const yaml = page.getByTestId('wiz-review-yaml');
    await expect(yaml).toContainText('kubernetes_version: "1.37"');
    await expect(yaml).toContainText(`- ${KEY}`);
    await expect(yaml).toContainText('node_group:\n  name: workers', { useInnerText: true });
    await expect(wizard(page).getByRole('button', { name: 'not a Kubernetes manifest' })).toBeVisible();
    await shot(page, S, '06-review-yaml');

    await create(page).click();
    await expect(page.getByTestId('page-title')).toHaveText('web');
    await expect(page.getByTestId('step-Certificates')).toContainText('running');
    await expect(page.getByTestId('group-draft')).toHaveCount(0);
    await shot(page, S, '07-created');

    const state = await mockState(token);
    const c = state.clusters.find((x) => x.name === 'web')!;
    expect(c).toMatchObject({
      kubernetes_version: '1.37',
      os: 'debian-13',
      tags: { env: 'test' },
      ssh_authorized_keys: [KEY],
      ovirt_cluster_id: null,
      network: { vnic_profile_id: IDS.profile(1), subnet_id: IDS.subnet(1), vip_subnet_id: IDS.subnet(2), external_network_id: IDS.network(6), pod_cidr: '10.244.0.0/16' },
      control_plane: { replicas: 1, cpu: 2, memory_gb: 4, disk_size_gb: 40 },
    });
    expect(state.groups.find((g) => g.cluster_id === c.id)).toMatchObject({ name: 'workers', scaling: { min_size: 1, desired_size: 2, max_size: 5 } });
  });

  test('three control plane VMs, which are restored all at once', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await open(page);
    await network(page);
    await next(page).click();
    await page.locator('#wiz-replicas').selectOption('3');
    for (let i = 0; i < 2; i++) await next(page).click();
    await create(page).click();
    await expect(page.getByTestId('page-title')).toHaveText('web');
    expect((await mockState(token)).clusters.find((c) => c.name === 'web')!.control_plane.replicas).toBe(3);
    await tick(token, 20);
    await page.reload();
    await expect(page.getByTestId('fields').first()).toContainText('Active');
    await page.getByTestId('tab-backups').click();
    await page.getByTestId('backup-new').click();
    await tick(token);
    await page.reload();
    const rows = page.getByTestId('list-backups').getByRole('row');
    await expect(rows.nth(1)).toContainText('Available');
    await rows.nth(1).click();
    await page.getByTestId('action-restore').click();
    await expect(dialog(page, 'backup-restore')).toContainText('All 3 control plane VMs are deleted');
    await page.locator('#restore-name').fill('web');
    await page.getByTestId('dialog-ok').click();
    await page.getByTestId('tab-general').click();
    await expect(page.getByTestId('cluster-updating')).toContainText('During a restore it does not answer');
  });

  test('subnets that lead nowhere cannot be chosen; another network is a warning', async ({ page, openApp }) => {
    await openApp('/clusters');
    await open(page);
    await network(page);
    await page.locator('#wiz-subnets-all').check();
    await expect(page.locator('#wiz-subnet-isolated-v4')).toBeDisabled();
    await expect(page.getByTestId('wiz-subnets')).toContainText('Cannot be used: it has no router');
    await expect(page.locator('#wiz-subnet-inside-v4')).toBeDisabled();
    await expect(page.getByTestId('wiz-subnets')).toContainText('Cannot be used: its router has no external gateway');
    await page.locator('#wiz-subnet-lab-v4').check();
    await expect(page.locator('#wiz-external')).toHaveValue(IDS.network(7));
    await expect(page.getByTestId('warning-network')).toContainText('The vNIC profile is of the network k8s-nodes, the subnet of lab.');
    await expect(next(page)).toBeEnabled();
    await page.getByTestId('wiz-subnets').evaluate((e) => (e.scrollTop = 0));
    await shot(page, S, '08-subnets');
  });

  test('networks that overlap', async ({ page, openApp }) => {
    await openApp('/clusters');
    await open(page);
    await network(page);
    await page.getByRole('button', { name: 'Advanced' }).click();
    await page.locator('#wiz-pods').fill('10.0.0.0/16');
    await expect(page.getByTestId('error-wiz-pods')).toHaveText('Overlaps 10.0.0.0/24 (Subnet of the nodes)');
    await expect(next(page)).toBeDisabled();
    await page.locator('#wiz-pods').fill('10.100.0.0/16');
    await expect(page.getByTestId('error-wiz-services')).toHaveText('Overlaps 10.100.0.0/16 (Network of the pods)');
    await shot(page, S, '09-overlap');
    await page.locator('#wiz-pods').fill('10.244.0.0/16');
    await expect(next(page)).toBeEnabled();
  });

  test('a private key goes nowhere', async ({ page, openApp }) => {
    await openApp('/clusters');
    await open(page);
    await network(page);
    await next(page).click();
    await page.locator('#wiz-ssh').fill('-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----');
    await expect(page.getByTestId('error-wiz-ssh')).toContainText('This is a private key');
    await expect(next(page)).toBeDisabled();
    await expect(wizard(page).getByRole('button', { name: 'Review' })).toBeDisabled();
    await shot(page, S, '10-private-key');
  });

  test('a refused field opens its step', async ({ page, openApp }) => {
    await openApp('/clusters');
    await open(page);
    // the UI only warns: the service knows that these are two networks
    await next(page).click();
    await selectByText(page.locator('#wiz-vnic'), 'k8s-nodes (k8s-nodes)');
    await page.locator('#wiz-subnets-all').check();
    await page.locator('#wiz-subnet-lab-v4').check();
    for (let i = 0; i < 3; i++) await next(page).click();
    await create(page).click();
    await expect(page.getByTestId('error-vnic')).toHaveText('is of the network k8s-nodes, and the subnet is of the network lab');
    await expect(page.getByTestId('wizard-error')).toContainText('Error 422');
    await shot(page, S, '11-refused');
    await selectByText(page.locator('#wiz-vnic'), 'lab (lab)');
    await expect(page.getByTestId('error-vnic')).toHaveCount(0);
    for (let i = 0; i < 3; i++) await next(page).click();
    await create(page).click();
    await expect(page.getByTestId('page-title')).toHaveText('web');
  });

  test('an error without a field stays on the last step', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await open(page);
    await network(page);
    for (let i = 0; i < 3; i++) await next(page).click();
    await injectFault(token, 'ovks:createCluster', 502, 'ovirt-provider-ovn is not reachable');
    await create(page).click();
    await expect(page.getByTestId('wizard-error')).toContainText('ovirt-provider-ovn is not reachable');
    await create(page).click();
    await expect(page.getByTestId('page-title')).toHaveText('web');
  });

  test('the cluster is made, the node group is not: the page offers it again', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await open(page);
    await network(page);
    await next(page).click();
    await next(page).click();
    await page.locator('#group-name').fill('batch');
    await page.locator('#group-cpu').fill('16');
    await next(page).click();
    await injectFault(token, 'ovks:createNodeGroup', 502, 'ovirt-autoscaling is not reachable');
    await create(page).click();
    await expect(page.getByTestId('group-draft')).toContainText('ovirt-autoscaling is not reachable');
    await shot(page, S, '12-group-refused');
    await page.getByTestId('group-draft-create').click();
    const d = dialog(page, 'group');
    await expect(d.locator('#group-name')).toHaveValue('batch');
    await expect(d.locator('#group-cpu')).toHaveValue('16');
    await expect(d.getByTestId('group-later')).toBeVisible();
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-node-groups')).toContainText('batch');
    await expect(page.getByTestId('group-draft')).toHaveCount(0);
  });

  test('without a node group', async ({ page, openApp }) => {
    const token = await openApp('/clusters');
    await open(page);
    await network(page);
    await next(page).click();
    await next(page).click();
    await page.locator('#wiz-group').uncheck();
    await next(page).click();
    await create(page).click();
    await expect(page.getByTestId('page-title')).toHaveText('web');
    const s = await mockState(token);
    expect(s.groups.some((g) => g.cluster_id === s.clusters.find((c) => c.name === 'web')!.id)).toBe(false);
  });

  test('without the engine and OVN the IDs are typed', async ({ page, openApp }) => {
    const token = await newSession();
    for (const op of ['engine:listClusters', 'engine:listVnicProfiles', 'engine:listTemplates', 'provider:listSubnets']) await injectFault(token, op, 503, 'Service Unavailable', 20);
    await openApp('/clusters', { token });
    await open(page);
    await expect(page.locator('#wiz-ovirt-cluster')).toHaveAttribute('placeholder', '00000000-0000-0000-0000-000000000000');
    await next(page).click();
    await expect(page.getByTestId('wiz-no-provider')).toContainText('The ovirt-provider-ovn answered 503');
    await page.locator('#wiz-vnic').fill('k8s-nodes');
    await expect(page.getByTestId('error-vnic')).toContainText('An ID');
    await page.locator('#wiz-vnic').fill(IDS.profile(1));
    await page.locator('#wiz-subnet').fill(IDS.subnet(1));
    await expect(next(page)).toBeDisabled();
    await page.locator('#wiz-external').fill(IDS.network(6));
    await shot(page, S, '13-ids');
    for (let i = 0; i < 3; i++) await next(page).click();
    await create(page).click();
    await expect(page.getByTestId('page-title')).toHaveText('web');
  });

  test('works from the keyboard', async ({ page, openApp }) => {
    await openApp('/clusters');
    await page.getByTestId('action-new').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#wiz-name')).toBeFocused();
    await page.keyboard.type('web');
    // Enter in a field neither leaves the page nor sends anything
    await page.keyboard.press('Enter');
    await expect(page.locator('#wiz-name')).toHaveValue('web');
    await next(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#wiz-vnic')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(wizard(page)).toHaveCount(0);
  });
});
