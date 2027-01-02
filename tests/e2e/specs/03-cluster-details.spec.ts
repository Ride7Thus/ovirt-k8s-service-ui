import { readFileSync } from 'node:fs';
import { IDS } from '@k8s-ui/mock-backend';
import { expect, shot, test } from '../helpers/fixtures';
import { tick } from '../helpers/mock';

const S = '03-cluster-details';
const at = (n: number, tab = 'general') => `/clusters/${IDS.cluster(n)}/${tab}`;

test.describe('Cluster', () => {
  test('General: the problems, the fields and the resources', async ({ page, openApp }) => {
    await openApp(at(1));
    await expect(page.getByTestId('page-title')).toHaveText('prod');
    const rejected = page.getByTestId('issue-NodeIdentityRejected');
    await expect(rejected).toContainText('The service did not recognize a VM as a node');
    await expect(rejected).toContainText('with two different keys');
    await expect(rejected).toContainText('Check that nobody started a copy of a node');
    const fields = page.getByTestId('fields').first();
    await expect(fields).toContainText('1.37 (1.37.4)');
    await expect(fields).toContainText('rocky-9');
    await expect(page.getByTestId('internal-endpoint')).toContainText('https://prod-api.ovks.internal:6443');
    await expect(fields).toContainText('k8s-vip-v4 — 10.0.1.0/24');
    await expect(fields).toContainText('internet');
    const short = IDS.cluster(1).slice(0, 8);
    const link = async (testId: string, name: string, href: string) => {
      await expect(page.getByTestId(testId)).toHaveText(name);
      await expect(page.getByTestId(testId)).toHaveAttribute('href', href);
    };
    await link('asg-id', `ovks-${short}-control-plane`, `/ovirt-autoscaling-ui/#/groups/${IDS.other(11)}`);
    await link('lb-id', `ovks-${short}-api`, `/ovirt-provider-ovn-ui/#/load-balancers/${IDS.other(12)}`);
    await expect(page.getByTestId('lb-id')).toHaveAttribute('title', IDS.other(12));
    await expect(page.getByTestId('fip-id')).toHaveAttribute('href', `/ovirt-provider-ovn-ui/#/floating-ips/${IDS.other(13)}`);
    await link('data-disk-id', `ovks-${short}-data`, `/ovirt-engine/webadmin/#disks;search=ovks-${short}-data`);
    await expect(fields.getByRole('link', { name: 'k8s-vip-v4' })).toHaveAttribute('href', /ovirt-provider-ovn-ui\/#\/subnets\//);
    await expect(fields.locator('a[href*="vnicProfiles-virtual_machines;name="]')).toHaveAttribute('href', /;dataCenter=Default;network=/);
    await expect(page.getByTestId('issue-LoadBalancerError').getByRole('link')).toHaveText(`ovks-${short}-api`);
    // the key only when asked for
    await expect(fields).not.toContainText('ssh-');
    await expect(page.getByTestId('progress')).toHaveCount(0);
    await shot(page, S, '01-general');
    await page.getByTestId('ssh-keys-toggle').click();
    await expect(page.getByTestId('ssh-keys')).toContainText('admin@example');
    await shot(page, S, '01-general-ssh-key');
    await page.getByTestId('ssh-keys-toggle').click();
    await expect(page.getByTestId('ssh-keys')).toHaveCount(0);
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-ca').click()]);
    expect(file.suggestedFilename()).toBe('prod-ca.crt');
    expect(readFileSync(await file.path(), 'utf8')).toContain('BEGIN CERTIFICATE');
  });

  test('the progress of a creation, step by step', async ({ page, openApp }) => {
    const token = await openApp(at(4));
    await expect(page.getByTestId('step-FloatingIP')).toContainText('24 s');
    await expect(page.getByTestId('step-ControlPlaneInit')).toContainText('running, 39 min');
    await expect(page.getByTestId('step-ControlPlaneInit')).toContainText('The first control plane node has not reported yet');
    await expect(page.getByTestId('step-Ready')).toContainText('waiting');
    await shot(page, S, '02-creating');
    await tick(token, 5);
    await page.reload();
    await expect(page.getByTestId('fields').first()).toContainText('Active');
    await expect(page.getByTestId('progress')).toHaveCount(0);
  });

  test('a failed creation tells why and where to look', async ({ page, openApp }) => {
    await openApp(at(5));
    await expect(page.getByTestId('cluster-failed')).toContainText('kube-apiserver:v1.37.4 is not on the node');
    await expect(page.getByTestId('step-ControlPlaneInit')).toContainText('failed');
    await shot(page, S, '03-failed');
    await page.getByTestId('progress').getByRole('link', { name: 'Nodes' }).click();
    await expect(page.getByTestId('list-nodes')).toContainText('kubeadm init failed');
  });

  test('events, warnings only', async ({ page, openApp }) => {
    await openApp(at(1, 'events'));
    const rows = page.getByTestId('list-events').getByRole('row');
    await expect(rows.nth(1)).toContainText('NodeGroupDegraded');
    await expect(rows.nth(2)).toContainText('NodeIdentityRejected');
    await expect(rows.filter({ hasText: 'KubeconfigIssued' })).toContainText('admin@internal');
    await shot(page, S, '04-events');
    await page.locator('#events-warnings').check();
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: 'KubeconfigIssued' })).toHaveCount(0);
  });

  test('back to the list once the cluster is gone', async ({ page, openApp }) => {
    const token = await openApp(at(6));
    await expect(page.getByTestId('cluster-deleting')).toBeVisible();
    await shot(page, S, '05-deleting');
    await tick(token);
    await page.getByTestId('tab-nodes').click();
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByText('Cluster demo was removed')).toBeVisible();
    await expect(page.getByTestId('page-title')).toHaveText('Clusters');
  });

  test('an upgrade tells what it waits for', async ({ page, openApp }) => {
    const token = await openApp(at(3));
    await expect(page.getByTestId('cluster-updating')).toContainText('The new control plane node is not ready yet');
    await shot(page, S, '07-updating');
    await tick(token, 2);
    await page.reload();
    await expect(page.getByTestId('fields').first()).toContainText('Active');
    await expect(page.getByTestId('cluster-updating')).toHaveCount(0);
  });

  test('backups: one now, one less', async ({ page, openApp }) => {
    const token = await openApp(at(1, 'backups'));
    const list = page.getByTestId('list-backups');
    const rows = list.getByRole('row');
    await expect(page.getByTestId('tab-backups')).toContainText('(5)');
    await expect(rows.nth(1)).toContainText('Schedule');
    await expect(rows.nth(2)).toContainText('12 MiB');
    await expect(rows.nth(2)).toContainText('admin@internal');
    await shot(page, S, '08-backups');
    await page.getByTestId('backup-new').click();
    await expect(page.getByText('The backup of prod has started')).toBeVisible();
    await expect(rows.nth(1)).toContainText('Creating');
    await expect(page.getByTestId('backup-new')).toBeDisabled();
    await rows.nth(1).click();
    await expect(page.getByTestId('action-restore')).toBeDisabled();
    await tick(token);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(rows.nth(1)).toContainText('Available');
    await page.getByTestId('action-remove-backup').click();
    await shot(page, S, '09-backup-remove');
    await page.getByTestId('dialog-ok').click();
    await expect(rows).toHaveCount(6);
  });

  test('back to a backup', async ({ page, openApp }) => {
    const token = await openApp(at(1, 'backups'));
    const rows = page.getByTestId('list-backups').getByRole('row');
    // the node groups are newer than the oldest one
    await rows.nth(5).click();
    await page.getByTestId('action-restore').click();
    await expect(page.getByTestId('restore-blocked')).toContainText('Newer than the backup: general, db');
    await expect(page.getByTestId('dialog-ok')).toBeDisabled();
    await page.getByTestId('dialog-cancel').click();
    await rows.nth(1).click();
    await page.getByTestId('action-restore').click();
    await expect(page.getByTestId('dialog-ok')).toBeDisabled();
    await page.locator('#restore-name').fill('prod');
    await shot(page, S, '10-restore');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByText('The restore of prod has started')).toBeVisible();
    await expect(rows.nth(1)).toContainText('Before a restore');
    await page.getByTestId('tab-general').click();
    await expect(page.getByTestId('cluster-updating')).toBeVisible();
    await tick(token, 4);
    await page.reload();
    await expect(page.getByTestId('cluster-updating')).toHaveCount(0);
  });

  test('a cluster that cannot be backed up', async ({ page, openApp }) => {
    await openApp(at(2));
    await expect(page.getByTestId('issue-BackupFailed')).toContainText('no space left on device');
    await expect(page.getByTestId('issue-FloatingIPMissing')).toContainText('The users cannot reach the cluster');
    await expect(page.getByTestId('internal-endpoint')).toHaveCount(0);
    await page.getByTestId('tab-backups').click();
    await expect(page.getByTestId('list-backups')).toContainText('no space left on device');
    await shot(page, S, '11-backup-failed');
  });

  test('an unknown cluster', async ({ page, openApp }) => {
    await openApp(at(99));
    await expect(page.getByTestId('error-alert')).toContainText('It was removed or the link is wrong.');
    await shot(page, S, '06-not-found');
  });
});
