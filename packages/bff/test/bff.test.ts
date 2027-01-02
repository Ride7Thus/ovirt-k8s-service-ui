import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { EngineCatalog, ProviderCatalog } from '@k8s-ui/shared';
import { buildMock, IDS, KUBECONFIG_SECRET } from '../../mock-backend/src';
import { buildApp, describeError, upstreamPath } from '../src/app';
import { loadConfig } from '../src/config';

let mock: FastifyInstance;
let bff: FastifyInstance;
let addr: string;
let env: Record<string, string>;

const session = async () => (await mock.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario: 'default' } })).json().token as string;
const fault = (token: string, op: string, status: number, times = 1) => mock.inject({ method: 'POST', url: `/__mock/sessions/${token}/faults`, payload: { op, status, message: 'Injected', times } });
const get = (url: string, token?: string, app = bff) => app.inject({ method: 'GET', url, headers: token ? { 'x-auth-token': token } : {} });

beforeAll(async () => {
  mock = buildMock();
  addr = await mock.listen({ port: 0, host: '127.0.0.1' });
  env = { OVKS_URL: `${addr}/ovks`, ENGINE_URL: `${addr}/engine/ovirt-engine`, PROVIDER_KEYSTONE_URL: `${addr}/provider/keystone/v2.0`, LOG_LEVEL: 'silent' };
  bff = buildApp(loadConfig(env));
});
afterAll(async () => {
  await bff.close();
  await mock.close();
});

describe('the proxy', () => {
  it('passes the token, bodies and query strings', async () => {
    const token = await session();
    expect((await get('/api/ovks/v1/clusters', token)).json()).toHaveLength(6);
    expect((await get(`/api/ovks/v1/clusters/${IDS.cluster(1)}/events?limit=2`, token)).json()).toHaveLength(2);
    const patched = await bff.inject({
      method: 'PATCH',
      url: `/api/ovks/v1/clusters/${IDS.cluster(2)}`,
      headers: { 'x-auth-token': token, 'content-type': 'application/json' },
      payload: JSON.stringify({ tags: { a: 'b' } }),
    });
    expect(patched.json().tags).toEqual({ a: 'b' });
  });

  it('passes the errors of the service', async () => {
    const r = await get('/api/ovks/v1/clusters');
    expect(r.statusCode).toBe(401);
    expect(r.json().detail).toBeTruthy();
  });

  it('lets nothing be kept', async () => {
    expect((await get('/api/ovks/v1/clusters', await session())).headers['cache-control']).toBe('no-store');
    expect((await get('/api/engine/catalog', await session())).headers['cache-control']).toBe('no-store');
  });

  it('has /v1 only: not the paths for the nodes and the hooks', async () => {
    for (const p of ['/node/v1/bootstrap', '/hooks/autoscaling', '/healthz', '/metrics', '/v1/../node/v1/bootstrap', '/v1/%2e%2e/metrics', '/v1/x%2f..%2f..%2fmetrics', '/v1//metrics', '/v1\\..\\metrics'])
      expect(upstreamPath(`/api/ovks${p}`), p).toBeNull();
    expect(upstreamPath('/api/ovks/v1/clusters?limit=1')).toBe('/v1/clusters?limit=1');
    expect((await get('/api/ovks/node/v1/bootstrap', await session())).statusCode).toBe(404);
  });

  it('answers 502 and tells the address when the service is down', async () => {
    const down = buildApp(loadConfig({ OVKS_URL: 'http://127.0.0.1:1', LOG_LEVEL: 'silent' }));
    const r = await get('/api/ovks/v1/clusters', 'tok', down);
    await down.close();
    expect(r.statusCode).toBe(502);
    expect(r.json().detail).toMatch(/^ovirt-k8s-service is not reachable at http:\/\/127\.0\.0\.1:1: .*ECONNREFUSED/);
  });

  it('writes neither a kubeconfig nor the token to its log', async () => {
    let log = '';
    const loud = buildApp({ ...loadConfig(env), logLevel: 'trace' }, { write: (line) => void (log += line) });
    const token = await session();
    const r = await loud.inject({ method: 'POST', url: `/api/ovks/v1/clusters/${IDS.cluster(1)}/kubeconfig`, headers: { 'x-auth-token': token, 'content-type': 'application/json' }, payload: '{}' });
    await loud.close();
    expect(r.json().kubeconfig).toContain(KUBECONFIG_SECRET);
    expect(log).toContain('/kubeconfig');
    expect(log).not.toContain(KUBECONFIG_SECRET);
    expect(log).not.toContain(token);
  });
});

describe('the catalogs', () => {
  it('joins the lists of the engine', async () => {
    const c = (await get('/api/engine/catalog', await session())).json() as EngineCatalog;
    expect(c.unavailable).toEqual([]);
    expect(c.clusters.map((x) => x.name)).toEqual(['Default', 'Edge']);
    expect(c.vnicProfiles.find((x) => x.name === 'k8s-nodes-limited')).toMatchObject({ network: 'k8s-nodes', dataCenter: 'Default' });
    expect(c.vnicProfiles.filter((x) => x.managed).map((x) => x.name)).toEqual(['asg-ovks-1f0c2b7a-control-plane-nic1']);
    // without Blank
    expect(c.templates).toHaveLength(7);
    expect(c.templates.find((x) => x.name === 'web-template')).toMatchObject({ version: '2', cluster: 'Edge', status: 'ok' });
  });

  it('names the lists the engine refused; all of them are an error', async () => {
    const token = await session();
    await fault(token, 'engine:listTemplates', 403);
    expect((await get('/api/engine/catalog', token)).json()).toMatchObject({ unavailable: ['templates'], templates: [] });
    const other = await session();
    for (const op of ['listClusters', 'listVnicProfiles', 'listTemplates']) await fault(other, `engine:${op}`, 503);
    const r = await get('/api/engine/catalog', other);
    expect(r.statusCode).toBe(502);
    expect(r.json().detail).toMatch(/^The engine answered 503 for /);
  });

  it('keeps the profiles when only the names of the networks are missing', async () => {
    const token = await session();
    await fault(token, 'engine:listNetworks', 403);
    expect((await get('/api/engine/catalog', token)).json().unavailable).toEqual(['vnicProfiles']);
  });

  it('tells which routers lead out of a subnet', async () => {
    const c = (await get('/api/provider/catalog', await session())).json() as ProviderCatalog;
    expect(c.networks.filter((n) => n.external).map((n) => n.name)).toEqual(['internet', 'office']);
    expect(c.subnets.find((s) => s.name === 'k8s-vip-v4')).toMatchObject({ cidr: '10.0.1.0/24', network: 'k8s-vip', routerIds: [IDS.router(1)] });
    expect(c.subnets.find((s) => s.name === 'isolated-v4')?.routerIds).toEqual([]);
    expect(c.routers.find((r) => r.name === 'r-main')?.externalNetworkId).toBe(IDS.network(6));
    expect(c.routers.find((r) => r.name === 'r-inside')?.externalNetworkId).toBeUndefined();
  });

  it('needs a token and tells what is not configured', async () => {
    expect((await get('/api/engine/catalog')).statusCode).toBe(401);
    const none = buildApp(loadConfig({ LOG_LEVEL: 'silent' }));
    expect((await get('/api/engine/catalog', 'tok', none)).statusCode).toBe(503);
    expect((await get('/api/provider/catalog', 'tok', none)).statusCode).toBe(503);
    expect((await get('/api/capabilities', undefined, none)).json()).toMatchObject({ engine: false, provider: false });
    await none.close();
  });

  it('passes the refusal of the Keystone of the provider', async () => {
    expect((await get('/api/provider/catalog', 'not-a-session')).statusCode).toBe(403);
  });
});

it('describes nested causes', () => {
  const e = new TypeError('fetch failed', { cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) });
  expect(describeError(e)).toBe('fetch failed: UNABLE_TO_VERIFY_LEAF_SIGNATURE unable to verify the first certificate');
});
