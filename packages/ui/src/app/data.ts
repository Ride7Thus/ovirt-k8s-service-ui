// Data hooks: one query per collection of the API, shared by all pages. The
// lists are small (no paging in the API), so pages filter on the client.
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import {
  ApiError,
  compareVersions,
  type Backup,
  type Cluster,
  type ClusterEvent,
  type EngineCatalog,
  type EngineItem,
  type EngineVnicProfile,
  type Info,
  type KubernetesVersion,
  type LoadBalancer,
  type Node,
  type NodeGroup,
  type ProviderCatalog,
} from '@k8s-ui/shared';
import { useApi, useAuth } from './auth';
import { useAutoRefresh } from './refresh';
import { useNotify } from '../components/Notifications';

export const keys = {
  /** everything below a cluster too: its nodes, node groups and events */
  clusters: ['ovks', 'clusters'] as const,
  versions: ['ovks', 'versions'] as const,
  info: ['ovks', 'info'] as const,
  engine: ['engine', 'catalog'] as const,
  provider: ['provider', 'catalog'] as const,
};

function useList<T>(key: QueryKey, fn: () => Promise<T>, enabled = true) {
  const { interval } = useAutoRefresh();
  return useQuery({ queryKey: key, queryFn: fn, refetchInterval: interval, enabled });
}

export function useInfo() {
  const api = useApi();
  return useList<Info>(keys.info, async () => (await api.ovks.GET('/v1/info')).data!);
}

/** The catalog of versions, the newest first. */
export function useVersions() {
  const api = useApi();
  return useList<KubernetesVersion[]>(keys.versions, async () => (await api.ovks.GET('/v1/kubernetes-versions')).data!.sort((a, b) => compareVersions(a.version, b.version)));
}

export function useClusters() {
  const api = useApi();
  return useList<Cluster[]>(keys.clusters, async () => (await api.ovks.GET('/v1/clusters')).data!);
}

/** One cluster; the list entry is the placeholder so the page renders at once. */
export function useCluster(id: string) {
  const api = useApi();
  const { interval } = useAutoRefresh();
  const list = useQueryClient().getQueryData<Cluster[]>(keys.clusters);
  return useQuery<Cluster>({
    queryKey: [...keys.clusters, id],
    queryFn: async () => (await api.ovks.GET('/v1/clusters/{cluster_id}', { params: { path: { cluster_id: id } } })).data!,
    placeholderData: list?.find((c) => c.id === id),
    // it is gone: nothing more to ask for
    refetchInterval: (q) => (isNotFound(q.state.error) ? false : interval),
    retry: false,
  });
}

/** Reads a cluster again with all that its page shows: how many nodes there are is in several places of it. */
export function useRefreshCluster(id: string) {
  const queries = useQueryClient();
  return () => void queries.invalidateQueries({ queryKey: [...keys.clusters, id] });
}

export const isNotFound = (e: unknown) => e instanceof ApiError && e.status === 404;

export function useNodeGroups(cluster: string) {
  const api = useApi();
  return useList<NodeGroup[]>([...keys.clusters, cluster, 'node-groups'], async () => (await api.ovks.GET('/v1/clusters/{cluster_id}/node-groups', { params: { path: { cluster_id: cluster } } })).data!);
}

export function useNodes(cluster: string) {
  const api = useApi();
  return useList<Node[]>([...keys.clusters, cluster, 'nodes'], async () => (await api.ovks.GET('/v1/clusters/{cluster_id}/nodes', { params: { path: { cluster_id: cluster } } })).data!);
}

/** The backups of a cluster, the newest first. */
export function useBackups(cluster: string) {
  const api = useApi();
  return useList<Backup[]>([...keys.clusters, cluster, 'backups'], async () => (await api.ovks.GET('/v1/clusters/{cluster_id}/backups', { params: { path: { cluster_id: cluster } } })).data!);
}

/** The application load balancers of a cluster; only asked for when the service makes any. */
export function useLoadBalancers(cluster: string) {
  const api = useApi();
  const enabled = useInfo().data?.application_load_balancers ?? false;
  const list = useList<LoadBalancer[]>(
    [...keys.clusters, cluster, 'load-balancers'],
    async () => (await api.ovks.GET('/v1/clusters/{cluster_id}/load-balancers', { params: { path: { cluster_id: cluster } } })).data!,
    enabled,
  );
  return { enabled, ...list };
}

/** The last events of all clusters, the newest first; twice as often as the lists. */
export function useAllEvents(limit: number) {
  const api = useApi();
  const { interval } = useAutoRefresh();
  return useQuery<ClusterEvent[]>({
    queryKey: [...keys.clusters, 'all-events', limit],
    queryFn: async () => (await api.ovks.GET('/v1/events', { params: { query: { limit } } })).data!,
    refetchInterval: interval && interval / 2,
  });
}

export const EVENTS_LIMIT = 200;

/** The last events of a cluster, the newest first. */
export function useEvents(cluster: string) {
  const api = useApi();
  return useList<ClusterEvent[]>(
    [...keys.clusters, cluster, 'events'],
    async () => (await api.ovks.GET('/v1/clusters/{cluster_id}/events', { params: { path: { cluster_id: cluster }, query: { limit: EVENTS_LIMIT } } })).data!,
  );
}

/** A catalog of the BFF: names for ids and the choices of the dialogs. Without it the UI shows and takes ids. */
function useCatalog<T>(key: readonly string[], path: string) {
  const { state, refreshToken } = useAuth();
  const token = state.status === 'ready' ? state.token : '';
  return useQuery({
    queryKey: key,
    queryFn: async (): Promise<T> => {
      const r = await fetch(path, { headers: { 'X-Auth-Token': token } });
      const body = await r.json().catch(() => null);
      if (r.status === 401) refreshToken();
      if (!r.ok) throw ApiError.fromBody(r.status, body);
      return body as T;
    },
    enabled: !!token,
    retry: false,
    staleTime: 30_000,
  });
}

export type EngineKind = Exclude<keyof EngineCatalog, 'unavailable'>;

export function useEngine() {
  const q = useCatalog<EngineCatalog>(keys.engine, './api/engine/catalog');
  const d = q.data;
  const names = new Map<string, string>();
  for (const list of [d?.clusters, d?.vnicProfiles, d?.templates] as (EngineItem[] | undefined)[]) for (const x of list ?? []) names.set(x.id, x.name);
  /** whether there is a list to choose from; while it loads there will be */
  const has = (kind: EngineKind) => (d ? !d.unavailable.includes(kind) : !q.isError);
  /** the vNIC profiles to choose from: those of the groups of ovirt-autoscaling go with the groups */
  const profiles = (d?.vnicProfiles ?? []).filter((p) => !p.managed);
  const several = new Set(profiles.map((p) => p.dataCenter)).size > 1;
  const profileLabel = (p: EngineVnicProfile) => {
    const of = [p.network, several && p.dataCenter].filter(Boolean).join(', ');
    return of ? `${p.name} (${of})` : p.name;
  };
  /** the name of the cluster of oVirt where the VMs from a template run when nobody says otherwise */
  const homeOf = (template: string | undefined) => d?.templates.find((x) => x.id === template)?.cluster;
  return { ...q, names, has, profiles, profileLabel, homeOf };
}

export function useProvider() {
  const q = useCatalog<ProviderCatalog>(keys.provider, './api/provider/catalog');
  const d = q.data;
  return {
    ...q,
    available: !q.isError,
    networks: new Map((d?.networks ?? []).map((x) => [x.id, x])),
    subnets: new Map((d?.subnets ?? []).map((x) => [x.id, x])),
    routers: new Map((d?.routers ?? []).map((x) => [x.id, x])),
  };
}

/**
 * Mutation with a toast on success, invalidating the given collections.
 * Errors are returned to the caller (dialogs show them inline).
 */
export function useApiMutation<A, R>(fn: (args: A) => Promise<R>, opts: { invalidate: QueryKey[]; success?: (args: A, result: R) => string }) {
  const qc = useQueryClient();
  const notify = useNotify();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result, args) => {
      await Promise.all(opts.invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      if (opts.success) notify.success(opts.success(args, result));
    },
  });
}
