// The fields of a node group, for its dialog and for the wizard of a cluster.
import { Checkbox, ExpandableSection, FormGroup, FormSelect, FormSelectOption, FlexItem, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import {
  checkLabels,
  checkName,
  checkScaling,
  checkTaints,
  checkUuid,
  type Info,
  type KubernetesVersion,
  type NodeGroup,
  type NodeGroupCreate,
  type NodeGroupUpdate,
  type Problem,
  type Sizes,
  type Taint,
  type TaintRow,
} from '@k8s-ui/shared';
import { useEngine } from '../../app/data';
import { problemText } from '../../app/format';
import { fieldError, ItemSelect, NumberField, TextField } from '../../components/fields';
import { hint, Hinted } from '../../components/Hint';
import { rowId, RowsEditor } from '../../components/RowsEditor';
import { tagRows, TagsEditor, type TagRow } from '../../components/TagsEditor';
import { useT, type T } from '../../i18n';

export interface GroupForm {
  name: string;
  /** '' for the one of the cluster */
  os: string;
  min: string;
  desired: string;
  max: string;
  autoscaling: boolean;
  cpu: string;
  memory: string;
  disk: string;
  labels: TagRow[];
  taints: (TaintRow & { id: number })[];
  /** '' for the one of the cluster */
  ovirtCluster: string;
  vnicProfile: string;
}

export function groupForm(g?: NodeGroup): GroupForm {
  if (!g) return { name: 'default', os: '', min: '1', desired: '2', max: '5', autoscaling: false, cpu: '4', memory: '8', disk: '60', labels: [], taints: [], ovirtCluster: '', vnicProfile: '' };
  return {
    name: g.name,
    os: g.os,
    min: String(g.scaling.min_size),
    desired: String(g.scaling.desired_size),
    max: String(g.scaling.max_size),
    autoscaling: g.autoscaling,
    cpu: String(g.cpu),
    memory: String(g.memory_gb),
    disk: String(g.disk_size_gb),
    labels: tagRows(g.labels),
    taints: g.taints.map((x) => ({ id: rowId(), key: x.key, value: x.value ?? '', effect: x.effect })),
    ovirtCluster: g.ovirt_cluster_id ?? '',
    vnicProfile: g.vnic_profile_id ?? '',
  };
}

const sizes = (f: GroupForm): Sizes => ({ min_size: Number(f.min), desired_size: Number(f.desired), max_size: Number(f.max) });

/** How many workers a thin cluster, one with a single control plane node, can have, and how many of them a node group. */
export interface Room {
  limit: number;
  left: number;
}

/** null: there is no limit, or it is not known yet; the service checks it anyway. */
export function roomOf(info: Info | undefined, replicas: number, others: NodeGroup[] = []): Room | null {
  if (replicas !== 1 || !info) return null;
  const limit = info.thin_cluster_max_nodes;
  const taken = others.filter((g) => g.status !== 'DELETING').reduce((sum, g) => sum + g.scaling.max_size, 0);
  return { limit, left: Math.max(limit - taken, 0) };
}

/** A new group that fits into what is left of the limit, if there is one. */
export function newGroup(left = Infinity): GroupForm {
  const f = groupForm();
  const fit = (n: string) => String(Math.max(Math.min(Number(n), left), 1));
  return { ...f, desired: fit(f.desired), max: fit(f.max) };
}

/** Whether the service sets the desired size already: nobody else can then. */
export const follows = (f: GroupForm, g?: NodeGroup) => !!g?.autoscaling && f.autoscaling;

/** The texts of what is wrong, by the field; empty when the group can be sent. */
export function groupErrors(f: GroupForm, t: T, { taken = [], room, group: g }: { taken?: string[]; room?: Room | null; group?: NodeGroup } = {}) {
  const text = (p: Problem | undefined) => p && problemText(p, t);
  const errors: Partial<Record<keyof GroupForm, string>> = {};
  errors.name = text(checkName(f.name)) ?? (taken.includes(f.name) ? t('group.nameTaken') : undefined);
  for (const k of ['min', 'desired'] as const) if (!f[k]) errors[k] = t('common.required');
  for (const k of ['max', 'cpu', 'memory', 'disk'] as const) if (!(Number(f[k]) >= 1)) errors[k] = t('common.positive');
  const s = sizes(f);
  // the service moves it between the new limits
  const scaling = checkScaling(follows(f, g) ? { ...s, desired_size: s.max_size } : s);
  if (scaling && !errors.min && !errors.desired && !errors.max) errors[scaling.field === 'max_size' ? 'max' : 'desired'] = text(scaling.problem);
  // the limit may have been higher when the group was made
  if (room && Number(f.max) > Math.max(room.left, g?.scaling.max_size ?? 0)) errors.max ??= t('group.noRoom', { left: room.left, limit: room.limit });
  errors.labels = text(checkLabels(f.labels).problem);
  errors.taints = text(checkTaints(f.taints).problem);
  if (f.ovirtCluster) errors.ovirtCluster = text(checkUuid(f.ovirtCluster));
  if (f.vnicProfile) errors.vnicProfile = text(checkUuid(f.vnicProfile));
  return errors;
}

export const isValid = (errors: Partial<Record<string, string>>) => !Object.values(errors).some(Boolean);

export function groupBody(f: GroupForm): NodeGroupCreate {
  return {
    name: f.name,
    os: f.os || null,
    scaling: sizes(f),
    autoscaling: f.autoscaling,
    cpu: Number(f.cpu),
    memory_gb: Number(f.memory),
    disk_size_gb: Number(f.disk),
    labels: checkLabels(f.labels).values,
    taints: checkTaints(f.taints).taints,
    ovirt_cluster_id: f.ovirtCluster || null,
    vnic_profile_id: f.vnicProfile || null,
  };
}

const SIZE = ['cpu', 'memory_gb', 'disk_size_gb'] as const;

/** Only what differs from the group: a size that stays must not replace the nodes. */
export function groupChanges(f: GroupForm, g: NodeGroup): NodeGroupUpdate {
  const b = groupBody(f);
  const u: NodeGroupUpdate = {};
  const scaling = Object.fromEntries(Object.entries(b.scaling).filter(([k, v]) => g.scaling[k as keyof Sizes] !== v && !(k === 'desired_size' && follows(f, g))));
  if (Object.keys(scaling).length) u.scaling = scaling;
  if (f.autoscaling !== g.autoscaling) u.autoscaling = f.autoscaling;
  for (const k of SIZE) if (b[k] !== g[k]) u[k] = b[k];
  const plain = (taints: Taint[] = []) => JSON.stringify(taints.map((x) => [x.key, x.value ?? '', x.effect]));
  if (JSON.stringify(b.labels) !== JSON.stringify(g.labels)) u.labels = b.labels;
  if (plain(b.taints) !== plain(g.taints)) u.taints = b.taints;
  return u;
}

export const isResized = (u: NodeGroupUpdate) => SIZE.some((k) => u[k] !== undefined);

const EFFECTS: Taint['effect'][] = ['NoSchedule', 'PreferNoSchedule', 'NoExecute'];

export function GroupFields({
  form: f,
  onChange,
  errors,
  cluster,
  room,
  existing,
}: {
  form: GroupForm;
  onChange: (f: GroupForm) => void;
  errors: ReturnType<typeof groupErrors>;
  /** what its nodes can have: the images of the version, and what the cluster has, by name */
  cluster: { os: string; images: KubernetesVersion['images']; ovirtCluster?: string; vnicProfile?: string };
  room: Room | null;
  existing?: NodeGroup;
}) {
  const { t } = useT();
  const engine = useEngine();
  const [advanced, setAdvanced] = useState(!!(f.ovirtCluster || f.vnicProfile));
  const set = (patch: Partial<GroupForm>) => onChange({ ...f, ...patch });
  const asCluster = (name: string | undefined) => (name ? `${name} (${t('group.asCluster')})` : t('group.asCluster'));
  const number = (k: 'min' | 'desired' | 'max' | 'cpu' | 'memory' | 'disk', help?: string, note?: string) => (
    <NumberField id={`group-${k}`} label={t(`group.${k}`)} value={f[k]} onChange={(v) => set({ [k]: v })} error={errors[k]} help={help} note={note} isRequired isDisabled={k === 'desired' && follows(f, existing)} />
  );
  return (
    <>
      <TextField id="group-name" label={t('common.name')} value={f.name} onChange={(name) => set({ name })} error={errors.name} help={existing ? undefined : t('rule.name')} isRequired isDisabled={!!existing} />
      <FormGroup label={t('cluster.os')} labelIcon={hint(existing ? undefined : t('group.osHelp'))} fieldId="group-os">
        <FormSelect id="group-os" value={f.os} onChange={(_e, os) => set({ os })} isDisabled={!!existing} style={{ maxWidth: 320 }}>
          {existing ? (
            <FormSelectOption value={f.os} label={f.os} />
          ) : (
            [
              <FormSelectOption key="" value="" label={asCluster(cluster.os)} />,
              ...cluster.images.filter((i) => i.os !== cluster.os).map((i) => <FormSelectOption key={i.os} value={i.os} label={`${i.os} (Kubernetes ${i.patch})`} />),
            ]
          )}
        </FormSelect>
      </FormGroup>
      <FormGroup fieldId="group-autoscaling">
        <Hinted text={t('group.autoscalingHelp')}>
          <Checkbox id="group-autoscaling" label={t('group.autoscaling')} isChecked={f.autoscaling} onChange={(_e, autoscaling) => set({ autoscaling })} />
        </Hinted>
      </FormGroup>
      {number('min')}
      {number('desired', f.autoscaling ? t(follows(f, existing) ? 'group.desiredFollows' : 'group.desiredStart') : undefined)}
      {number('max', undefined, room ? t('group.room', { left: room.left, limit: room.limit }) : undefined)}
      {number('cpu')}
      {number('memory')}
      {number('disk', t('group.diskHelp'))}
      <FormGroup label={t('group.labels')} role="group" fieldId="group-labels">
        <TagsEditor id="group-labels" rows={f.labels} onChange={(labels) => set({ labels })} errorRow={checkLabels(f.labels).row} addLabel={t('pairs.addLabel')} />
        {errors.labels ? fieldError(errors.labels, 'labels') : null}
      </FormGroup>
      <FormGroup label={t('group.taints')} labelIcon={hint(t('group.taintsHelp'))} role="group" fieldId="group-taints">
        <RowsEditor
          id="group-taints"
          rows={f.taints}
          onChange={(taints) => set({ taints })}
          make={() => ({ key: '', value: '', effect: 'NoSchedule' as const })}
          addLabel={t('pairs.addTaint')}
          removeLabel={t('pairs.remove')}
          render={(r, i, update) => (
            <>
              <FlexItem flex={{ default: 'flex_2' }}>
                <TextInput id={`taint-key-${i}`} aria-label={t('pairs.key')} placeholder={t('pairs.key')} value={r.key} onChange={(_e, key) => update({ key })} validated={checkTaints(f.taints).row === i ? 'error' : 'default'} />
              </FlexItem>
              <FlexItem flex={{ default: 'flex_2' }}>
                <TextInput id={`taint-value-${i}`} aria-label={t('pairs.value')} placeholder={t('pairs.value')} value={r.value} onChange={(_e, value) => update({ value })} />
              </FlexItem>
              <FlexItem flex={{ default: 'flex_1' }}>
                <FormSelect id={`taint-effect-${i}`} aria-label={t('group.effect')} value={r.effect} onChange={(_e, v) => update({ effect: v as Taint['effect'] })}>
                  {EFFECTS.map((e) => (
                    <FormSelectOption key={e} value={e} label={e} />
                  ))}
                </FormSelect>
              </FlexItem>
            </>
          )}
        />
        {errors.taints ? fieldError(errors.taints, 'taints') : null}
      </FormGroup>
      {!existing && (
        <ExpandableSection toggleText={t('common.advanced')} isExpanded={advanced} onToggle={(_e, v) => setAdvanced(v)} data-testid="group-advanced" isIndented>
          <div style={{ display: 'grid', gap: 10 }}>
            <FormGroup label={t('cluster.ovirtCluster')} fieldId="group-ovirt-cluster">
              <ItemSelect id="group-ovirt-cluster" value={f.ovirtCluster} onChange={(ovirtCluster) => set({ ovirtCluster })} items={engine.data?.clusters ?? []} available={engine.has('clusters')} loading={engine.isLoading} empty={asCluster(cluster.ovirtCluster)} />
              {errors.ovirtCluster ? fieldError(errors.ovirtCluster, 'ovirt-cluster') : null}
            </FormGroup>
            <FormGroup label={t('cluster.vnicProfile')} labelIcon={hint(t('group.vnicHelp'))} fieldId="group-vnic">
              <ItemSelect
                id="group-vnic"
                value={f.vnicProfile}
                onChange={(vnicProfile) => set({ vnicProfile })}
                items={engine.profiles}
                available={engine.has('vnicProfiles')}
                loading={engine.isLoading}
                empty={asCluster(cluster.vnicProfile)}
                label={engine.profileLabel}
              />
              {errors.vnicProfile ? fieldError(errors.vnicProfile, 'vnic') : null}
            </FormGroup>
          </div>
        </ExpandableSection>
      )}
    </>
  );
}
