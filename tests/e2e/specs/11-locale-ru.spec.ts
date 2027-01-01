import { IDS } from '@k8s-ui/mock-backend';
import { dialog, expect, selectByText, selectRow, shot, test, UI_PATH } from '../helpers/fixtures';

const S = '11-locale-ru';

test.describe('Russian', () => {
  test('pages and dialogs', async ({ page, openApp }) => {
    await openApp('/dashboard', { locale: 'ru_RU' });
    await expect(page.getByTestId('page-title')).toHaveText('Панель');
    await shot(page, S, '01-dashboard');

    await page.getByTestId('k8s-nav').getByRole('link', { name: 'Кластеры' }).click();
    await expect(page.getByTestId('list-clusters')).toContainText('Создаётся');
    await shot(page, S, '02-clusters');
    await selectRow(page, 'clusters', 'staging');
    await page.getByTestId('action-remove').click();
    await expect(dialog(page, 'cluster-remove')).toContainText('Для подтверждения введите staging:');
    await shot(page, S, '03-remove');
    await dialog(page, 'cluster-remove').getByTestId('dialog-cancel').click();
    await selectRow(page, 'clusters', 'prod');
    await page.getByTestId('action-kubeconfig').click();
    await shot(page, S, '04-kubeconfig');
    await dialog(page, 'kubeconfig').getByTestId('dialog-cancel').click();

    await page.getByTestId('link-prod').click();
    await expect(page.getByTestId('issue-NodeIdentityRejected')).toContainText('Сервис не признал ВМ узлом');
    // the kind of a message is only for screen readers
    await expect(page.getByTestId('issue-NodeIdentityRejected')).toContainText('Предупреждение:');
    await expect(page.locator('body')).not.toContainText(/(Warning|Info|Danger|Success) alert/);
    await shot(page, S, '05-general');
    await page.getByTestId('tab-node-groups').click();
    await expect(page.getByTestId('list-node-groups')).toContainText('Не хватает узлов');
    await shot(page, S, '06-node-groups');
    await page.getByTestId('group-new').click();
    await shot(page, S, '07-node-group-dialog');
    await dialog(page, 'group').getByTestId('dialog-cancel').click();

    await page.getByTestId('k8s-nav').getByRole('link', { name: 'Версии Kubernetes' }).click();
    await expect(page.getByTestId('list-versions')).toContainText('Устарела');
    await shot(page, S, '08-versions');
    await page.getByTestId('k8s-nav').getByRole('link', { name: 'О сервисе' }).click();
    await expect(page.getByTestId('controller-state')).toContainText('Исправен');
    await shot(page, S, '09-service-info');
  });

  test('the progress of a creation', async ({ page, openApp }) => {
    await openApp(`/clusters/${IDS.cluster(4)}/general`, { locale: 'ru_RU' });
    await expect(page.getByTestId('step-ControlPlaneInit')).toContainText('идёт, 39 мин');
    await shot(page, S, '10-creating');
  });

  test('the wizard', async ({ page, openApp }) => {
    await openApp('/clusters', { locale: 'ru_RU' });
    await page.getByTestId('action-new').click();
    await page.locator('#wiz-name').fill('web');
    const next = page.getByRole('button', { name: 'Далее', exact: true });
    await shot(page, S, '11-wizard-details');
    await next.click();
    await selectByText(page.locator('#wiz-vnic'), 'k8s-nodes (k8s-nodes)');
    await page.locator('#wiz-subnet-k8s-nodes-v4').check();
    await shot(page, S, '12-wizard-network');
    await next.click();
    await shot(page, S, '13-wizard-control-plane');
    await next.click();
    await next.click();
    await shot(page, S, '14-wizard-review');
  });

  test('the login form', async ({ page }) => {
    await page.goto(`${UI_PATH}?noanim=1&locale=ru_RU`);
    await expect(page.getByTestId('login-submit')).toHaveText('Войти');
    await shot(page, S, '15-login');
  });
});
