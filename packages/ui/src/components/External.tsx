// Links to objects outside of this UI: in WebAdmin and in the UIs of
// ovirt-autoscaling and ovirt-provider-ovn. Embedded, a click asks the plugin
// to open the page in WebAdmin; a new tab, or this UI on its own, takes the href.
import type { MouseEvent, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Cluster, EngineVnicProfile } from '@k8s-ui/shared';
import { useNodeGroups, useNodes } from '../app/data';
import { openInWebAdmin, useAuth } from '../app/auth';
import { Mono } from './Bits';

export interface Target {
  /** the history token of WebAdmin */
  place: string;
  /** the UI behind this place, with the address in it */
  ui?: { path: string; hash: string };
}

const q = encodeURIComponent;
const autoscaling = (hash: string): Target => ({ place: 'autoscaling', ui: { path: '/ovirt-autoscaling-ui/', hash } });
const ovn = (hash: string): Target => ({ place: 'ovn', ui: { path: '/ovirt-provider-ovn-ui/', hash } });

export const target = {
  // the list with only this one, where all the actions on it are
  vm: (name: string): Target => ({ place: `vms;search=${q(name)}` }),
  ovirtCluster: (name: string): Target => ({ place: `clusters-general;name=${q(name)}` }),
  template: (name: string): Target => ({ place: `templates-general;name=${q(name)}` }),
  // WebAdmin has no address for one disk: this is the list with only this one
  disk: (name: string): Target => ({ place: `disks;search=${q(name)}` }),
  vnicProfile: (p: EngineVnicProfile): Target => ({
    place: `vnicProfiles-virtual_machines;name=${q(p.name)}${p.dataCenter ? `;dataCenter=${q(p.dataCenter)}` : ''}${p.network ? `;network=${q(p.network)}` : ''}`,
  }),
  autoscalingGroup: (id: string) => autoscaling(`#/groups/${q(id)}`),
  loadBalancer: (id: string) => ovn(`#/load-balancers/${q(id)}`),
  floatingIp: (id: string) => ovn(`#/floating-ips/${q(id)}`),
  network: (id: string) => ovn(`#/networks/${q(id)}`),
  subnet: (id: string) => ovn(`#/subnets/${q(id)}`),
};

/** Whether the UI is installed next to this one; asked once. */
function useInstalled(path: string | undefined): boolean {
  const r = useQuery({
    queryKey: ['installed', path],
    queryFn: async () => (await fetch(`${path}healthz`)).ok,
    enabled: !!path,
    staleTime: Infinity,
    retry: false,
  });
  return !path || r.data === true;
}

/** The name of an object as a link to it, its id in the tooltip; plain text when its UI is not installed. */
export function ExternalLink({ to, id, children, testId }: { to: Target; id?: string; children: ReactNode; testId?: string }) {
  const { embedded } = useAuth();
  const installed = useInstalled(to.ui?.path);
  if (!installed) {
    return (
      <span title={id} data-testid={testId}>
        {children}
      </span>
    );
  }
  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (!embedded || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    openInWebAdmin(to);
  };
  return (
    <a href={to.ui ? to.ui.path + to.ui.hash : `/ovirt-engine/webadmin/#${to.place}`} target="_blank" rel="noopener" title={id} onClick={onClick} data-testid={testId}>
      {children}
    </a>
  );
}

/** The objects of a cluster that its problems name by their ids. */
export function ResourceIds({ cluster: c, ids }: { cluster: Cluster; ids: string[] }) {
  const nodes = useNodes(c.id);
  const groups = useNodeGroups(c.id);
  const one = (id: string): ReactNode => {
    const r = c.resources;
    const node = nodes.data?.find((n) => n.vm_id === id);
    const group = groups.data?.find((g) => g.id === id || g.autoscaling_group_id === id);
    const found: [Target, string] | undefined = node
      ? [target.vm(node.name), node.name]
      : group?.autoscaling_group_id
        ? [target.autoscalingGroup(group.autoscaling_group_id), group.name]
        : id === r.autoscaling_group_id
          ? [target.autoscalingGroup(id), r.autoscaling_group_name ?? id]
          : id === r.load_balancer_id
            ? [target.loadBalancer(id), r.load_balancer_name ?? id]
            : id === r.floating_ip_id
              ? [target.floatingIp(id), addressOf(c) ?? id]
              : id === r.data_disk_id && r.data_disk_name
                ? [target.disk(r.data_disk_name), r.data_disk_name]
                : undefined;
    return found ? <ExternalLink to={found[0]} id={id}>{found[1]}</ExternalLink> : <Mono>{id}</Mono>;
  };
  return (
    <>
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 && ', '}
          {one(id)}
        </span>
      ))}
    </>
  );
}

/** The address of the API of a cluster: its floating IP. */
export function addressOf(c: Cluster): string | undefined {
  return c.endpoint ? new URL(c.endpoint).hostname : undefined;
}
