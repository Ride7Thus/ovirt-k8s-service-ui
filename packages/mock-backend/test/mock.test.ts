import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Backup, Cluster, ClusterCreate, NodeGroup } from '@k8s-ui/shared';
import { buildMock, IDS, SCENARIOS } from '../src';

let mock: FastifyInstance;
let token: string;

const session = async (scenario = 'default') => (await mock.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario } })).json().token as string;
const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object, t = token) => mock.inject({ method, url: `/ovks/v1${path}`, headers: { 'x-auth-token': t }, payload });
const tick = (n = 1) => Promise.all(Array.from({ length: n }, () => mock.inject({ method: 'POST', url: `/__mock/sessions/${token}/tick`, payload: {} })));
const violations = async () => (await mock.inject({ method: 'GET', url: '/__mock/calls' })).json().violations;

const NEW: ClusterCreate = {
  name: 'new',
  kubernetes_version: '1.37',
  network: { vnic_profile_id: IDS.profile(1), subnet_id: IDS.subnet(1), external_network_id: IDS.network(6) },
};
const GROUP = { name: 'workers', scaling: { min_size: 1, desired_size: 2, max_size: 3 }, cpu: 2, memory_gb: 4, disk_size_gb: 40 };

beforeEach(async () => {
  mock = buildMock();
  token = await session();
});
afterEach(() => mock.close());

describe('mock of ovirt-k8s-service', () => {
  it('needs a token, takes it as Bearer too', async () => {
    expect((await mock.inject({ method: 'GET', url: '/ovks/v1/clusters' })).statusCode).toBe(401);
    expect((await mock.inject({ method: 'GET', url: '/ovks/v1/clusters', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
  });

  it('logs in with POST /v1/tokens', async () => {
    const login = (password: string) => mock.inject({ method: 'POST', url: '/ovks/v1/tokens', payload: { username: 'admin@internal', password } });
    expect((await login('wrong')).statusCode).toBe(401);
    const { token: t } = (await login('secret')).json();
    expect((await call('GET', '/info', undefined, t)).statusCode).toBe(200);
  });

  it('answers every list of every scenario inside the contract', async () => {
    for (const s of SCENARIOS) {
      const t = await session(s);
      for (const path of ['/info', '/kubernetes-versions', '/clusters']) expect((await call('GET', path, undefined, t)).statusCode, `${s} ${path}`).toBe(200);
      for (const c of (await call('GET', '/clusters', undefined, t)).json() as Cluster[])
        for (const sub of ['', '/node-groups', '/nodes', '/events']) expect((await call('GET', `/clusters/${c.id}${sub}`, undefined, t)).statusCode, `${s} ${c.name}${sub}`).toBe(200);
    }
    expect(await violations()).toEqual([]);
  });

  it('has a cluster in every status and a node group that lacks nodes', async () => {
    const clusters = (await call('GET', '/clusters')).json() as Cluster[];
    expect(new Set(clusters.map((c) => c.status))).toEqual(new Set(['CREATING', 'ACTIVE', 'UPDATING', 'FAILED', 'DELETING']));
    const groups = (await call('GET', `/clusters/${IDS.cluster(1)}/node-groups`)).json() as NodeGroup[];
    expect(groups.map((g) => [g.name, g.status, g.nodes_ready])).toEqual([['general', 'ACTIVE', 3], ['db', 'DEGRADED', 1]]);
  });

  it('creates a cluster step by step, then its nodes', async () => {
    const c = (await call('POST', '/clusters', NEW)).json() as Cluster;
    expect(c.status).toBe('CREATING');
    expect((await call('POST', `/clusters/${c.id}/node-groups`, GROUP)).statusCode).toBe(201);
    expect((await call('POST', `/clusters/${c.id}/kubeconfig`, {})).statusCode).toBe(409);
    await tick(10);
    expect((await call('GET', `/clusters/${c.id}`)).json()).toMatchObject({ status: 'ACTIVE', platform_version: '1.37.4' });
    expect((await call('POST', `/clusters/${c.id}/kubeconfig`, { ttl_hours: 1 })).json().expires_at).toBe('2026-12-28T13:00:00Z');
    await tick(5);
    expect((await call('GET', `/clusters/${c.id}`)).json().summary).toEqual({ node_groups: 1, nodes_ready: 3, nodes_desired: 3 });
    expect((await call('DELETE', `/clusters/${c.id}`)).json().status).toBe('DELETING');
    await tick();
    expect((await call('GET', `/clusters/${c.id}`)).statusCode).toBe(404);
    expect(await violations()).toEqual([]);
  });

  it('has node groups of another operating system, and replaces the nodes of an old image', async () => {
    const of = `/clusters/${IDS.cluster(1)}/node-groups`;
    const [general, db] = (await call('GET', of)).json() as NodeGroup[];
    expect([general.os, general.platform_version, general.upgrade_available]).toEqual(['rocky-9', '1.37.3', true]);
    expect([db.os, db.platform_version, db.upgrade_available]).toEqual(['debian-13', '1.37.4', false]);
    expect((await call('POST', of, { ...GROUP, name: 'x', os: 'plan-9' })).json().errors[0]).toMatchObject({ field: 'os' });
    expect((await call('POST', `/node-groups/${general.id}/upgrade`)).json()).toMatchObject({ status: 'UPDATING', platform_version: '1.37.4', upgrade_available: false });
    await tick(12);
    expect((await call('GET', `/node-groups/${general.id}`)).json()).toMatchObject({ status: 'ACTIVE', nodes_ready: 3 });
    const nodes = (await call('GET', `/clusters/${IDS.cluster(1)}/nodes`)).json() as { node_group_id: string; kubelet_version: string }[];
    expect(nodes.filter((n) => n.node_group_id === general.id).map((n) => n.kubelet_version)).toEqual(['v1.37.4', 'v1.37.4', 'v1.37.4']);
    expect(await violations()).toEqual([]);
  });

  it('has room for so many workers with one control plane node', async () => {
    const of = `/clusters/${IDS.cluster(1)}/node-groups`;
    const size = (max_size: number) => ({ min_size: 0, desired_size: 0, max_size });
    const [general] = (await call('GET', of)).json() as NodeGroup[];
    expect((await call('POST', of, { ...GROUP, name: 'x', scaling: size(2) })).json().errors[0]).toMatchObject({ field: 'scaling.max_size' });
    expect((await call('PATCH', `/node-groups/${general.id}`, { scaling: { max_size: 8 } })).statusCode).toBe(422);
    expect((await call('PATCH', `/node-groups/${general.id}`, { scaling: { max_size: 7 } })).statusCode).toBe(200);
    expect((await call('POST', of, { ...GROUP, name: 'x', scaling: size(1) })).statusCode).toBe(422);
    expect(await violations()).toEqual([]);
  });

  it('replaces the control plane, one version at a time', async () => {
    const staging = `/clusters/${IDS.cluster(2)}`;
    expect((await call('GET', staging)).json()).toMatchObject({ kubernetes_version: '1.35', platform_version: '1.35.11', upgrade_available: true });
    const upgrade = (body: object, of = staging) => call('POST', `${of}/upgrade`, body);
    for (const version of ['1.34', '1.37']) expect((await upgrade({ kubernetes_version: version })).json().errors[0].field).toBe('kubernetes_version');
    for (const n of [3, 4, 5, 6]) expect((await upgrade({}, `/clusters/${IDS.cluster(n)}`)).statusCode).toBe(409);
    expect((await upgrade({}, `/clusters/${IDS.cluster(1)}`)).json()).toMatchObject({ status: 'ACTIVE' });
    expect((await upgrade({ kubernetes_version: '1.36' })).json()).toMatchObject({ status: 'UPDATING', platform_version: '1.36.8', upgrade_available: false });
    // the image is broken
    expect((await upgrade({})).statusCode).toBe(409);
    expect((await call('PUT', '/kubernetes-versions/1.36/images/rocky-9', { patch: '1.36.7', template_id: IDS.template(7) })).statusCode).toBe(200);
    expect((await call('GET', staging)).json()).toMatchObject({ upgrade_available: true });
    expect((await upgrade({ kubernetes_version: '1.37' })).statusCode).toBe(409);
    expect((await upgrade({})).json()).toMatchObject({ status: 'UPDATING', platform_version: '1.36.7' });
    const [workers] = (await call('GET', `${staging}/node-groups`)).json() as NodeGroup[];
    expect((await call('POST', `/node-groups/${workers.id}/upgrade`)).statusCode).toBe(409);
    await tick(4);
    expect((await call('GET', staging)).json()).toMatchObject({ status: 'ACTIVE', status_reason: null });
    const nodes = (await call('GET', `${staging}/nodes`)).json() as { role: string; kubelet_version: string }[];
    expect(nodes.filter((n) => n.role === 'control-plane').map((n) => n.kubelet_version)).toEqual(['v1.36.7']);
    expect((await call('GET', `/node-groups/${workers.id}`)).json()).toMatchObject({ kubernetes_version: '1.35', upgrade_available: true });
    expect(await violations()).toEqual([]);
  });

  it('makes backups and goes back to one', async () => {
    const at = (n: number) => `/clusters/${IDS.cluster(n)}`;
    const list = async (n: number) => (await call('GET', `${at(n)}/backups`)).json() as Backup[];
    const restore = (n: number, backup: number) => call('POST', `${at(n)}/restore`, { backup_id: IDS.backup(backup) });
    expect((await list(1)).map((b) => b.id)).toEqual([5, 4, 3, 2, 1].map(IDS.backup));

    const made = await call('POST', `${at(1)}/backups`);
    expect([made.statusCode, made.json().status, made.json().user]).toEqual([202, 'CREATING', 'admin@internal']);
    // the one that is being made is enough
    expect((await call('POST', `${at(1)}/backups`)).json().id).toBe(made.json().id);
    for (const n of [3, 4, 5, 6]) expect((await call('POST', `${at(n)}/backups`)).statusCode).toBe(409);
    await tick();
    expect((await list(1))[0]).toMatchObject({ id: made.json().id, status: 'AVAILABLE' });
    expect((await call('DELETE', `${at(1)}/backups/${made.json().id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `${at(1)}/backups/${made.json().id}`)).statusCode).toBe(404);

    // a backup of another cluster; one that is older than the node groups
    expect((await restore(1, 6)).json().errors[0].field).toBe('backup_id');
    expect((await restore(1, 1)).json().detail).toContain('general, db');
    // the way back from an upgrade
    await call('POST', `${at(2)}/upgrade`, { kubernetes_version: '1.36' });
    await tick(4);
    expect((await call('GET', at(2))).json()).toMatchObject({
      status: 'ACTIVE', platform_version: '1.36.8',
      // the backup before the upgrade was made; the floating IP is still gone
      health: { issues: [{ code: 'FloatingIPMissing' }] },
    });
    expect((await restore(2, 6)).json()).toMatchObject({ status: 'UPDATING', platform_version: '1.35.11' });
    expect((await call('DELETE', `${at(2)}/backups/${IDS.backup(6)}`)).statusCode).toBe(409);
    await tick(4);
    expect((await call('GET', at(2))).json()).toMatchObject({ status: 'ACTIVE', kubernetes_version: '1.35' });
    expect((await list(2))[0]).toMatchObject({ reason: 'restore', platform_version: '1.36.8' });
    expect(await violations()).toEqual([]);
  });

  it('sets the size of a node group with autoscaling itself', async () => {
    const [workers] = (await call('GET', `/clusters/${IDS.cluster(2)}/node-groups`)).json() as NodeGroup[];
    const patch = async (body: object) => (await call('PATCH', `/node-groups/${workers.id}`, body)).json();
    expect(workers).toMatchObject({ autoscaling: true, scaling: { min_size: 1, desired_size: 2, max_size: 4 } });
    expect((await patch({ scaling: { desired_size: 3 } })).errors[0].field).toBe('scaling.desired_size');
    expect((await patch({ scaling: { max_size: 1 } })).scaling).toEqual({ min_size: 1, desired_size: 1, max_size: 1 });
    expect(await patch({ autoscaling: false, scaling: { max_size: 5, desired_size: 4 } })).toMatchObject({ autoscaling: false, scaling: { desired_size: 4 } });
    expect(await violations()).toEqual([]);
  });

  it('refuses a network the nodes could not use, by the field', async () => {
    const refused = async (network: Partial<ClusterCreate['network']>) => (await call('POST', '/clusters', { ...NEW, network: { ...NEW.network, ...network } })).json().errors[0];
    expect(await refused({ vnic_profile_id: IDS.profile(3) })).toMatchObject({ field: 'network.vnic_profile_id' });
    expect(await refused({ subnet_id: IDS.subnet(4), vnic_profile_id: IDS.profile(4) })).toEqual({ field: 'network.subnet_id', message: 'has no router' });
    expect(await refused({ external_network_id: IDS.network(7) })).toMatchObject({ field: 'network.external_network_id' });
    expect(await refused({ vip_subnet_id: IDS.subnet(3) })).toMatchObject({ field: 'network.vip_subnet_id' });
    expect(await refused({ pod_cidr: '10.0.0.0/16' })).toMatchObject({ field: 'network.pod_cidr' });
  });

  it('keeps names unique and protected clusters in place', async () => {
    expect((await call('POST', '/clusters', { ...NEW, name: 'prod' })).statusCode).toBe(409);
    expect((await call('DELETE', `/clusters/${IDS.cluster(1)}`)).statusCode).toBe(409);
    await call('PATCH', `/clusters/${IDS.cluster(1)}`, { deletion_protection: false });
    expect((await call('DELETE', `/clusters/${IDS.cluster(1)}`)).statusCode).toBe(202);
    // one with persistent volumes
    expect((await call('DELETE', `/clusters/${IDS.cluster(3)}`)).statusCode).toBe(409);
    expect((await call('DELETE', `/clusters/${IDS.cluster(3)}?delete_volumes=true`)).statusCode).toBe(202);
  });

  it('creates nothing with an old ovirt-autoscaling', async () => {
    const t = await session('old-autoscaling');
    const r = await call('POST', '/clusters', NEW, t);
    expect(r.statusCode).toBe(502);
    expect(r.json().detail).toContain('2.1.1 or later');
  });

  it('keeps a version clusters have', async () => {
    const image = (n: number, patch = '1.38.0') => ({ patch, template_id: IDS.template(n) });
    expect((await call('DELETE', '/kubernetes-versions/1.35')).statusCode).toBe(409);
    expect((await call('POST', '/kubernetes-versions', { version: '1.38', os: 'rocky-9', ...image(6) })).json().errors[0].field).toBe('template_id');
    expect((await call('POST', '/kubernetes-versions', { version: '1.39', os: 'rocky-9', ...image(4, '1.39.0') })).json().errors[0].field).toBe('version');
    expect((await call('POST', '/kubernetes-versions', { version: '1.38', os: 'rocky-9', ...image(4) })).statusCode).toBe(201);
    expect((await call('DELETE', '/kubernetes-versions/1.38')).statusCode).toBe(204);
  });

  it('has an image of each operating system', async () => {
    const image = { patch: '1.36.9', template_id: IDS.template(7) };
    expect((await call('PATCH', '/kubernetes-versions/1.36', { default_os: 'debian-13' })).json().errors[0].field).toBe('default_os');
    const added = await call('PUT', '/kubernetes-versions/1.36/images/debian-13', image);
    expect(added.json()).toMatchObject({ patch: '1.36.8', default_os: 'rocky-9', images: [{ os: 'debian-13', ...image }, { os: 'rocky-9' }] });
    expect((await call('PATCH', '/kubernetes-versions/1.36', { default_os: 'debian-13' })).json()).toMatchObject(image);
    expect((await call('DELETE', '/kubernetes-versions/1.36/images/debian-13')).statusCode).toBe(409);
    expect((await call('POST', '/clusters', { ...NEW, name: 'other-os', kubernetes_version: '1.36', os: 'ubuntu-24.04' })).json().errors[0].field).toBe('os');
    expect((await call('PATCH', '/kubernetes-versions/1.36', { default_os: 'rocky-9' })).statusCode).toBe(200);
    expect((await call('DELETE', '/kubernetes-versions/1.36/images/debian-13')).statusCode).toBe(204);
    expect((await call('DELETE', '/kubernetes-versions/1.36/images/debian-13')).statusCode).toBe(404);
  });

  it('refuses requests outside the contract and notes them', async () => {
    expect((await call('POST', '/clusters', { ...NEW, size: 'big' })).statusCode).toBe(422);
    expect(await violations()).toHaveLength(1);
  });

  it('injects faults', async () => {
    await mock.inject({ method: 'POST', url: `/__mock/sessions/${token}/faults`, payload: { op: 'ovks:listClusters', status: 502, message: 'gone' } });
    expect((await call('GET', '/clusters')).json()).toEqual({ detail: 'gone' });
    expect((await call('GET', '/clusters')).statusCode).toBe(200);
  });
});
