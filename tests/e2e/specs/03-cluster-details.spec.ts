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
    await expect(fields).toContainText('k8s-vip-v4 — 10.0.1.0/24');
    await expect(fields).toContainText('internet');
    await expect(fields).toContainText('admin@example');
    await expect(page.getByTestId('lb-id')).toContainText(IDS.other(12));
    await expect(page.getByTestId('data-disk-id')).toContainText(IDS.other(14));
    await expect(page.getByTestId('progress')).toHaveCount(0);
    await shot(page, S, '01-general');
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

  test('an unknown cluster', async ({ page, openApp }) => {
    await openApp(at(99));
    await expect(page.getByTestId('error-alert')).toContainText('It was removed or the link is wrong.');
    await shot(page, S, '06-not-found');
  });
});
