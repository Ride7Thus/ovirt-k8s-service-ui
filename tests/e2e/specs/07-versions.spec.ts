import { IDS } from '@k8s-ui/mock-backend';
import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';
import { injectFault, mockState, newSession } from '../helpers/mock';

const S = '07-versions';

test.describe('Kubernetes versions', () => {
  test('the list; a version in use stays', async ({ page, openApp }) => {
    await openApp('/versions');
    const rows = page.getByTestId('list-versions').getByRole('row');
    await expect(rows.nth(1)).toContainText('1.37.4');
    await expect(rows.nth(1)).toContainText('ovks-node-1.37.4-4f88f420');
    await expect(page.getByTestId('used-1.37')).toHaveText('4');
    await expect(rows.nth(3)).toContainText('Deprecated');
    await selectRow(page, 'versions', '1.35.12');
    await expect(page.getByTestId('action-remove')).toBeDisabled();
    await shot(page, S, '01-list');
  });

  test('add, then remove', async ({ page, openApp }) => {
    const token = await openApp('/versions');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'version');
    await d.locator('#version-version').fill('1.37');
    await expect(d.getByTestId('error-version-version')).toHaveText('This version is in the catalog already');
    await d.locator('#version-version').fill('1.38');
    await d.locator('#version-patch').fill('1.37.4');
    await expect(d.getByTestId('error-version-patch')).toContainText('A release of 1.38');
    await expect(d.getByTestId('dialog-ok')).toBeDisabled();
    await d.locator('#version-patch').fill('1.38.0');
    await d.locator('#version-template').selectOption(IDS.template(6));
    await d.getByTestId('dialog-ok').click();
    await expect(d.getByTestId('dialog-error')).toContainText('the template is not ready: its status is locked');
    await shot(page, S, '02-new-refused');
    await d.locator('#version-template').selectOption(IDS.template(4));
    await d.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-versions').getByRole('row').nth(1)).toContainText('1.38.0');
    expect((await mockState(token)).versions.find((v) => v.version === '1.38')).toEqual({ version: '1.38', patch: '1.38.0', template_id: IDS.template(4), status: 'available' });
    await selectRow(page, 'versions', '1.38.0');
    await page.getByTestId('action-remove').click();
    await shot(page, S, '03-remove');
    await dialog(page, 'version-remove').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-versions')).not.toContainText('1.38.0');
  });

  test('another template: the nodes there are stay', async ({ page, openApp }) => {
    await openApp('/versions');
    await selectRow(page, 'versions', '1.36.8');
    await page.getByTestId('action-edit').click();
    const d = dialog(page, 'version');
    await expect(d.locator('#version-version')).toBeDisabled();
    await d.locator('#version-status').selectOption('deprecated');
    await expect(d.getByTestId('version-nodes-stay')).toHaveCount(0);
    await d.locator('#version-template').selectOption(IDS.template(4));
    await expect(d.getByTestId('version-nodes-stay')).toContainText('The nodes there are do not change.');
    await shot(page, S, '04-edit');
    const sent = page.waitForRequest((r) => r.method() === 'PATCH');
    await d.getByTestId('dialog-ok').click();
    expect((await sent).postDataJSON()).toEqual({ template_id: IDS.template(4), status: 'deprecated' });
  });

  test('empty', async ({ page, openApp }) => {
    await openApp('/versions', { scenario: 'no-versions' });
    await expect(page.getByText('No Kubernetes versions')).toBeVisible();
    await shot(page, S, '05-empty');
  });

  test('without the templates of the engine their ID is typed', async ({ page, openApp }) => {
    const token = await newSession();
    await injectFault(token, 'engine:listTemplates', 403, 'Forbidden', 20);
    await openApp('/versions', { token });
    await expect(page.getByTestId('list-versions')).toContainText(IDS.template(1));
    await page.getByTestId('action-new').click();
    await dialog(page, 'version').locator('#version-template').fill('node');
    await expect(dialog(page, 'version').getByTestId('error-template')).toContainText('An ID');
    await shot(page, S, '06-template-id');
  });
});
