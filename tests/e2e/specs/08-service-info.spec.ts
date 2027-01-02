import { expect, shot, test } from '../helpers/fixtures';
import { injectFault, newSession } from '../helpers/mock';

const S = '08-service-info';

test.describe('Service info', () => {
  test('the service, what it needs, the UI', async ({ page, openApp }) => {
    await openApp('/service');
    await expect(page.getByTestId('controller-state')).toContainText('Healthy');
    await expect(page.getByTestId('dependency-autoscaling')).toContainText('available (version 2.1.1, 2.1.1 or later needed)');
    await expect(page.getByTestId('service-ui')).toContainText('0.1.0-test');
    await expect(page.getByTestId('engine-state')).toContainText('available');
    await expect(page.getByTestId('provider-state')).toContainText('available');
    await shot(page, S, '01-service-info');
  });

  test('an old ovirt-autoscaling', async ({ page, openApp }) => {
    await openApp('/service', { scenario: 'old-autoscaling' });
    await expect(page.getByTestId('service-blocked')).toContainText('autoscaling 2.0.0 is too old');
    await expect(page.getByTestId('dependency-autoscaling')).toContainText('too old');
    await shot(page, S, '02-old-autoscaling');
  });

  test('ovirt-provider-ovn and the engine do not answer', async ({ page, openApp }) => {
    const token = await newSession('unavailable');
    await injectFault(token, 'provider:createToken', 503, 'Service Unavailable', 5);
    await injectFault(token, 'engine:listTemplates', 403, 'Forbidden', 5);
    await openApp('/service', { token });
    await expect(page.getByTestId('controller-state')).toContainText('Not healthyNothing changes in the clusters now');
    await expect(page.getByTestId('dependency-provider-ovn')).toContainText('connection refused');
    await expect(page.getByTestId('provider-state')).toContainText('not available: The ovirt-provider-ovn answered 503');
    await expect(page.getByTestId('engine-state')).toContainText('the engine did not give: templates');
    await shot(page, S, '03-unavailable');
  });
});
