import { IDS } from '@k8s-ui/mock-backend';
import { dialog, expect, selectRow, shot, test } from '../helpers/fixtures';
import { injectFault, mockState, newSession } from '../helpers/mock';

const S = '07-versions';

test.describe('Kubernetes versions', () => {
  test('the list; a version in use stays', async ({ page, openApp }) => {
    await openApp('/versions');
    const rows = page.getByTestId('list-versions').getByRole('row');
    await expect(rows.nth(1)).toContainText('1.37.4');
    const image = (os: string) => rows.filter({ hasText: '1.37.4' }).filter({ has: page.getByTestId(`used-1.37-${os}`) });
    await expect(image('rocky-9')).toContainText('rocky-9 (default)');
    await expect(image('rocky-9')).toContainText('ovks-node-1.37.4-rocky-9-4f88f420');
    await expect(image('debian-13')).toContainText('ovks-node-1.37.4-debian-13-c0a81e35');
    await expect(page.getByTestId('used-1.37-rocky-9')).toHaveText('4');
    await expect(page.getByTestId('used-1.37-debian-13')).toHaveText('0');
    await expect(rows.nth(4)).toContainText('Deprecated');
    await selectRow(page, 'versions', '1.35.12');
    await expect(page.getByTestId('action-remove')).toBeDisabled();
    await shot(page, S, '01-list');
  });

  test('add, then remove', async ({ page, openApp }) => {
    const token = await openApp('/versions');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'version');
    await d.locator('#version-version').fill('1.37');
    await d.locator('#version-os').fill('Debian 13');
    await expect(d.getByTestId('error-version-os')).toContainText('e.g. debian-13');
    await d.locator('#version-os').fill('debian-13');
    await expect(d.getByTestId('error-version-os')).toHaveText('This version is in the catalog already with this operating system');
    await expect(d.locator('#version-default')).not.toBeChecked();
    await d.locator('#version-version').fill('1.39');
    await expect(d.getByTestId('error-version-version')).toHaveText('This version of ovirt-k8s-service supports only 1.35, 1.36, 1.37, 1.38');
    await d.locator('#version-version').fill('1.38');
    await expect(d.getByTestId('error-version-version')).toHaveCount(0);
    await expect(d.locator('#version-default')).toBeChecked();
    await expect(d.locator('#version-default')).toBeDisabled();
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
    expect((await mockState(token)).versions.find((v) => v.version === '1.38')).toEqual({
      version: '1.38',
      status: 'available',
      default_os: 'debian-13',
      patch: '1.38.0',
      template_id: IDS.template(4),
      images: [{ os: 'debian-13', architecture: 'amd64', patch: '1.38.0', template_id: IDS.template(4) }],
    });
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
    await expect(d.getByTestId('version-nodes-stay')).toContainText('The node groups there are keep their template.');
    await shot(page, S, '04-edit');
    const image = page.waitForRequest((r) => r.method() === 'PUT');
    const version = page.waitForRequest((r) => r.method() === 'PATCH');
    await d.getByTestId('dialog-ok').click();
    expect((await image).postDataJSON()).toEqual({ patch: '1.36.8', template_id: IDS.template(4) });
    expect((await version).postDataJSON()).toEqual({ status: 'deprecated' });
  });

  test('another operating system, made the default one', async ({ page, openApp }) => {
    const token = await openApp('/versions');
    await page.getByTestId('action-new').click();
    const d = dialog(page, 'version');
    await d.locator('#version-version').fill('1.36');
    await d.locator('#version-os').fill('debian-13');
    await d.locator('#version-patch').fill('1.36.8');
    await d.locator('#version-template').selectOption(IDS.template(4));
    await d.locator('#version-default').check();
    await shot(page, S, '07-new-os');
    await d.getByTestId('dialog-ok').click();
    await expect(d).toHaveCount(0);
    expect((await mockState(token)).versions.find((v) => v.version === '1.36')).toMatchObject({ default_os: 'debian-13', template_id: IDS.template(4) });
    // the default one stays, the other one may go
    await selectRow(page, 'versions', 'debian-13 (default)');
    await expect(page.getByTestId('action-remove')).toBeDisabled();
    await selectRow(page, 'versions', 'ovks-node-1.37.4-debian-13');
    await page.getByTestId('action-remove').click();
    // no cluster has it, but a node group does: only the service knows
    await dialog(page, 'version-remove').getByTestId('dialog-ok').click();
    await expect(dialog(page, 'version-remove').getByTestId('dialog-error')).toContainText('A cluster or a node group has this image');
    await dialog(page, 'version-remove').getByTestId('dialog-cancel').click();

    await page.getByTestId('action-new').click();
    await d.locator('#version-version').fill('1.36');
    await d.locator('#version-os').fill('ubuntu-24.04');
    await d.locator('#version-patch').fill('1.36.8');
    await d.locator('#version-template').selectOption(IDS.template(5));
    await d.getByTestId('dialog-ok').click();
    await selectRow(page, 'versions', 'ubuntu-24.04');
    await page.getByTestId('action-remove').click();
    await dialog(page, 'version-remove').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('list-versions')).not.toContainText('ubuntu-24.04');
    expect((await mockState(token)).versions.find((v) => v.version === '1.36')!.images).toHaveLength(2);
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
