// The state of one mock session: what the service, the engine and
// ovirt-provider-ovn have. Every test gets a session (its token) of its own.
//
// Time stands still at NOW, and nothing happens by itself: tick() takes the
// next step of everything that is on its way, as the controller of the
// service would. So tests and screenshots are the same every time; `make dev`
// ticks every few seconds.
import type { Backup, Cluster, ClusterEvent, ClusterStep, EngineItem, Info, KubernetesVersion, LoadBalancer, Node, NodeGroup } from '@k8s-ui/shared';

/** Also the clock of the pages in the tests (tests/e2e/helpers/fixtures.ts). */
export const NOW = '2026-12-28T12:00:00Z';

export interface Fault {
  op: string;
  status: number;
  message: string;
  times: number;
}

export interface EngineTemplateRow extends EngineItem {
  cluster: string;
  status: string;
  versionNumber?: number;
}

export interface ProviderState {
  networks: { id: string; name: string; physical?: string }[];
  subnets: { id: string; name: string; network_id: string; cidr: string }[];
  routers: { id: string; name: string; external?: string; subnets: string[] }[];
}

/** An answer that is not a success, as the service sends it. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    detail: string,
    readonly fields: { field: string; message: string }[] = [],
  ) {
    super(detail);
  }
}

/** 422 for one field */
export const invalid = (field: string, message: string) => new HttpError(422, `${field}: ${message}`, [{ field, message }]);

export const STEPS: ClusterStep['step'][] = [
  'Certificates',
  'SecurityGroups',
  'LoadBalancer',
  'FloatingIP',
  'ControlPlaneGroup',
  'ControlPlaneInit',
  'ApiAvailable',
  'ClusterNetwork',
  'ControlPlaneJoin',
  'Ready',
];

/** `template_id` is the image the nodes have; the answers only tell whether there is another. */
export type ClusterRow = Omit<Cluster, 'summary' | 'upgrade_available'> & { template_id: string | null };
type GroupRow = Omit<NodeGroup, 'nodes_ready' | 'upgrade_available'> & { template_id: string };
export type NodeRow = Node & { cluster_id: string };
export type BackupRow = Backup & { cluster_id: string; template_id: string };

/** how the service names the objects it makes */
export const nameOf = (cluster: string, what: string) => `ovks-${cluster.slice(0, 8)}-${what}`;

/** `patch` and `template_id` of a version are those of its default image. */
export function withDefault(v: Pick<KubernetesVersion, 'version' | 'status' | 'default_os' | 'images'>): KubernetesVersion {
  const { patch, template_id } = v.images.find((i) => i.os === v.default_os)!;
  return { ...v, patch, template_id };
}

export class Session {
  readonly user = 'admin@internal';
  readonly versions = new Map<string, KubernetesVersion>();
  readonly clusters = new Map<string, ClusterRow>();
  readonly groups = new Map<string, GroupRow>();
  /** how many persistent volumes a cluster has */
  readonly volumes = new Map<string, number>();
  nodes: NodeRow[] = [];
  /** oldest first */
  backups: BackupRow[] = [];
  /** the application load balancers by the id of their cluster */
  readonly loadBalancers = new Map<string, LoadBalancer[]>();
  /** the backup a cluster goes back to, and the VM that has the data before */
  readonly restoring = new Map<string, { backup: string; vm?: string }>();
  /** oldest first */
  events: ClusterEvent[] = [];
  info: Info;
  readonly engine = {
    clusters: [] as EngineItem[],
    networks: [] as EngineItem[],
    vnicProfiles: [] as (EngineItem & { network: string; description?: string })[],
    templates: [] as EngineTemplateRow[],
  };
  readonly provider: ProviderState = { networks: [], subnets: [], routers: [] };
  readonly faults: Fault[] = [];
  private ids = 0;

  constructor(
    readonly token: string,
    readonly scenario: string,
    /** the real clock, for `make dev` */
    readonly live = false,
  ) {
    this.info = {
      version: '1.0.0',
      commit: '80737a9',
      controller: { healthy: true },
      control_plane_replicas: [1, 3],
      thin_cluster_max_nodes: 10,
      kubernetes_versions: ['1.35', '1.36', '1.37', '1.38'],
      application_load_balancers: false,
      dependencies: [
        { name: 'autoscaling', state: 'Ok', version: '2.1.1', min_version: '2.1.1', message: null },
        { name: 'provider-ovn', state: 'Ok', version: null, min_version: null, message: null },
        { name: 'engine', state: 'Ok', version: '4.5.6', min_version: null, message: null },
      ],
    };
  }

  /** The release a new node of a cluster gets. */
  patchOf(c: Pick<Cluster, 'kubernetes_version' | 'os'>): string | undefined {
    return this.imageOf(c)?.patch;
  }

  /** What the catalog has for a cluster, or for the operating system of a node group. */
  imageOf(c: Pick<Cluster, 'kubernetes_version'>, os = (c as Cluster).os): KubernetesVersion['images'][number] | undefined {
    return this.versions.get(c.kubernetes_version)?.images.find((i) => i.os === os);
  }

  now(): string {
    return (this.live ? new Date() : new Date(NOW)).toISOString().replace(/\.\d+Z$/, 'Z');
  }

  /** Ids of objects made after the seed, the same in every run. */
  id(): string {
    return `00000000-0000-4000-9000-${String(++this.ids).padStart(12, '0')}`;
  }

  takeFault(op: string): Fault | undefined {
    const i = this.faults.findIndex((f) => f.op === op);
    if (i < 0) return undefined;
    const f = this.faults[i];
    if (--f.times <= 0) this.faults.splice(i, 1);
    return f;
  }

  event(cluster_id: string, reason: string, message: string, o: { warning?: boolean; user?: boolean; resource?: string; time?: string } = {}) {
    this.events.push({
      cluster_id,
      time: o.time ?? this.now(),
      type: o.warning ? 'Warning' : 'Normal',
      reason,
      message,
      resource_id: o.resource ?? null,
      user: o.user ? this.user : null,
    });
  }

  groupsOf(cluster: string): GroupRow[] {
    return [...this.groups.values()].filter((g) => g.cluster_id === cluster);
  }

  nodesOf(cluster: string, group?: string | null): NodeRow[] {
    return this.nodes.filter((n) => n.cluster_id === cluster && (group === undefined || n.node_group_id === group));
  }

  groupView({ template_id, ...g }: GroupRow): NodeGroup {
    const image = this.imageOf(this.clusters.get(g.cluster_id)!, g.os);
    return { ...g, upgrade_available: !!image && image.template_id !== template_id, nodes_ready: this.nodesOf(g.cluster_id, g.id).filter((n) => n.kubernetes_ready).length };
  }

  clusterView({ template_id, ...c }: ClusterRow): Cluster {
    const groups = this.groupsOf(c.id);
    const image = this.imageOf(c);
    return {
      ...c,
      upgrade_available: !!image && template_id !== null && image.template_id !== template_id,
      summary: {
        node_groups: groups.length,
        nodes_ready: this.nodesOf(c.id).filter((n) => n.kubernetes_ready).length,
        nodes_desired: c.control_plane.replicas + groups.reduce((sum, g) => sum + g.scaling.desired_size, 0),
      },
    };
  }

  addNode(cluster: ClusterRow, group: GroupRow | null, o: Partial<Node> = {}): NodeRow {
    const n = this.nodesOf(cluster.id, group?.id ?? null).length + 1;
    const node: NodeRow = {
      cluster_id: cluster.id,
      vm_id: this.id(),
      name: `ovks-${cluster.name}-${group?.name ?? 'cp'}-${String(this.nodes.length + 1).padStart(6, '0')}`,
      role: group ? 'worker' : 'control-plane',
      node_group_id: group?.id ?? null,
      lifecycle_state: 'InService',
      bootstrap_state: 'Ready',
      bootstrap_message: null,
      kubernetes_ready: true,
      kubelet_version: `v${group?.platform_version ?? cluster.platform_version ?? this.patchOf(cluster)}`,
      internal_ip: `10.0.0.${10 + this.nodes.length + n}`,
      created_at: this.now(),
      ...o,
    };
    this.nodes.push(node);
    return node;
  }

  /** The next step of every cluster and node group that is on its way. */
  tick() {
    for (const c of [...this.clusters.values()]) {
      this.finishBackup(c);
      if (c.status === 'CREATING') this.advance(c);
      else if (c.status === 'DELETING') this.remove(c);
      else if (c.status === 'UPDATING') this.replace(c);
      if (c.status === 'ACTIVE' || c.status === 'UPDATING') for (const g of this.groupsOf(c.id)) this.settle(c, g);
    }
  }

  private advance(c: ClusterRow) {
    const now = this.now();
    const step = c.progress.find((s) => s.state === 'Running') ?? c.progress.find((s) => s.state === 'Pending');
    if (!step) return;
    step.started_at ??= now;
    step.finished_at = now;
    step.message = null;
    step.state = step.step === 'ControlPlaneJoin' && c.control_plane.replicas === 1 ? 'Skipped' : 'Done';
    switch (step.step) {
      case 'LoadBalancer':
        c.resources.load_balancer_id = this.id();
        c.resources.load_balancer_name = nameOf(c.id, 'api');
        break;
      case 'FloatingIP':
        c.resources.floating_ip_id = this.id();
        c.endpoint = 'https://203.0.113.99:6443';
        c.internal_endpoint = `https://${c.name}-api.ovks.internal:6443`;
        break;
      case 'ControlPlaneGroup':
        c.resources.autoscaling_group_id = this.id();
        c.resources.autoscaling_group_name = nameOf(c.id, 'control-plane');
        c.resources.data_disk_id = this.id();
        c.resources.data_disk_name = nameOf(c.id, 'data');
        c.template_id = this.imageOf(c)?.template_id ?? null;
        this.addNode(c, null, { bootstrap_state: 'Waiting', lifecycle_state: 'Pending:Wait', kubernetes_ready: false, kubelet_version: null });
        break;
      case 'ApiAvailable':
        c.platform_version = this.patchOf(c) ?? null;
        for (const n of this.nodesOf(c.id, null)) Object.assign(n, { bootstrap_state: 'Ready', lifecycle_state: 'InService', kubernetes_ready: true, kubelet_version: `v${c.platform_version}` });
        break;
      case 'Ready':
        c.status = 'ACTIVE';
        this.event(c.id, 'ClusterActive', 'The cluster is ready to use');
        return;
    }
    const next = c.progress.find((s) => s.state === 'Pending');
    if (next) Object.assign(next, { state: 'Running', started_at: now });
  }

  /** The control plane VM of an upgrade: the old one goes, another one starts, the API is back. */
  private replace(c: ClusterRow) {
    const [node] = this.nodesOf(c.id, null);
    const release = `v${c.platform_version}`;
    const restore = this.restoring.get(c.id);
    if (!node) {
      this.addNode(c, null, { bootstrap_state: 'Running', lifecycle_state: 'Pending:Wait', kubernetes_ready: false, kubelet_version: null });
      c.status_reason = 'The new control plane node is not ready yet';
    } else if (!node.kubernetes_ready) {
      Object.assign(node, { bootstrap_state: 'Ready', lifecycle_state: 'InService', kubernetes_ready: true, kubelet_version: release });
    } else if (node.kubelet_version !== release || node.vm_id === restore?.vm) {
      this.nodes = this.nodes.filter((n) => n !== node);
      c.status_reason = 'The control plane VM is being deleted; one from the new image takes its place';
    } else {
      Object.assign(c, { status: 'ACTIVE', status_reason: null });
      if (restore) {
        this.restoring.delete(c.id);
        c.resources.data_disk_id = this.id();
        c.resources.data_disk_name = nameOf(c.id, 'data-1');
        this.event(c.id, 'ClusterRestored', `The cluster has the data of the backup and runs Kubernetes ${c.platform_version}`);
      } else this.event(c.id, 'ClusterUpgraded', `The control plane runs Kubernetes ${c.platform_version}`);
    }
  }

  private remove(c: ClusterRow) {
    this.clusters.delete(c.id);
    for (const g of this.groupsOf(c.id)) this.groups.delete(g.id);
    this.nodes = this.nodes.filter((n) => n.cluster_id !== c.id);
    this.events = this.events.filter((e) => e.cluster_id !== c.id);
    this.backups = this.backups.filter((b) => b.cluster_id !== c.id);
    this.restoring.delete(c.id);
  }

  /** What the service adds for a cluster: the one that is being made, if there is one. */
  addBackup(c: ClusterRow, reason: Backup['reason'], user: string | null = null): BackupRow {
    const pending = this.backups.find((b) => b.cluster_id === c.id && b.status === 'CREATING');
    if (pending) return pending;
    const row: BackupRow = {
      id: this.id(),
      cluster_id: c.id,
      status: 'CREATING',
      status_reason: null,
      reason,
      kubernetes_version: c.kubernetes_version,
      platform_version: c.platform_version!,
      template_id: c.template_id!,
      size_bytes: null,
      user,
      created_at: this.now(),
      finished_at: null,
    };
    this.backups.push(row);
    return row;
  }

  /** The backup that is being made is done, one that had a problem too. */
  private finishBackup(c: ClusterRow) {
    const row = this.backups.find((b) => b.cluster_id === c.id && b.status === 'CREATING');
    if (!row) return;
    if (row.user || row.status_reason) this.events.push({ cluster_id: c.id, time: this.now(), type: 'Normal', reason: 'BackupCreated', message: 'The cluster is backed up', user: row.user, resource_id: null });
    Object.assign(row, { status: 'AVAILABLE', status_reason: null, size_bytes: 3_276_800, finished_at: this.now() });
    c.health.issues = c.health.issues.filter((x) => x.code !== 'BackupFailed');
  }

  /** One node of a group comes or goes. */
  private settle(c: ClusterRow, g: GroupRow) {
    const nodes = this.nodesOf(c.id, g.id);
    if (g.status === 'DELETING') {
      if (nodes.length) return void (this.nodes = this.nodes.filter((n) => n !== nodes[0]));
      this.groups.delete(g.id);
      this.event(c.id, 'NodeGroupDeleted', `The node group ${g.name} is deleted`, { resource: g.id });
      return;
    }
    // a group with a problem stays as the seed has it
    if (g.status === 'DEGRADED' || g.status === 'FAILED') return;
    g.autoscaling_group_id ??= this.id();
    g.autoscaling_group_name ??= nameOf(c.id, `ng-${g.name}`);
    const starting = nodes.find((n) => !n.kubernetes_ready);
    const outdated = g.status === 'UPDATING' && nodes.find((n) => n.kubelet_version !== `v${g.platform_version}`);
    if (starting) Object.assign(starting, { bootstrap_state: 'Ready', lifecycle_state: 'InService', kubernetes_ready: true, bootstrap_message: null, kubelet_version: `v${g.platform_version}` });
    else if (nodes.length < g.scaling.desired_size) this.addNode(c, g, { bootstrap_state: 'Running', lifecycle_state: 'Pending:Wait', kubernetes_ready: false, kubelet_version: null });
    else if (nodes.length > g.scaling.desired_size) this.nodes = this.nodes.filter((n) => n !== nodes[0]);
    else if (outdated) this.nodes = this.nodes.filter((n) => n !== outdated);
    else if (g.status !== 'ACTIVE') {
      g.status = 'ACTIVE';
      this.event(c.id, 'NodeGroupActive', `All nodes of ${g.name} are ready`);
    }
  }
}
