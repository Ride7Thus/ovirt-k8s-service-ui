// The operations of /v1, with the answers and messages of the service
// (internal/httpapi, internal/neighbours and internal/validation of
// ovirt-k8s-service). The schema of a request is checked before.
import {
  checkCidr,
  checkLabels,
  checkOverlap,
  checkPatch,
  checkScaling,
  checkTags,
  checkTaints,
  compareVersions,
  POD_PREFIX,
  SERVICE_PREFIX,
  sshKeys,
  type ClusterCreate,
  type ClusterEvent,
  type ClusterRestore,
  type ClusterUpdate,
  type ClusterUpgrade,
  type KubernetesVersion,
  type KubernetesVersionCreate,
  type KubernetesVersionUpdate,
  type NodeImageUpdate,
  type NodeGroupCreate,
  type NodeGroupUpdate,
} from '@k8s-ui/shared';
import { HttpError, invalid, STEPS, withDefault, type BackupRow, type Session } from './state';

function newest(events: ClusterEvent[], c: Call): ClusterEvent[] {
  const rows = events.map((e, i) => ({ e, i })).sort((a, b) => Date.parse(b.e.time) - Date.parse(a.e.time) || b.i - a.i);
  return rows.slice(0, Number(c.query.limit ?? 100)).map(({ e }) => e);
}

export interface Call {
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;
}
type Handler = (s: Session, c: Call) => { status: number; body?: unknown };

const ok = (body: unknown) => ({ status: 200, body });

function clusterOf(s: Session, c: Call) {
  const row = s.clusters.get(c.params.cluster_id);
  if (!row) throw new HttpError(404, 'Cluster not found');
  return row;
}

function groupOf(s: Session, c: Call) {
  const row = s.groups.get(c.params.node_group_id);
  if (!row) throw new HttpError(404, 'Node group not found');
  return row;
}

function versionOf(s: Session, c: Call) {
  const row = s.versions.get(c.params.version);
  if (!row) throw new HttpError(404, 'Kubernetes version not found');
  return row;
}

/** Refuses while a service a cluster needs is missing or too old. */
function ready(s: Session) {
  for (const d of s.info.dependencies) if (d.state !== 'Ok' && d.name !== 'loadbalancing') throw new HttpError(502, `no cluster can be created: ${d.name}: ${d.message}`);
}

function checkTemplate(s: Session, id: string) {
  ready(s);
  const t = s.engine.templates.find((x) => x.id === id);
  if (!t) throw invalid('template_id', 'does not exist');
  if (t.status !== 'ok') throw invalid('template_id', `the template is not ready: its status is ${t.status}`);
}

const systems = (v: KubernetesVersion) => v.images.map((i) => i.os).join(', ');

function checkPatchOf(version: string, patch: string) {
  if (checkPatch(version, patch)) throw invalid('patch', `must be a release of ${version}`);
}

function checkSettings(b: ClusterUpdate) {
  (b.ssh_authorized_keys ?? []).forEach((key, i) => {
    const p = sshKeys(key).problem;
    if (p) throw invalid(`ssh_authorized_keys.${i}`, p.code === 'sshPrivate' ? 'is a private key: use the public one (.pub)' : 'must be a public key, as in authorized_keys');
  });
  const tags = Object.entries(b.tags ?? {}).map(([key, value]) => ({ key, value }));
  const { row, problem } = checkTags(tags);
  if (problem) throw invalid(`tags.${tags[row!].key}`, 'keys with ovks: are reserved for the service');
}

/** CheckCluster of the service: would the API of the cluster be reachable in these networks? */
function checkNetwork(s: Session, n: ClusterCreate['network'], pods: string, services: string) {
  for (const [field, cidr, range] of [['network.pod_cidr', pods, POD_PREFIX], ['network.service_cidr', services, SERVICE_PREFIX]] as const) {
    if (checkCidr(cidr, range)) throw invalid(field, 'must be an IPv4 network, e.g. 10.244.0.0/16');
  }
  if (checkOverlap(services, [{ name: '', cidr: pods }])) throw invalid('network.service_cidr', 'must not overlap pod_cidr');

  const p = s.provider;
  const subnet = p.subnets.find((x) => x.id === n.subnet_id);
  if (!subnet) throw invalid('network.subnet_id', 'does not exist');
  const network = p.networks.find((x) => x.id === subnet.network_id)!;
  const profile = s.engine.vnicProfiles.find((x) => x.id === n.vnic_profile_id);
  if (!profile) throw invalid('network.vnic_profile_id', 'does not exist');
  if (profile.network !== network.name) throw invalid('network.vnic_profile_id', `is of the network ${profile.network}, and the subnet is of the network ${network.name}`);
  const external = p.networks.find((x) => x.id === n.external_network_id);
  if (!external) throw invalid('network.external_network_id', 'does not exist');
  if (!external.physical) throw invalid('network.external_network_id', 'has no physical network: nobody could reach a floating IP of it');
  const routers = p.routers.filter((r) => r.subnets.includes(subnet.id));
  if (!routers.length) throw invalid('network.subnet_id', 'has no router');
  const router = routers.find((r) => r.external === external.id);
  if (!router) throw invalid('network.external_network_id', 'the router of the subnet of the nodes has no gateway in this network');
  const subnets = [{ name: 'the subnet of the nodes', cidr: subnet.cidr }];
  if (n.vip_subnet_id && n.vip_subnet_id !== subnet.id) {
    const vip = p.subnets.find((x) => x.id === n.vip_subnet_id);
    if (!vip) throw invalid('network.vip_subnet_id', 'does not exist');
    if (!router.subnets.includes(vip.id)) throw invalid('network.vip_subnet_id', 'is not behind the router of the subnet of the nodes');
    subnets.push({ name: 'the subnet of the load balancer', cidr: vip.cidr });
  }
  for (const [field, cidr] of [['network.pod_cidr', pods], ['network.service_cidr', services]]) {
    const o = checkOverlap(cidr, subnets);
    if (o) throw invalid(field, `must not overlap ${o.vars!.name}, ${o.vars!.cidr}`);
  }
}

const SCALING_TEXT = { min_size: '', desired_size: 'must be between min_size and max_size', max_size: 'must not be less than min_size' };

function checkGroup(b: NodeGroupUpdate, scaling: NodeGroupCreate['scaling']) {
  const bad = checkScaling(scaling);
  if (bad) throw invalid(`scaling.${bad.field}`, SCALING_TEXT[bad.field]);
  const labels = Object.entries(b.labels ?? {}).map(([key, value]) => ({ key, value }));
  const l = checkLabels(labels);
  if (l.problem) throw invalid(`labels.${labels[l.row!].key}`, l.problem.code === 'labelReserved' ? 'is reserved for Kubernetes' : 'the key must be a name of up to 63 letters');
  const t = checkTaints((b.taints ?? []).map((x) => ({ value: '', ...x })));
  if (t.problem) throw invalid(`taints.${t.row}.key`, t.problem.code === 'taintDuplicate' ? 'there is another taint with this key and effect' : 'the key must be a name of up to 63 letters');
}

/** A cluster with one control plane node has room for so many workers. */
function checkRoom(s: Session, cluster: { id: string; control_plane: { replicas: number } }, max: number, id?: string) {
  if (cluster.control_plane.replicas !== 1) return;
  const limit = s.info.thin_cluster_max_nodes;
  const others = s.groupsOf(cluster.id).filter((g) => g.id !== id && g.status !== 'DELETING');
  const left = Math.max(limit - others.reduce((sum, g) => sum + g.scaling.max_size, 0), 0);
  if (max > left) throw invalid('scaling.max_size', `must be at most ${left}: a cluster with one control plane node can have ${limit} workers, counted by the max_size of all its node groups`);
}

const taintsOf = (taints: NodeGroupCreate['taints']) => (taints ?? []).map((t) => ({ value: '', ...t }));

const backupView = ({ cluster_id: _c, template_id: _t, ...b }: BackupRow) => b;
const backupTime = (b: BackupRow) => `${b.created_at.slice(0, 16).replace('T', ' ')} UTC`;

const HANDLERS: Record<string, Handler> = {
  getInfo: (s) => ok(s.info),

  listKubernetesVersions: (s) => ok([...s.versions.values()]),
  getKubernetesVersion: (s, c) => ok(versionOf(s, c)),
  createKubernetesVersion: (s, c) => {
    const b = c.body as KubernetesVersionCreate;
    checkPatchOf(b.version, b.patch);
    const supported = s.info.kubernetes_versions;
    if (!supported.includes(b.version)) throw invalid('version', `this version of the service does not support Kubernetes ${b.version}, only ${supported.join(', ')}`);
    checkTemplate(s, b.template_id);
    if (s.versions.has(b.version)) throw new HttpError(409, 'This version is in the catalog already');
    const row = withDefault({ version: b.version, status: b.status ?? 'available', default_os: b.os, images: [{ os: b.os, architecture: 'amd64', patch: b.patch, template_id: b.template_id }] });
    s.versions.set(b.version, row);
    return { status: 201, body: row };
  },
  updateKubernetesVersion: (s, c) => {
    const row = versionOf(s, c);
    const b = c.body as KubernetesVersionUpdate;
    if (b.default_os && !row.images.some((i) => i.os === b.default_os)) throw invalid('default_os', `the version has no image of it, only of: ${systems(row)}`);
    const changed = withDefault({ ...row, ...b });
    s.versions.set(row.version, changed);
    return ok(changed);
  },
  putKubernetesVersionImage: (s, c) => {
    const row = versionOf(s, c);
    const b = c.body as NodeImageUpdate;
    const { os } = c.params;
    checkPatchOf(row.version, b.patch);
    if (row.images.find((i) => i.os === os)?.template_id !== b.template_id) checkTemplate(s, b.template_id);
    const images = [...row.images.filter((i) => i.os !== os), { os, architecture: 'amd64' as const, ...b }].sort((x, y) => (x.os < y.os ? -1 : 1));
    const changed = withDefault({ ...row, images });
    s.versions.set(row.version, changed);
    return ok(changed);
  },
  deleteKubernetesVersionImage: (s, c) => {
    const row = versionOf(s, c);
    const { os } = c.params;
    if (!row.images.some((i) => i.os === os)) throw new HttpError(404, 'The version has no such image');
    if (row.default_os === os || [...s.clusters.values(), ...s.groups.values()].some((x) => x.kubernetes_version === row.version && x.os === os))
      throw new HttpError(409, 'A cluster or a node group has this image, or it is the default one of the version');
    s.versions.set(row.version, { ...row, images: row.images.filter((i) => i.os !== os) });
    return { status: 204 };
  },
  deleteKubernetesVersion: (s, c) => {
    const row = versionOf(s, c);
    if ([...s.clusters.values()].some((x) => x.kubernetes_version === row.version)) throw new HttpError(409, 'A cluster has this version');
    s.versions.delete(row.version);
    return { status: 204 };
  },

  listClusters: (s) => ok([...s.clusters.values()].map((c) => s.clusterView(c))),
  getCluster: (s, c) => ok(s.clusterView(clusterOf(s, c))),
  createCluster: (s, c) => {
    const b = c.body as ClusterCreate;
    const plane = { replicas: 1 as const, cpu: 2, memory_gb: 4, disk_size_gb: 40, ...b.control_plane };
    if (!s.info.control_plane_replicas.includes(plane.replicas)) throw invalid('control_plane.replicas', `this version of the service supports ${s.info.control_plane_replicas.join(', ')}`);
    checkSettings(b);
    const pods = b.network.pod_cidr ?? '10.244.0.0/16';
    const services = b.network.service_cidr ?? '10.96.0.0/12';
    ready(s);
    const version = s.versions.get(b.kubernetes_version);
    if (!version) throw invalid('kubernetes_version', 'is not in the catalog');
    if (version.status !== 'available') throw invalid('kubernetes_version', `is ${version.status}: new clusters cannot have it`);
    const os = b.os ?? version.default_os;
    if (!version.images.some((i) => i.os === os)) throw invalid('os', `Kubernetes ${version.version} has no image of it, only of: ${systems(version)}`);
    checkNetwork(s, b.network, pods, services);
    if ([...s.clusters.values()].some((x) => x.name === b.name)) throw new HttpError(409, 'There is a cluster with this name');
    const now = s.now();
    const row = {
      id: s.id(),
      name: b.name,
      status: 'CREATING' as const,
      status_reason: null,
      kubernetes_version: b.kubernetes_version,
      os,
      platform_version: null,
      endpoint: null,
      internal_endpoint: null,
      certificate_authority_data: null,
      control_plane: plane,
      network: { ...b.network, vip_subnet_id: b.network.vip_subnet_id ?? null, pod_cidr: pods, service_cidr: services },
      ovirt_cluster_id: b.ovirt_cluster_id ?? null,
      ssh_authorized_keys: b.ssh_authorized_keys ?? [],
      deletion_protection: b.deletion_protection ?? false,
      tags: b.tags ?? {},
      health: { issues: [] },
      progress: STEPS.map((step, i) => ({ step, state: i ? ('Pending' as const) : ('Running' as const), started_at: i ? null : now, finished_at: null, message: null })),
      resources: { autoscaling_group_id: null, autoscaling_group_name: null, load_balancer_id: null, load_balancer_name: null, floating_ip_id: null, data_disk_id: null, data_disk_name: null },
      template_id: null,
      created_at: now,
      updated_at: now,
    };
    s.clusters.set(row.id, row);
    s.event(row.id, 'ClusterCreated', 'The creation of the cluster was asked for', { user: true });
    return { status: 201, body: s.clusterView(row) };
  },
  updateCluster: (s, c) => {
    const row = clusterOf(s, c);
    if (row.status === 'DELETING') throw new HttpError(409, 'The cluster is being deleted');
    checkSettings(c.body as ClusterUpdate);
    return ok(s.clusterView(Object.assign(row, c.body as ClusterUpdate, { updated_at: s.now() })));
  },
  upgradeCluster: (s, c) => {
    const row = clusterOf(s, c);
    const conflict = (detail: string) => new HttpError(409, detail);
    if (row.status === 'DELETING') throw conflict('The cluster is being deleted');
    const updating = row.status === 'UPDATING';
    if (!updating && row.status !== 'ACTIVE') throw conflict('The cluster is not active');
    if (!row.resources.data_disk_id) throw conflict('The control plane has no data disk: its data cannot move to another VM');
    const minor = (v: string) => Number(v.split('.')[1]);
    const wanted = (c.body as ClusterUpgrade).kubernetes_version ?? row.kubernetes_version;
    const step = minor(wanted) - minor(row.kubernetes_version);
    // only another image of the same version: the way out of a broken one
    if (updating && (step || s.imageOf(row)?.template_id === row.template_id)) throw conflict('The control plane is being upgraded');
    if (step < 0) throw invalid('kubernetes_version', `is older than the one the cluster has, ${row.kubernetes_version}`);
    if (step > 1) throw invalid('kubernetes_version', `is more than one after ${row.kubernetes_version}: take them one at a time`);
    const version = s.versions.get(wanted);
    if (!version) throw invalid('kubernetes_version', 'is not in the catalog');
    if (step && version.status !== 'available') throw invalid('kubernetes_version', `is ${version.status}: clusters cannot be upgraded to it`);
    const image = version.images.find((i) => i.os === row.os);
    if (!image) throw conflict('The version has no image of the operating system of the control plane');
    const late = s.groupsOf(row.id).filter((g) => minor(wanted) - minor(g.kubernetes_version) > 3);
    if (late.length) throw conflict(`The nodes would be too old for this version. Upgrade these node groups first: ${late.map((g) => g.name).join(', ')}`);
    if (image.template_id !== row.template_id) {
      if (!updating) s.addBackup(row, 'upgrade');
      Object.assign(row, { status: 'UPDATING', status_reason: null, kubernetes_version: wanted, platform_version: image.patch, template_id: image.template_id, updated_at: s.now() });
      s.event(row.id, 'ClusterUpgrade', `The upgrade of the control plane to the image of ${image.patch} was asked for`, { user: true });
    }
    return ok(s.clusterView(row));
  },
  deleteCluster: (s, c) => {
    const row = clusterOf(s, c);
    if (row.status !== 'DELETING') {
      if (row.deletion_protection) throw new HttpError(409, 'The deletion protection of the cluster is on');
      const volumes = s.volumes.get(row.id) ?? 0;
      if (volumes && c.query.delete_volumes !== 'true') {
        throw new HttpError(409, `The cluster has ${volumes} persistent volumes: delete them in Kubernetes first, or set delete_volumes`);
      }
      Object.assign(row, { status: 'DELETING', status_reason: null });
      const data = volumes ? `, with the data of its ${volumes} persistent volumes` : '';
      s.event(row.id, 'ClusterDeleting', `The deletion of the cluster was asked for${data}`, { user: true });
    }
    return { status: 202, body: s.clusterView(row) };
  },
  listBackups: (s, c) => {
    const id = clusterOf(s, c).id;
    return ok(s.backups.filter((b) => b.cluster_id === id).map(backupView).reverse());
  },
  listLoadBalancers: (s, c) => ok(s.loadBalancers.get(clusterOf(s, c).id) ?? []),
  createBackup: (s, c) => {
    const row = clusterOf(s, c);
    if (row.status === 'DELETING') throw new HttpError(409, 'The cluster is being deleted');
    if (row.status !== 'ACTIVE') throw new HttpError(409, 'The cluster is not active');
    return { status: 202, body: backupView(s.addBackup(row, 'user', s.user)) };
  },
  deleteBackup: (s, c) => {
    const row = clusterOf(s, c);
    const backup = s.backups.find((b) => b.cluster_id === row.id && b.id === c.params.backup_id);
    if (!backup) throw new HttpError(404, 'Backup not found');
    if (s.restoring.get(row.id)?.backup === backup.id) throw new HttpError(409, 'The cluster is being restored from this backup');
    s.backups = s.backups.filter((b) => b !== backup);
    s.event(row.id, 'BackupDeleted', `The backup of ${backupTime(backup)} is deleted`, { user: true });
    return { status: 204 };
  },
  restoreCluster: (s, c) => {
    const row = clusterOf(s, c);
    const conflict = (detail: string) => new HttpError(409, detail);
    if (row.status === 'DELETING') throw conflict('The cluster is being deleted');
    if (row.status !== 'ACTIVE' && row.status !== 'UPDATING') throw conflict('The cluster is not active');
    const { backup_id } = c.body as ClusterRestore;
    const from = s.backups.find((b) => b.cluster_id === row.id && b.id === backup_id && b.status === 'AVAILABLE');
    if (!from) throw invalid('backup_id', 'is not a finished backup of this cluster');
    if (!s.versions.has(from.kubernetes_version)) throw conflict(`The version of the backup, ${from.kubernetes_version}, is not in the catalog any more`);
    const newer = s.groupsOf(row.id).filter((g) => compareVersions(from.kubernetes_version, g.kubernetes_version) > 0);
    if (newer.length) throw conflict(`These node groups are newer than the backup, delete them first: ${newer.map((g) => g.name).join(', ')}`);
    if (row.status === 'ACTIVE') s.addBackup(row, 'restore');
    s.restoring.set(row.id, { backup: from.id, vm: s.nodesOf(row.id, null)[0]?.vm_id });
    row.resources.data_disk_id = null;
    row.resources.data_disk_name = null;
    Object.assign(row, { status: 'UPDATING', status_reason: null, kubernetes_version: from.kubernetes_version, platform_version: from.platform_version, template_id: from.template_id, updated_at: s.now() });
    s.event(row.id, 'ClusterRestore', `The cluster goes back to its backup of ${backupTime(from)}`, { user: true, warning: true });
    return ok(s.clusterView(row));
  },
  createKubeconfig: (s, c) => {
    const row = clusterOf(s, c);
    // the API answers from the step ApiAvailable on
    if (!row.platform_version || !row.endpoint) throw new HttpError(409, 'The API of the cluster is not up yet');
    const hours = (c.body as { ttl_hours?: number }).ttl_hours ?? 24;
    const expires_at = new Date(Date.parse(s.now()) + hours * 3_600_000).toISOString().replace('.000Z', 'Z');
    s.event(row.id, 'KubeconfigIssued', `A kubeconfig was issued, valid until ${expires_at}`, { user: true });
    const kubeconfig = `apiVersion: v1\nkind: Config\nclusters:\n- name: ${row.name}\n  cluster:\n    server: ${row.endpoint}\nusers:\n- name: admin\n  user:\n    client-key-data: ${KUBECONFIG_SECRET}\n`;
    return { status: 201, body: { kubeconfig, expires_at } };
  },
  listNodes: (s, c) => ok(s.nodesOf(clusterOf(s, c).id).map(({ cluster_id: _c, ...n }) => n)),
  listEvents: (s, c) => {
    const id = clusterOf(s, c).id;
    return ok(newest(s.events.filter((e) => e.cluster_id === id), c));
  },
  listAllEvents: (s, c) => ok(newest(s.events, c)),

  listNodeGroups: (s, c) => ok(s.groupsOf(clusterOf(s, c).id).map((g) => s.groupView(g))),
  getNodeGroup: (s, c) => ok(s.groupView(groupOf(s, c))),
  createNodeGroup: (s, c) => {
    const cluster = clusterOf(s, c);
    const b = c.body as NodeGroupCreate;
    checkGroup(b, b.scaling);
    ready(s);
    if (b.vnic_profile_id && b.vnic_profile_id !== cluster.network.vnic_profile_id) {
      const network = (id: string) => s.engine.vnicProfiles.find((p) => p.id === id)?.network;
      if (!network(b.vnic_profile_id)) throw invalid('vnic_profile_id', 'does not exist');
      if (network(b.vnic_profile_id) !== network(cluster.network.vnic_profile_id))
        throw invalid('vnic_profile_id', `is of the network ${network(b.vnic_profile_id)}, and the cluster is in the network ${network(cluster.network.vnic_profile_id)}`);
    }
    const os = b.os ?? cluster.os;
    const image = s.imageOf(cluster, os);
    if (!image) throw invalid('os', `Kubernetes ${cluster.kubernetes_version} has no image of it, only of: ${systems(s.versions.get(cluster.kubernetes_version)!)}`);
    if (cluster.status === 'FAILED' || cluster.status === 'DELETING') throw new HttpError(409, 'The cluster has failed or is being deleted');
    if (s.groupsOf(cluster.id).some((g) => g.name === b.name)) throw new HttpError(409, 'The cluster has a node group with this name');
    checkRoom(s, cluster, b.scaling.max_size);
    const now = s.now();
    const row = {
      id: s.id(),
      cluster_id: cluster.id,
      status: 'CREATING' as const,
      status_reason: null,
      autoscaling_group_id: null,
      autoscaling_group_name: null,
      ...b,
      autoscaling: b.autoscaling ?? false,
      os,
      kubernetes_version: cluster.kubernetes_version,
      platform_version: image.patch,
      template_id: image.template_id,
      labels: b.labels ?? {},
      taints: taintsOf(b.taints),
      ovirt_cluster_id: b.ovirt_cluster_id ?? null,
      vnic_profile_id: b.vnic_profile_id ?? null,
      created_at: now,
      updated_at: now,
    };
    s.groups.set(row.id, row);
    s.event(cluster.id, 'NodeGroupCreated', `The creation of the node group ${row.name} was asked for`, { user: true, resource: row.id });
    return { status: 201, body: s.groupView(row) };
  },
  updateNodeGroup: (s, c) => {
    const row = groupOf(s, c);
    if (row.status === 'DELETING') throw new HttpError(409, 'The node group is being deleted');
    const b = c.body as NodeGroupUpdate;
    const scaling = { ...row.scaling, ...b.scaling };
    if (row.autoscaling && b.autoscaling !== false) {
      if (scaling.desired_size !== row.scaling.desired_size) throw invalid('scaling.desired_size', 'follows the pods: turn autoscaling off to set it');
      if (scaling.min_size <= scaling.max_size) scaling.desired_size = Math.min(Math.max(scaling.desired_size, scaling.min_size), scaling.max_size);
    }
    checkGroup(b, scaling);
    if (scaling.max_size > row.scaling.max_size) checkRoom(s, s.clusters.get(row.cluster_id)!, scaling.max_size, row.id);
    const resized = (['cpu', 'memory_gb', 'disk_size_gb'] as const).some((k) => b[k] !== undefined && b[k] !== row[k]);
    Object.assign(row, b, { scaling, taints: b.taints ? taintsOf(b.taints) : row.taints, updated_at: s.now() });
    if (row.status === 'ACTIVE' && resized) row.status = 'UPDATING';
    s.event(row.cluster_id, 'NodeGroupChanged', `A change of the node group ${row.name} was asked for`, { user: true, resource: row.id });
    return ok(s.groupView(row));
  },
  upgradeNodeGroup: (s, c) => {
    const row = groupOf(s, c);
    if (row.status === 'DELETING') throw new HttpError(409, 'The node group is being deleted');
    const cluster = s.clusters.get(row.cluster_id)!;
    if (cluster.status === 'UPDATING') throw new HttpError(409, 'The control plane is being upgraded: the node groups come after it');
    const image = s.imageOf(cluster, row.os);
    if (!image) throw new HttpError(409, 'The Kubernetes version of the cluster has no image of the operating system of the node group');
    if (image.template_id !== row.template_id) {
      Object.assign(row, { kubernetes_version: cluster.kubernetes_version, platform_version: image.patch, template_id: image.template_id, updated_at: s.now() });
      if (row.status !== 'CREATING') Object.assign(row, { status: row.status === 'FAILED' ? 'CREATING' : 'UPDATING', status_reason: null });
      s.event(row.cluster_id, 'NodeGroupUpgrade', `The upgrade of the node group ${row.name} to the image of ${image.patch} was asked for`, { user: true, resource: row.id });
    }
    return ok(s.groupView(row));
  },
  deleteNodeGroup: (s, c) => {
    const row = groupOf(s, c);
    if (row.status !== 'DELETING') {
      Object.assign(row, { status: 'DELETING', status_reason: null });
      const how = c.query.force === 'true' ? ', without draining the nodes' : '';
      s.event(row.cluster_id, 'NodeGroupDeleting', `The deletion of the node group ${row.name} was asked for${how}`, { user: true, resource: row.id });
    }
    return { status: 202, body: s.groupView(row) };
  },
};

/** In every kubeconfig of the mock: the tests look for it where it must not be. */
export const KUBECONFIG_SECRET = 'bW9jay1jbGllbnQta2V5LW9mLWFuLWFkbWluaXN0cmF0b3I=';

export function ovksHandlers(o: { login: (username: string, password: string) => string | null }): Record<string, Handler> {
  return {
    ...HANDLERS,
    createToken: (_s, c) => {
      const token = o.login(c.body.username, c.body.password);
      if (!token) throw new HttpError(401, 'The engine does not accept the user name and the password');
      return { status: 201, body: { token, expires_at: null } };
    },
  };
}
