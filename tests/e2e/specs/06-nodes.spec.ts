import { IDS } from '@k8s-ui/mock-backend';
import { expect, shot, test } from '../helpers/fixtures';

const S = '06-nodes';
const at = (n: number) => `/clusters/${IDS.cluster(n)}/nodes`;

test.describe('Nodes', () => {
  test('the list, the reason of a rejected node, the filter', async ({ page, openApp }) => {
    await openApp(at(1));
    const list = page.getByTestId('list-nodes');
    await expect(list.getByRole('row')).toHaveCount(7);
    const rejected = list.getByRole('row').filter({ has: page.getByTestId('bootstrap-Rejected') });
    await expect(rejected).toContainText('was asked for with two different keys');
    await expect(rejected).toContainText('Pending:Wait');
    await shot(page, S, '01-list');
    await page.locator('#nodes-filter').selectOption('control-plane');
    await expect(list.getByRole('row')).toHaveCount(2);
    await page.locator('#nodes-filter').selectOption({ label: 'db' });
    await expect(list.getByRole('row')).toHaveCount(3);
    await shot(page, S, '02-filter', { hover: page.getByTestId('bootstrap-Rejected').getByText('Rejected') });
  });

  test('a node that starts', async ({ page, openApp }) => {
    await openApp(at(4));
    await expect(page.getByTestId('bootstrap-Running')).toContainText('kubeadm init');
    await shot(page, S, '03-starting');
  });

  test('a node that goes', async ({ page, openApp }) => {
    await openApp(at(6));
    await expect(page.getByTestId('list-nodes')).toContainText('NotReady');
    await expect(page.getByTestId('list-nodes')).toContainText('Terminating:Wait');
  });
});
