import { IDS } from '@k8s-ui/mock-backend';
import { expect, shot, test } from '../helpers/fixtures';

const S = '12-load-balancers';
const at = (n: number, tab = 'load-balancers') => `/clusters/${IDS.cluster(n)}/${tab}`;
const scenario = 'load-balancers' as const;

test.describe('Application load balancers', () => {
  test('what a load balancer serves, and what it does not', async ({ page, openApp }) => {
    await openApp(at(1), { scenario });
    await expect(page.getByTestId('tab-load-balancers')).toContainText('Load balancers (2)');
    const edge = page.getByTestId('balancer-edge');
    await expect(edge).toContainText('203.0.113.40');
    await expect(edge.getByTestId('balancer-problem')).toHaveCount(3);
    await expect(edge).toContainText('There is no Secret old-tls');
    const listeners = edge.getByRole('grid', { name: 'Listeners' });
    await expect(listeners.getByRole('row').filter({ hasText: 'partners' })).toContainText('expires in 9 d');
    await expect(listeners.getByRole('row').filter({ hasText: 'wildcard-tls' })).not.toContainText('expires');
    const rules = edge.getByRole('grid', { name: 'Where requests go' }).getByRole('row');
    await expect(rules).toHaveCount(7);
    await expect(rules.nth(2)).toContainText('shop/api:8080 — 90%');
    await expect(rules.nth(2)).toContainText('shop/api-next:8080 — 10%');
    await expect(rules.nth(4)).toContainText('is answered with 500');
    await expect(rules.nth(6)).toContainText('redirect to https://{host}{path}');
    await expect(edge.getByRole('grid', { name: 'Services' }).getByRole('row').filter({ hasText: 'api-next' })).toContainText('connection refused');
    const portal = page.getByTestId('balancer-portal');
    await expect(portal).toContainText('Being set up');
    await expect(portal).toContainText('Internal');
    await expect(edge.getByTestId('balancer-allowed')).toContainText('any');
    await expect(portal.getByTestId('balancer-allowed')).toContainText('10.0.0.0/8, 192.168.8.0/24');
    await expect(portal).toContainText('No HTTPRoute names this Gateway yet');
    await shot(page, S, '01-list');
    await page.getByTestId('balancer-example').click();
    await expect(page.getByRole('dialog')).toContainText('gatewayClassName: ovirt-alb');
    await shot(page, S, '02-example');
  });

  test('without any: how to get one', async ({ page, openApp }) => {
    await openApp(at(2), { scenario });
    await expect(page.getByTestId('balancers-empty')).toContainText('gatewayClassName: ovirt-alb');
    await shot(page, S, '03-empty');
  });

  test('in Russian', async ({ page, openApp }) => {
    await openApp(at(1), { scenario, locale: 'ru_RU' });
    await expect(page.getByTestId('balancer-edge')).toContainText('Куда идут запросы');
    await shot(page, S, '04-russian');
  });

  test('the service that makes them is among the others', async ({ page, openApp }) => {
    await openApp('/service', { scenario });
    await expect(page.getByTestId('dependency-loadbalancing')).toContainText('available');
  });

  test('no tab when the service makes none', async ({ page, openApp }) => {
    await openApp(at(1));
    await expect(page.getByTestId('page-title')).toHaveText('prod');
    await expect(page.getByTestId('tab-load-balancers')).toHaveCount(0);
    await expect(page.getByTestId('tab-content-general')).toBeVisible();
  });
});
