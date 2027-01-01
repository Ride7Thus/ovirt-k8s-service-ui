import { FormSelect, FormSelectOption } from '@patternfly/react-core';
import { useState } from 'react';
import type { Cluster, Node } from '@k8s-ui/shared';
import { useNodeGroups, useNodes, useRefreshCluster } from '../../app/data';
import { formatTime } from '../../app/format';
import { LifecycleLabel, Mono, Muted, NameLink, NodeState } from '../../components/Bits';
import { ExternalLink, target } from '../../components/External';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';

/** The nodes of a cluster. Nothing is done to them here: ovirt-autoscaling manages the VMs. */
export function NodesTab({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const nodes = useNodes(cluster.id);
  const groups = useNodeGroups(cluster.id);
  const refresh = useRefreshCluster(cluster.id);
  // '' all, 'control-plane', or the id of a node group
  const [filter, setFilter] = useState('');
  const groupName = (n: Node) => (n.node_group_id ? (groups.data?.find((g) => g.id === n.node_group_id)?.name ?? n.node_group_id) : '');
  const rows = nodes.data?.filter((n) => !filter || (filter === 'control-plane' ? n.role === 'control-plane' : n.node_group_id === filter));

  const columns: Column<Node>[] = [
    { key: 'name', title: t('common.name'), render: (n) => <ExternalLink to={target.vm(n.name)} id={n.vm_id}>{n.name}</ExternalLink>, sort: (n) => n.name, nowrap: true },
    { key: 'role', title: t('node.role'), render: (n) => n.role, sort: (n) => n.role, nowrap: true },
    { key: 'group', title: t('node.group'), render: (n) => (n.node_group_id ? <NameLink to={`/clusters/${cluster.id}/node-groups`}>{groupName(n)}</NameLink> : <Muted>—</Muted>), sort: groupName },
    { key: 'lifecycle', title: t('node.lifecycle'), render: (n) => <LifecycleLabel state={n.lifecycle_state} />, sort: (n) => n.lifecycle_state },
    { key: 'kubernetes', title: 'Kubernetes', render: (n) => <NodeState node={n} />, sort: (n) => (n.kubernetes_ready ? 'Ready' : n.bootstrap_state), width: 25 },
    { key: 'kubelet', title: t('node.kubelet'), render: (n) => n.kubelet_version ?? <Muted>—</Muted>, sort: (n) => n.kubelet_version },
    { key: 'ip', title: t('node.ip'), render: (n) => (n.internal_ip ? <Mono>{n.internal_ip}</Mono> : <Muted>—</Muted>), sort: (n) => n.internal_ip },
    { key: 'created', title: t('common.createdAt'), render: (n) => formatTime(n.created_at), sort: (n) => n.created_at, nowrap: true },
  ];
  return (
    <ResourceList
      id="nodes"
      compact
      rows={rows}
      rowId={(n) => n.vm_id}
      columns={columns}
      isLoading={nodes.isLoading}
      error={nodes.error}
      onRetry={() => nodes.refetch()}
      onRefresh={refresh}
      searchText={(n) => `${n.name} ${n.vm_id} ${n.internal_ip ?? ''} ${groupName(n)}`}
      emptyTitle={t('node.empty')}
      emptyBody={t('node.emptyBody')}
      actions={() => (
        <FormSelect id="nodes-filter" aria-label={t('node.group')} value={filter} onChange={(_e, v) => setFilter(v)} style={{ width: 200 }}>
          <FormSelectOption value="" label={t('node.all')} />
          <FormSelectOption value="control-plane" label="control-plane" />
          {(groups.data ?? []).map((g) => (
            <FormSelectOption key={g.id} value={g.id} label={g.name} />
          ))}
        </FormSelect>
      )}
    />
  );
}
