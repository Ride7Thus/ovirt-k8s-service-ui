import { Button, Checkbox, FormGroup, NumberInput } from '@patternfly/react-core';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Cluster, KubernetesVersion, NodeGroup } from '@k8s-ui/shared';
import { Alert } from '../../components/Alert';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useEngine, useInfo, useNodeGroups, useNodes, useRefreshCluster, useVersions } from '../../app/data';
import { sizeText } from '../../app/format';
import { Capacity, Muted, StatusLabel, Tag, TagChips } from '../../components/Bits';
import { Fields } from '../../components/Details';
import { ExternalLink, target } from '../../components/External';
import { ConfirmRemove, FormModal } from '../../components/Dialogs';
import { fieldError, fieldNote } from '../../components/fields';
import { Hinted } from '../../components/Hint';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { groupBody, groupChanges, groupErrors, GroupFields, groupForm, isResized, isValid, newGroup, roomOf, type GroupForm } from './groupForm';

/** The node group of the wizard that was refused after its cluster was made: goes with the navigation. */
export interface GroupDraft {
  form: GroupForm;
  error: string;
}

type Dialog = { kind: 'new'; form?: GroupForm } | { kind: 'edit' | 'scale' | 'upgrade' | 'remove'; group: NodeGroup };

const taintText = (x: NodeGroup['taints'][number]) => `${x.key}${x.value ? `=${x.value}` : ''}:${x.effect}`;

export function NodeGroupsTab({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const draft = location.state as GroupDraft | null;
  const groups = useNodeGroups(cluster.id);
  const versions = useVersions();
  const images = versions.data?.find((v) => v.version === cluster.kubernetes_version)?.images ?? [];
  const refresh = useRefreshCluster(cluster.id);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const closed = cluster.status === 'FAILED' || cluster.status === 'DELETING';

  const columns: Column<NodeGroup>[] = [
    { key: 'name', title: t('common.name'), render: (g) => g.name, sort: (g) => g.name, nowrap: true },
    {
      key: 'status',
      title: t('common.status'),
      render: (g) => (
        <>
          <StatusLabel status={g.status} />
          {g.status_reason && <div className="k8s-reason">{g.status_reason}</div>}
        </>
      ),
      sort: (g) => g.status,
      width: 25,
    },
    {
      key: 'nodes',
      title: t('cluster.nodes'),
      render: (g) => <Capacity ready={g.nodes_ready} desired={g.scaling.desired_size} max={g.scaling.max_size} testId={`capacity-${g.name}`} />,
      sort: (g) => g.scaling.desired_size,
    },
    { key: 'limits', title: t('group.limits'), render: (g) => (
        <>
          {g.scaling.min_size} – {g.scaling.max_size}
          {g.autoscaling && (
            <div>
              <Tag color="green">{t('group.autoscaling')}</Tag>
            </div>
          )}
        </>
      ),
       sort: (g) => g.scaling.max_size, nowrap: true },
    {
      key: 'image',
      title: t('group.image'),
      render: (g) => (
        <>
          {g.os}, {g.platform_version}
          {g.upgrade_available && (
            <div>
              <Tag color="blue">{t('group.upgradeAvailable')}</Tag>
            </div>
          )}
        </>
      ),
      sort: (g) => `${g.os} ${g.platform_version}`,
      nowrap: true,
    },
    {
      key: 'asg',
      title: t('cluster.asgId'),
      render: (g) => (g.autoscaling_group_id ? <ExternalLink to={target.autoscalingGroup(g.autoscaling_group_id)} id={g.autoscaling_group_id}>{g.autoscaling_group_name ?? g.autoscaling_group_id}</ExternalLink> : <Muted>—</Muted>),
      sort: (g) => g.autoscaling_group_name,
    },
    { key: 'size', title: t('group.size'), render: (g) => sizeText(g, t), sort: (g) => g.cpu, nowrap: true },
    { key: 'labels', title: t('group.labels'), render: (g) => <TagChips tags={g.labels} /> },
    { key: 'taints', title: t('group.taints'), render: (g) => <TagChips tags={Object.fromEntries(g.taints.map((x) => [taintText(x), '']))} /> },
  ];

  return (
    <>
      {draft && (
        <Alert
          variant="danger"
          isInline
          title={t('group.draftFailed')}
          style={{ marginBottom: 12 }}
          data-testid="group-draft"
          actionLinks={
            <Button variant="link" isInline onClick={() => setDialog({ kind: 'new', form: draft.form })} data-testid="group-draft-create">
              {t('group.create')}
            </Button>
          }
        >
          {draft.error}
        </Alert>
      )}
      <ResourceList
        id="node-groups"
        compact
        rows={groups.data}
        rowId={(g) => g.id}
        columns={columns}
        isLoading={groups.isLoading}
        error={groups.error}
        onRetry={() => groups.refetch()}
        onRefresh={refresh}
        searchText={(g) => [g.name, g.id, g.os, ...Object.entries(g.labels).map((x) => x.join('=')), ...g.taints.map(taintText)].join(' ')}
        emptyTitle={t('group.empty')}
        emptyBody={t('group.emptyBody')}
        actions={(sel) => {
          const off = !sel || sel.status === 'DELETING' || cluster.status === 'DELETING';
          const action = (kind: 'edit' | 'scale' | 'upgrade' | 'remove', label: string, possible = true) => (
            <Button variant="secondary" isDisabled={off || !possible} onClick={() => sel && setDialog({ kind, group: sel })} data-testid={`action-${kind}`}>
              {label}
            </Button>
          );
          return (
            <>
              <Button variant="secondary" isDisabled={closed} onClick={() => setDialog({ kind: 'new' })} data-testid="group-new">
                {t('common.new')}
              </Button>
              {action('edit', t('common.edit'))}
              {action('scale', t('group.scale'), !sel?.autoscaling)}
              {action('upgrade', t('group.upgrade'), sel?.upgrade_available)}
              {action('remove', t('common.remove'))}
            </>
          );
        }}
      />
      {(dialog?.kind === 'new' || dialog?.kind === 'edit') && (
        <GroupDialog
          cluster={cluster}
          group={dialog.kind === 'edit' ? dialog.group : undefined}
          form={dialog.kind === 'new' ? dialog.form : undefined}
          images={images}
          others={(groups.data ?? []).filter((g) => dialog.kind !== 'edit' || g.id !== dialog.group.id)}
          onClose={() => setDialog(null)}
          // the refused one is made now
          onSaved={() => draft && navigate(location.pathname, { replace: true, state: null })}
        />
      )}
      {dialog?.kind === 'scale' && <ScaleDialog group={dialog.group} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'upgrade' && <UpgradeDialog group={dialog.group} to={images.find((i) => i.os === dialog.group.os)?.patch} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveDialog cluster={cluster} group={dialog.group} onClose={() => setDialog(null)} />}
    </>
  );
}

function GroupDialog({
  cluster,
  group,
  form,
  images,
  others,
  onClose,
  onSaved,
}: {
  cluster: Cluster;
  group?: NodeGroup;
  form?: GroupForm;
  images: KubernetesVersion['images'];
  /** the other node groups of the cluster */
  others: NodeGroup[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const api = useApi();
  const room = roomOf(useInfo().data, cluster.control_plane.replicas, others);
  const engine = useEngine();
  const profile = engine.data?.vnicProfiles.find((p) => p.id === cluster.network.vnic_profile_id);
  const ovirtCluster = cluster.ovirt_cluster_id ? engine.names.get(cluster.ovirt_cluster_id) : engine.homeOf(images.find((i) => i.os === cluster.os)?.template_id);
  // the limit may come after the dialog is open: a field that is as it was follows it
  const initial = form ?? (group ? groupForm(group) : newGroup(room?.left));
  const [changed, setChanged] = useState<Partial<GroupForm>>({});
  const f = { ...initial, ...changed };
  const setF = (next: GroupForm) => setChanged(Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== initial[k as keyof GroupForm])));
  const errors = groupErrors(f, t, { taken: group ? [] : others.map((g) => g.name), room, group });
  const changes = group && groupChanges(f, group);

  const save = useApiMutation(
    async () =>
      group
        ? (await api.ovks.PATCH('/v1/node-groups/{node_group_id}', { params: { path: { node_group_id: group.id } }, body: changes! })).data!
        : (await api.ovks.POST('/v1/clusters/{cluster_id}/node-groups', { params: { path: { cluster_id: cluster.id } }, body: groupBody(f) })).data!,
    { invalidate: [keys.clusters], success: (_a, g) => t(group ? 'group.updated' : 'group.created', { name: g.name }) },
  );

  return (
    <FormModal
      id="group"
      title={group ? t('group.editTitle', { name: group.name }) : t('group.newTitle')}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined).then(onSaved)}
      canSubmit={isValid(errors) && (!changes || Object.keys(changes).length > 0)}
    >
      {!group && cluster.status === 'CREATING' && <Alert variant="info" isInline isPlain title={t('group.later')} data-testid="group-later" />}
      <GroupFields form={f} onChange={setF} errors={errors} cluster={{ os: cluster.os, images, ovirtCluster, vnicProfile: profile && engine.profileLabel(profile) }} room={room} existing={group} />
      {changes && isResized(changes) && <Alert variant="warning" isInline title={t('group.replaces')} data-testid="group-replaces" />}
    </FormModal>
  );
}

function ScaleDialog({ group, onClose }: { group: NodeGroup; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const { min_size: min, desired_size: now, max_size: max } = group.scaling;
  const [desired, setDesired] = useState(now);
  const outside = desired < min || desired > max;
  const save = useApiMutation(
    async () => (await api.ovks.PATCH('/v1/node-groups/{node_group_id}', { params: { path: { node_group_id: group.id } }, body: { scaling: { desired_size: desired } } })).data!,
    { invalidate: [keys.clusters], success: (_a, g) => t('group.scaled', { name: g.name, n: g.scaling.desired_size }) },
  );
  return (
    <FormModal id="scale" title={t('group.scaleTitle', { name: group.name })} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!outside && desired !== now} variant="small">
      <FormGroup label={t('group.desired')} fieldId="scale-desired">
        <NumberInput
          id="scale-desired"
          value={desired}
          min={min}
          max={max}
          onMinus={() => setDesired((d) => Math.max(min, d - 1))}
          onPlus={() => setDesired((d) => Math.min(max, d + 1))}
          onChange={(e) => setDesired(Number((e.target as HTMLInputElement).value.replace(/\D/g, '') || 0))}
          inputName="scale-desired"
          inputAriaLabel={t('group.desired')}
          minusBtnAriaLabel="−"
          plusBtnAriaLabel="+"
          validated={outside ? 'error' : 'default'}
        />
        {outside ? fieldError(t('group.range', { min, max }), 'desired') : fieldNote(t('group.scaleNow', { desired: now, n: group.nodes_ready, min, max }))}
      </FormGroup>
      {!outside && desired !== now && (
        <Alert variant={desired > now ? 'info' : 'warning'} isInline isPlain title={t(desired > now ? 'group.scaleUp' : 'group.scaleDown', { n: Math.abs(desired - now) })} data-testid="scale-change" />
      )}
    </FormModal>
  );
}

function UpgradeDialog({ group, to, onClose }: { group: NodeGroup; to: string | undefined; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const upgrade = useApiMutation(
    async () => (await api.ovks.POST('/v1/node-groups/{node_group_id}/upgrade', { params: { path: { node_group_id: group.id } } })).data!,
    { invalidate: [keys.clusters], success: (_a, g) => t('group.upgrading', { name: g.name }) },
  );
  return (
    <FormModal id="upgrade" title={t('group.upgradeTitle', { name: group.name })} isOpen onClose={onClose} onSubmit={() => upgrade.mutateAsync(undefined)} submitLabel={t('group.upgrade')} variant="small">
      <Fields
        columns={1}
        items={[
          [t('cluster.os'), group.os],
          [t('group.imageNow'), `Kubernetes ${group.platform_version}`],
          [t('group.imageNew'), `Kubernetes ${to ?? '…'}`],
        ]}
      />
      <Alert variant="warning" isInline title={t('group.replaces')}>
        {t('group.upgradeHelp')}
      </Alert>
    </FormModal>
  );
}

function RemoveDialog({ cluster, group, onClose }: { cluster: Cluster; group: NodeGroup; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const nodes = useNodes(cluster.id);
  const [force, setForce] = useState(false);
  const remove = useApiMutation(
    async () => (await api.ovks.DELETE('/v1/node-groups/{node_group_id}', { params: { path: { node_group_id: group.id }, query: force ? { force } : {} } })).data!,
    { invalidate: [keys.clusters], success: () => t('group.removing', { name: group.name }) },
  );
  return (
    <ConfirmRemove
      id="group-remove"
      title={t('group.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(undefined)}
      items={[group.name]}
      warning={t(force ? 'group.removeForce' : 'group.removeDrain', { n: nodes.data?.filter((x) => x.node_group_id === group.id).length ?? '…' })}
    >
      <div style={{ marginTop: 12 }}>
        <Hinted text={t('group.forceHelp')}>
          <Checkbox id="group-force" label={t('group.force')} isChecked={force} onChange={(_e, v) => setForce(v)} />
        </Hinted>
      </div>
    </ConfirmRemove>
  );
}
