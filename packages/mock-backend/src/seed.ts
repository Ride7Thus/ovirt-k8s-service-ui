// What a session starts with. `default` has a cluster in every status, with
// problems and without, a DEGRADED node group and a node of every kind.
import type { Backup, Cluster, ClusterStep, HealthIssue, LoadBalancer, Node, NodeGroup } from '@k8s-ui/shared';
import { NOW, STEPS, nameOf, withDefault, type BackupRow, type Session, type ClusterRow } from './state';

export const SCENARIOS = ['default', 'empty', 'no-versions', 'old-autoscaling', 'unavailable', 'load-balancers'] as const;
export type Scenario = (typeof SCENARIOS)[number];

/** Seconds before NOW. */
const ago = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString().replace('.000Z', 'Z');
const DAY = 24 * 60;

/** Ids of the seed: the kind and the number are in them. */
const uuid = (kind: number, n: number) => `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const IDS = {
  template: (n: number) => uuid(1, n),
  ovirtCluster: (n: number) => uuid(2, n),
  engineNetwork: (n: number) => uuid(3, n),
  profile: (n: number) => uuid(4, n),
  network: (n: number) => uuid(5, n),
  subnet: (n: number) => uuid(6, n),
  router: (n: number) => uuid(7, n),
  cluster: (n: number) => uuid(8, n),
  group: (n: number) => uuid(9, n),
  vm: (n: number) => uuid(10, n),
  other: (n: number) => uuid(11, n),
  backup: (n: number) => uuid(12, n),
};

const CA = Buffer.from('-----BEGIN CERTIFICATE-----\nMIIBmockCertificateOfTheClusterNotARealOne\n-----END CERTIFICATE-----\n').toString('base64');
const SSH_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f admin@example';

function engineAndProvider(s: Session) {
  s.engine.clusters.push({ id: IDS.ovirtCluster(1), name: 'Default' }, { id: IDS.ovirtCluster(2), name: 'Edge' });
  const nets = ['k8s-nodes', 'k8s-vip', 'lab', 'isolated', 'inside', 'ovirtmgmt'];
  nets.forEach((name, i) => {
    s.engine.networks.push({ id: IDS.engineNetwork(i + 1), name });
    s.engine.vnicProfiles.push({ id: IDS.profile(i + 1), name, network: name });
  });
  s.engine.vnicProfiles.push({ id: IDS.profile(9), name: 'k8s-nodes-limited', network: 'k8s-nodes' });
  s.engine.vnicProfiles.push({ id: IDS.profile(10), name: 'asg-ovks-1f0c2b7a-control-plane-nic1', network: 'k8s-nodes', description: 'managed by ovirt-autoscaling, group 0b6ad35c-5a38-455e-9d03-6b8360d9d478' });
  s.engine.templates.push(
    { id: IDS.template(1), name: 'ovks-node-1.37.4-rocky-9-4f88f420', cluster: 'Default', status: 'ok' },
    { id: IDS.template(2), name: 'ovks-node-1.36.8-rocky-9-91c2ab07', cluster: 'Default', status: 'ok' },
    { id: IDS.template(3), name: 'ovks-node-1.35.12-rocky-9-0b7de511', cluster: 'Default', status: 'ok' },
    { id: IDS.template(4), name: 'ovks-node-1.38.0-rocky-9-77ad0e92', cluster: 'Default', status: 'ok' },
    { id: IDS.template(5), name: 'web-template', cluster: 'Edge', status: 'ok', versionNumber: 2 },
    { id: IDS.template(6), name: 'being-made', cluster: 'Edge', status: 'locked' },
    { id: IDS.template(7), name: 'ovks-node-1.37.4-debian-13-c0a81e35', cluster: 'Default', status: 'ok' },
  );
  const p = s.provider;
  p.networks.push(
    { id: IDS.network(1), name: 'k8s-nodes' },
    { id: IDS.network(2), name: 'k8s-vip' },
    { id: IDS.network(3), name: 'lab' },
    { id: IDS.network(4), name: 'isolated' },
    { id: IDS.network(5), name: 'inside' },
    { id: IDS.network(6), name: 'internet', physical: 'public' },
    { id: IDS.network(7), name: 'office', physical: 'office' },
  );
  const subnet = (n: number, name: string, network: number, cidr: string) => p.subnets.push({ id: IDS.subnet(n), name, network_id: IDS.network(network), cidr });
  subnet(1, 'k8s-nodes-v4', 1, '10.0.0.0/24');
  subnet(2, 'k8s-vip-v4', 2, '10.0.1.0/24');
  subnet(3, 'lab-v4', 3, '172.16.5.0/24');
  subnet(4, 'isolated-v4', 4, '10.0.9.0/24');
  subnet(5, 'inside-v4', 5, '10.0.8.0/24');
  subnet(6, 'internet-v4', 6, '203.0.113.0/24');
  subnet(7, 'office-v4', 7, '198.51.100.0/24');
  p.routers.push(
    { id: IDS.router(1), name: 'r-main', external: IDS.network(6), subnets: [IDS.subnet(1), IDS.subnet(2)] },
    { id: IDS.router(2), name: 'r-lab', external: IDS.network(7), subnets: [IDS.subnet(3)] },
    { id: IDS.router(3), name: 'r-inside', subnets: [IDS.subnet(5)] },
  );
}

/** The steps up to one that runs or has failed; all of them without it. */
function progress(created: number, at?: { step: ClusterStep['step']; state: 'Running' | 'Failed'; message: string | null; ended?: number }): ClusterStep[] {
  const stop = at ? STEPS.indexOf(at.step) : STEPS.length;
  return STEPS.map((step, i) => {
    const started = ago(created - i * 0.5);
    if (i < stop) return { step, state: step === 'ControlPlaneJoin' ? 'Skipped' : 'Done', started_at: started, finished_at: ago(created - i * 0.5 - 0.4), message: null };
    if (i === stop) return { step, state: at!.state, started_at: started, finished_at: at!.ended === undefined ? null : ago(at!.ended), message: at!.message };
    return { step, state: 'Pending', started_at: null, finished_at: null, message: null };
  });
}

function addCluster(s: Session, n: number, name: string, status: Cluster['status'], created: number, o: Partial<Cluster & { template_id: string }> = {}) {
  const version = o.kubernetes_version ?? '1.37';
  const c: ClusterRow = {
    id: IDS.cluster(n),
    name,
    status,
    status_reason: null,
    kubernetes_version: version,
    os: 'rocky-9',
    platform_version: s.versions.get(version)?.patch ?? null,
    endpoint: `https://203.0.113.${10 + n}:6443`,
    internal_endpoint: name === 'staging' ? null : `https://${name}-api.ovks.internal:6443`,
    certificate_authority_data: CA,
    control_plane: { replicas: 1, cpu: 2, memory_gb: 4, disk_size_gb: 40 },
    network: {
      vnic_profile_id: IDS.profile(1),
      subnet_id: IDS.subnet(1),
      vip_subnet_id: null,
      external_network_id: IDS.network(6),
      pod_cidr: '10.244.0.0/16',
      service_cidr: '10.96.0.0/12',
    },
    ovirt_cluster_id: null,
    ssh_authorized_keys: [],
    deletion_protection: false,
    tags: {},
    health: { issues: [] },
    progress: progress(created),
    resources: {
      autoscaling_group_id: IDS.other(n * 10 + 1),
      autoscaling_group_name: nameOf(IDS.cluster(n), 'control-plane'),
      load_balancer_id: IDS.other(n * 10 + 2),
      load_balancer_name: nameOf(IDS.cluster(n), 'api'),
      floating_ip_id: IDS.other(n * 10 + 3),
      data_disk_id: IDS.other(n * 10 + 4),
      data_disk_name: nameOf(IDS.cluster(n), 'data'),
    },
    template_id: s.versions.get(version)?.template_id ?? null,
    created_at: ago(created),
    updated_at: ago(Math.max(created - 10, 1)),
    ...o,
  };
  s.clusters.set(c.id, c);
  s.event(c.id, 'ClusterCreated', 'The creation of the cluster was asked for', { user: true, time: c.created_at });
  return c;
}

function addGroup(s: Session, n: number, cluster: { id: string; kubernetes_version: string; os: string }, name: string, created: number, scaling: [number, number, number], o: Partial<NodeGroup & { template_id: string }> = {}) {
  const image = s.imageOf(cluster, o.os ?? cluster.os)!;
  const g = {
    id: IDS.group(n),
    cluster_id: cluster.id,
    name,
    os: image.os,
    kubernetes_version: cluster.kubernetes_version,
    platform_version: image.patch,
    template_id: image.template_id,
    status: 'ACTIVE' as const,
    status_reason: null,
    scaling: { min_size: scaling[0], desired_size: scaling[1], max_size: scaling[2] },
    autoscaling: false,
    cpu: 4,
    memory_gb: 8,
    disk_size_gb: 60,
    labels: {},
    taints: [],
    ovirt_cluster_id: null,
    vnic_profile_id: null,
    autoscaling_group_id: IDS.other(500 + n),
    autoscaling_group_name: nameOf(cluster.id, `ng-${name}`),
    created_at: ago(created),
    updated_at: ago(created),
    ...o,
  };
  s.groups.set(g.id, g);
  s.event(cluster.id, 'NodeGroupCreated', `The creation of the node group ${name} was asked for`, { user: true, resource: g.id, time: g.created_at });
  return g;
}

function clusters(s: Session) {
  let vm = 0;
  type C = ReturnType<typeof addCluster>;
  type G = ReturnType<typeof addGroup> | null;
  const node = (c: C, g: G, created: number, o: Partial<Node> = {}) => {
    const n = ++vm;
    return s.addNode(c, g, { vm_id: IDS.vm(n), name: `ovks-${c.name}-${g?.name ?? 'cp'}-${(0xa3f100 + n * 37).toString(16)}`, internal_ip: `10.0.0.${20 + n}`, created_at: ago(created), ...o });
  };
  const backup = (c: C, n: number, created: number, reason: Backup['reason'], o: Partial<BackupRow> = {}) =>
    s.backups.push({
      id: IDS.backup(n),
      cluster_id: c.id,
      status: 'AVAILABLE',
      status_reason: null,
      reason,
      kubernetes_version: c.kubernetes_version,
      platform_version: c.platform_version!,
      template_id: c.template_id!,
      size_bytes: 3_145_728 + n * 262_144,
      user: null,
      created_at: ago(created),
      finished_at: ago(created),
      ...o,
    });
  const starting: Partial<Node> = { kubernetes_ready: false, kubelet_version: null, lifecycle_state: 'Pending:Wait' };
  const issue = (code: HealthIssue['code'], message: string, ...resource_ids: string[]): HealthIssue => ({ code, message, resource_ids });

  const prod = addCluster(s, 1, 'prod', 'ACTIVE', 21 * DAY, {
    deletion_protection: true,
    tags: { env: 'production', owner: 'platform' },
    ssh_authorized_keys: [SSH_KEY],
    network: { vnic_profile_id: IDS.profile(1), subnet_id: IDS.subnet(1), vip_subnet_id: IDS.subnet(2), external_network_id: IDS.network(6), pod_cidr: '10.244.0.0/16', service_cidr: '10.96.0.0/12' },
    control_plane: { replicas: 1, cpu: 4, memory_gb: 8, disk_size_gb: 60 },
    ovirt_cluster_id: IDS.ovirtCluster(1),
  });
  s.event(prod.id, 'ClusterActive', 'The cluster is ready to use', { time: ago(21 * DAY - 12) });
  const general = addGroup(s, 1, prod, 'general', 21 * DAY - 15, [2, 3, 6], {
    labels: { pool: 'general' },
    // made before the catalog got the image of 1.37.4
    platform_version: '1.37.3',
    template_id: IDS.template(9),
  });
  const db = addGroup(s, 2, prod, 'db', 9 * DAY, [1, 2, 3], {
    status: 'DEGRADED',
    status_reason: 'Only 1 of 2 nodes are ready',
    os: 'debian-13',
    cpu: 8,
    memory_gb: 32,
    disk_size_gb: 200,
    labels: { pool: 'db', 'topology.kubernetes.io/zone': 'rack-a' },
    taints: [{ key: 'dedicated', value: 'db', effect: 'NoSchedule' }],
    vnic_profile_id: IDS.profile(9),
  });
  node(prod, null, 21 * DAY - 2);
  for (let i = 0; i < 3; i++) node(prod, general, 21 * DAY - 16 - i);
  node(prod, db, 9 * DAY - 3);
  const rejected = node(prod, db, 38, { ...starting, bootstrap_state: 'Rejected', bootstrap_message: 'The configuration of the node was asked for with two different keys' });
  prod.health.issues = [
    issue('NodeIdentityRejected', `The configuration of the node ${rejected.name} was asked for with two different keys. Someone else may have the token of the VM`, rejected.vm_id),
    issue('LoadBalancerError', 'ovirt-provider-ovn reports the load balancer as DEGRADED', prod.resources.load_balancer_id!),
  ];
  s.event(prod.id, 'NodeIdentityRejected', prod.health.issues[0].message, { warning: true, resource: rejected.vm_id, time: ago(37) });
  s.event(prod.id, 'NodeGroupDegraded', 'db: Only 1 of 2 nodes are ready', { warning: true, time: ago(8) });
  s.event(prod.id, 'KubeconfigIssued', 'A kubeconfig was issued, valid until 2026-12-29T10:30:00Z', { user: true, time: ago(90) });

  // before its upgrade
  backup(prod, 1, 2 * DAY, 'upgrade', { kubernetes_version: '1.36', platform_version: '1.36.8', template_id: IDS.template(2), size_bytes: 2_936_012 });
  backup(prod, 2, 15 * 60, 'schedule');
  backup(prod, 3, 9 * 60, 'schedule');
  backup(prod, 4, 5 * 60, 'user', { user: s.user, size_bytes: 12_582_912 });
  backup(prod, 5, 3 * 60, 'schedule');

  const staging = addCluster(s, 2, 'staging', 'ACTIVE', 60 * DAY, {
    kubernetes_version: '1.35',
    // made before the catalog got the image of 1.35.12
    platform_version: '1.35.11',
    template_id: IDS.template(8),
  });
  const workers = addGroup(s, 3, staging, 'workers', 60 * DAY - 5, [1, 2, 4], { autoscaling: true });
  node(staging, null, 60 * DAY - 2);
  for (let i = 0; i < 2; i++) node(staging, workers, 60 * DAY - 20 - i);

  backup(staging, 6, 8 * 60, 'schedule');
  const full = 'no space left on device';
  backup(staging, 7, 2 * 60, 'schedule', { status: 'CREATING', status_reason: full, size_bytes: null, finished_at: null });
  staging.health.issues = [issue('BackupFailed', `The cluster is not backed up: ${full}`)];
  s.event(staging.id, 'BackupFailed', staging.health.issues[0].message, { warning: true, time: ago(2 * 60) });

  staging.health.issues.unshift(issue('FloatingIPMissing',
    'The cluster works, but its users cannot reach it: the floating IP 203.0.113.12 is gone. Create it again with the same address, ' +
    `for the port of the load balancer ovks-${staging.id.slice(0, 8)}-api and with the description "ovks:cluster-id=${staging.id}"`));

  const billing = addCluster(s, 3, 'billing', 'UPDATING', 40 * DAY, { kubernetes_version: '1.36', status_reason: 'The new control plane node is not ready yet' });
  billing.health.issues = [issue('CertificateExpiring', 'The certificate of the Kubernetes API is valid until 2027-01-10', billing.id)];
  s.volumes.set(billing.id, 2);
  const spare = addGroup(s, 4, billing, 'workers', 40 * DAY - 5, [0, 1, 2], { status: 'UPDATING' });
  node(billing, null, 4, { ...starting, bootstrap_state: 'Running', bootstrap_message: 'kubeadm init' });
  backup(billing, 8, 7, 'upgrade', { kubernetes_version: '1.35', platform_version: '1.35.12', template_id: IDS.template(3) });
  s.event(billing.id, 'ClusterUpgrade', 'The upgrade of the control plane to the image of 1.36.8 was asked for', { user: true, time: ago(7) });
  node(billing, spare, 40 * DAY - 8);

  const dev = addCluster(s, 4, 'dev', 'CREATING', 42, {
    platform_version: null,
    progress: progress(42, { step: 'ControlPlaneInit', state: 'Running', message: 'The first control plane node has not reported yet' }),
  });
  addGroup(s, 5, dev, 'workers', 41, [1, 2, 3], { status: 'CREATING', status_reason: 'The API of the cluster is not up yet', autoscaling_group_id: null, autoscaling_group_name: null });
  node(dev, null, 39, { ...starting, bootstrap_state: 'Running', bootstrap_message: 'kubeadm init' });

  const failure = 'It took too long: kubeadm init failed: the image registry.k8s.io/kube-apiserver:v1.37.4 is not on the node';
  const lab = addCluster(s, 5, 'lab', 'FAILED', 3 * DAY, {
    platform_version: null,
    status_reason: `ControlPlaneInit: ${failure}`,
    network: { ...prod.network, vnic_profile_id: IDS.profile(3), subnet_id: IDS.subnet(3), vip_subnet_id: null, external_network_id: IDS.network(7) },
    progress: progress(3 * DAY, { step: 'ControlPlaneInit', state: 'Failed', message: failure, ended: 3 * DAY - 78 }),
  });
  const failed = node(lab, null, 3 * DAY - 3, { ...starting, bootstrap_state: 'Failed', bootstrap_message: 'kubeadm init failed: the image registry.k8s.io/kube-apiserver:v1.37.4 is not on the node' });
  s.event(lab.id, 'NodeBootstrapFailed', `${failed.name}: ${failed.bootstrap_message}`, { warning: true, resource: failed.vm_id, time: ago(3 * DAY - 9) });
  s.event(lab.id, 'ClusterFailed', lab.status_reason!, { warning: true, time: ago(3 * DAY - 78) });

  const demo = addCluster(s, 6, 'demo', 'DELETING', 5 * DAY);
  node(demo, null, 5 * DAY - 2, { lifecycle_state: 'Terminating:Wait', kubernetes_ready: false });
  s.event(demo.id, 'ClusterDeleting', 'The deletion of the cluster was asked for', { user: true, time: ago(3) });
}

/** What the Gateways of `prod` have: one with a bit of everything, and one that is being made. */
function loadBalancers(s: Session) {
  s.info.application_load_balancers = true;
  s.info.dependencies.push({ name: 'loadbalancing', state: 'Ok', version: null, min_version: null, message: null });
  const workers = s.nodesOf(IDS.cluster(1)).filter((n) => n.node_group_id && n.kubernetes_ready).map((n) => n.name);
  const nodes = (sick?: string) => workers.map((name, i) => ({ name, healthy: !sick || i !== 1, message: sick && i === 1 ? sick : null }));
  const rule = (route: string, hostname: string | null, path: string, o: Partial<LoadBalancer['rules'][number]>): LoadBalancer['rules'][number] => ({
    route, ports: [443], hostname, path, path_exact: false, method: null, services: [], redirect: null, respond: null, ...o,
  });
  const days = (n: number) => ago(-n * DAY);
  s.loadBalancers.set(IDS.cluster(1), [
    {
      id: IDS.other(701),
      namespace: 'shop',
      name: 'edge',
      internal: false,
      allowed_cidrs: [],
      address: '203.0.113.40',
      status: 'ACTIVE',
      status_reason: null,
      listeners: [
        { name: 'http', protocol: 'HTTP', port: 80, hostname: null, routes: 1, problem: null, certificates: [] },
        { name: 'shop', protocol: 'HTTPS', port: 443, hostname: '*.example.com', routes: 3, problem: null, certificates: [{ name: 'wildcard-tls', hostnames: ['*.example.com', 'example.com'], not_after: days(74) }] },
        { name: 'partners', protocol: 'HTTPS', port: 443, hostname: 'api.example.org', routes: 1, problem: null, certificates: [{ name: 'partners-tls', hostnames: ['api.example.org'], not_after: days(9) }] },
        { name: 'old', protocol: 'HTTPS', port: 8443, hostname: null, routes: 0, problem: 'There is no Secret old-tls', certificates: [] },
      ],
      routes: [
        { namespace: 'shop', name: 'to-https', hostnames: [], problem: null },
        { namespace: 'shop', name: 'site', hostnames: ['shop.example.com'], problem: null },
        { namespace: 'shop', name: 'partners', hostnames: ['api.example.org'], problem: null },
        { namespace: 'shop', name: 'reports', hostnames: ['reports.example.com'], problem: 'The Service reports needs the type NodePort: the load balancer reaches the pods through the nodes' },
        { namespace: 'shop', name: 'legacy', hostnames: ['legacy.example.com'], problem: 'The filter RequestMirror is not supported' },
      ],
      rules: [
        rule('shop/site', 'shop.example.com', '/health', { path_exact: true, respond: null, services: [{ service: 'shop/web:80', weight: 1 }] }),
        rule('shop/site', 'shop.example.com', '/api', { services: [{ service: 'shop/api:8080', weight: 9 }, { service: 'shop/api-next:8080', weight: 1 }] }),
        rule('shop/site', 'shop.example.com', '/', { services: [{ service: 'shop/web:80', weight: 1 }] }),
        rule('shop/reports', 'reports.example.com', '/', { respond: 500 }),
        rule('shop/partners', 'api.example.org', '/v1', { method: 'POST', services: [{ service: 'shop/api:8080', weight: 1 }] }),
        rule('shop/to-https', null, '/', { ports: [80], redirect: 'https://{host}{path}' }),
      ],
      services: [
        { name: 'shop/api-next:8080', nodes: nodes('connection refused') },
        { name: 'shop/api:8080', nodes: nodes() },
        { name: 'shop/web:80', nodes: nodes() },
      ],
    },
    {
      id: IDS.other(702),
      namespace: 'intranet',
      name: 'portal',
      internal: true,
      allowed_cidrs: ['10.0.0.0/8', '192.168.8.0/24'],
      address: '10.0.1.24',
      status: 'PENDING',
      status_reason: '1 of 2 nodes has the last change',
      listeners: [{ name: 'http', protocol: 'HTTP', port: 80, hostname: null, routes: 0, problem: null, certificates: [] }],
      routes: [],
      rules: [],
      services: [],
    },
  ]);
}

export function seed(s: Session, scenario: string) {
  engineAndProvider(s);
  if (scenario !== 'no-versions') {
    const rocky = (patch: string, template_id: string) => ({ os: 'rocky-9', architecture: 'amd64' as const, patch, template_id });
    const debian = { os: 'debian-13', architecture: 'amd64' as const, patch: '1.37.4', template_id: IDS.template(7) };
    for (const v of [
      { version: '1.37', status: 'available' as const, images: [debian, rocky('1.37.4', IDS.template(1))] },
      { version: '1.36', status: 'available' as const, images: [rocky('1.36.8', IDS.template(2))] },
      { version: '1.35', status: 'deprecated' as const, images: [rocky('1.35.12', IDS.template(3))] },
    ])
      s.versions.set(v.version, withDefault({ ...v, default_os: 'rocky-9' }));
  }
  const [autoscaling, provider] = s.info.dependencies;
  if (scenario === 'old-autoscaling') Object.assign(autoscaling, { state: 'TooOld', version: '2.0.0', message: 'ovirt-autoscaling 2.0.0 is too old: 2.1.1 or later is needed' });
  if (scenario === 'unavailable') {
    Object.assign(provider, { state: 'Unavailable', message: 'ovirt-provider-ovn does not answer: connection refused' });
    s.info.controller.healthy = false;
  }
  if (scenario !== 'empty' && scenario !== 'no-versions') clusters(s);
  if (scenario === 'load-balancers') loadBalancers(s);
}
