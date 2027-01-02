// "Create cluster": the cluster and, unless it is turned off, its first node group.
import { AlertActionLink, Checkbox, CodeBlock, CodeBlockCode, ExpandableSection, Form, FormGroup, FormSelect, FormSelectOption, Modal, ModalVariant, Radio, ToggleGroup, ToggleGroupItem, Wizard, WizardHeader, WizardStep } from '@patternfly/react-core';
import { useState, type ReactNode } from 'react';
import { stringify } from 'yaml';
import {
  ApiError,
  checkCidr,
  checkName,
  checkOverlap,
  checkTags,
  checkUuid,
  errorMessage,
  POD_PREFIX,
  SERVICE_PREFIX,
  sshKeys,
  type Cluster,
  type ClusterCreate,
  type NodeGroupCreate,
  type Problem,
  type ProviderRouter,
  type ProviderSubnet,
} from '@k8s-ui/shared';
import { Alert } from '../../components/Alert';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useClusters, useEngine, useInfo, useProvider, useVersions } from '../../app/data';
import { clusterType, problemText, sizeText } from '../../app/format';
import { Mono, TagChips, YesNo } from '../../components/Bits';
import { Fields } from '../../components/Details';
import { fieldError, fieldWarning, ItemSelect, Narrow, NumberField, SshKeysField, TextField } from '../../components/fields';
import { hint, Hinted } from '../../components/Hint';
import { ErrorAlert } from '../../components/States';
import { TagsEditor, type TagRow } from '../../components/TagsEditor';
import { useT } from '../../i18n';
import { groupBody, groupErrors, GroupFields, groupForm, isValid, roomOf } from '../nodes/groupForm';
import type { GroupDraft } from '../nodes/NodeGroups';

const REPLICAS = [1, 3, 5] as const;

interface ClusterForm {
  name: string;
  /** '' for the newest */
  version: string;
  /** '' for the default one of the version */
  os: string;
  ovirtCluster: string;
  protect: boolean;
  tags: TagRow[];
  vnic: string;
  subnet: string;
  /** '' for the subnet of the nodes */
  vipSubnet: string;
  external: string;
  pods: string;
  services: string;
  replicas: (typeof REPLICAS)[number];
  cpu: string;
  memory: string;
  disk: string;
  ssh: string;
}

const EMPTY: ClusterForm = {
  name: '',
  version: '',
  os: '',
  ovirtCluster: '',
  protect: false,
  tags: [],
  vnic: '',
  subnet: '',
  vipSubnet: '',
  external: '',
  pods: '10.244.0.0/16',
  services: '10.96.0.0/12',
  replicas: 1,
  cpu: '2',
  memory: '4',
  disk: '40',
  ssh: '',
};

/** Where a field of the form is: its step, and its path in the request, which the errors of the service name. */
const PLACE: Record<keyof ClusterForm, [step: number, path: string]> = {
  name: [0, 'name'],
  version: [0, 'kubernetes_version'],
  os: [0, 'os'],
  ovirtCluster: [0, 'ovirt_cluster_id'],
  protect: [0, 'deletion_protection'],
  tags: [0, 'tags'],
  vnic: [1, 'network.vnic_profile_id'],
  subnet: [1, 'network.subnet_id'],
  vipSubnet: [1, 'network.vip_subnet_id'],
  external: [1, 'network.external_network_id'],
  pods: [1, 'network.pod_cidr'],
  services: [1, 'network.service_cidr'],
  replicas: [2, 'control_plane.replicas'],
  cpu: [2, 'control_plane.cpu'],
  memory: [2, 'control_plane.memory_gb'],
  disk: [2, 'control_plane.disk_size_gb'],
  ssh: [2, 'ssh_authorized_keys'],
};
const REVIEW = 4;

type FieldErrors = Partial<Record<keyof ClusterForm, string>>;

/** The errors of a 422 by the field of the form. */
function refusedFields(e: unknown): FieldErrors {
  const out: FieldErrors = {};
  if (e instanceof ApiError)
    for (const { field, message } of e.fields) {
      const at = (Object.keys(PLACE) as (keyof ClusterForm)[]).find((k) => field === PLACE[k][1] || field.startsWith(`${PLACE[k][1]}.`));
      if (at) out[at] ??= message;
    }
  return out;
}

export function CreateClusterWizard({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Cluster, draft: GroupDraft | null) => void }) {
  const { t } = useT();
  const api = useApi();
  const clusters = useClusters();
  const versions = useVersions();
  const info = useInfo();
  const engine = useEngine();
  const provider = useProvider();

  const [f, setF] = useState(EMPTY);
  const [group, setGroup] = useState(() => groupForm());
  const [withGroup, setWithGroup] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [review, setReview] = useState<'table' | 'yaml'>('table');
  const [error, setError] = useState<unknown>(null);
  const [refused, setRefused] = useState<FieldErrors>({});
  // PF keeps the current step to itself: with another key the wizard opens at the step of the error
  const [start, setStart] = useState({ key: 0, step: 0 });

  const set = (patch: Partial<ClusterForm>) => {
    setF((x) => ({ ...x, ...patch }));
    // what the service said is about the old value
    setRefused((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !(k in patch))));
  };

  const available = (versions.data ?? []).filter((v) => v.status === 'available');
  const version = f.version || available[0]?.version || '';
  const chosen = available.find((v) => v.version === version);
  const os = f.os || chosen?.default_os || '';
  const home = engine.homeOf(chosen?.images.find((i) => i.os === os)?.template_id);
  const supported = info.data?.control_plane_replicas ?? [1];
  const typeHelp = (n: number) => `${t(clusterType(n))}: ${n === 1 ? t('wizard.thinHelp', { n: info.data?.thin_cluster_max_nodes ?? '…' }) : t('wizard.replicasMany', { n: (n - 1) / 2 })}`;
  const profile = engine.data?.vnicProfiles.find((p) => p.id === f.vnic);
  const subnet = provider.subnets.get(f.subnet);
  const vipSubnet = provider.subnets.get(f.vipSubnet);
  /** the router that leads out of a subnet */
  const routerOf = (s: ProviderSubnet | undefined): ProviderRouter | undefined => s?.routerIds.map((id) => provider.routers.get(id)).find((r) => r?.externalNetworkId);
  const router = routerOf(subnet);
  const tags = checkTags(f.tags);
  const ssh = sshKeys(f.ssh);

  const text = (p: Problem | undefined) => p && problemText(p, t);
  const id = (v: string) => (v ? text(checkUuid(v)) : undefined);
  const needed = (v: string) => (v ? id(v) : t('common.required'));
  const atLeast = (v: string, n: number) => (Number(v) >= n ? undefined : t('common.atLeast', { n }));
  const others = [
    { name: t('cluster.subnet'), cidr: subnet?.cidr },
    { name: t('cluster.vipSubnet'), cidr: vipSubnet?.cidr },
  ];
  const wrong: FieldErrors = {
    name: text(checkName(f.name)) ?? (clusters.data?.some((c) => c.name === f.name) ? t('cluster.nameTaken') : undefined),
    version: version ? undefined : t('common.required'),
    ovirtCluster: id(f.ovirtCluster),
    tags: text(tags.problem),
    vnic: needed(f.vnic),
    subnet: needed(f.subnet),
    vipSubnet: id(f.vipSubnet),
    external: needed(f.external),
    pods: text(checkCidr(f.pods, POD_PREFIX) ?? checkOverlap(f.pods, others)),
    services: text(checkCidr(f.services, SERVICE_PREFIX) ?? checkOverlap(f.services, [...others, { name: t('cluster.podCidr'), cidr: f.pods }])),
    cpu: atLeast(f.cpu, 2),
    memory: atLeast(f.memory, 2),
    disk: atLeast(f.disk, 1),
    ssh: text(ssh.problem),
  };
  const room = roomOf(info.data, f.replicas);
  const groupWrong = groupErrors(group, t, { room });
  const stepOk = (step: number) => (step === 3 ? !withGroup || isValid(groupWrong) : !(Object.keys(wrong) as (keyof ClusterForm)[]).some((k) => PLACE[k][0] === step && wrong[k]));
  /** an empty required field is not a mistake yet */
  const shown = (k: keyof ClusterForm) => refused[k] ?? (f[k] === '' ? undefined : wrong[k]);

  const body = (): ClusterCreate => ({
    name: f.name,
    kubernetes_version: version,
    os,
    control_plane: { replicas: f.replicas, cpu: Number(f.cpu), memory_gb: Number(f.memory), disk_size_gb: Number(f.disk) },
    network: {
      vnic_profile_id: f.vnic,
      subnet_id: f.subnet,
      vip_subnet_id: f.vipSubnet || null,
      external_network_id: f.external,
      pod_cidr: f.pods.trim(),
      service_cidr: f.services.trim(),
    },
    ovirt_cluster_id: f.ovirtCluster || null,
    ssh_authorized_keys: ssh.keys,
    deletion_protection: f.protect,
    tags: tags.values,
  });

  const create = useApiMutation(
    async (): Promise<{ cluster: Cluster; draft: GroupDraft | null }> => {
      const cluster = (await api.ovks.POST('/v1/clusters', { body: body() })).data!;
      try {
        if (withGroup) await api.ovks.POST('/v1/clusters/{cluster_id}/node-groups', { params: { path: { cluster_id: cluster.id } }, body: groupBody(group) });
        return { cluster, draft: null };
      } catch (e) {
        // the cluster is there: its page offers to try the group again
        return { cluster, draft: { form: group, error: errorMessage(e) } };
      }
    },
    { invalidate: [keys.clusters], success: (_a, r) => t('cluster.created', { name: r.cluster.name }) },
  );

  const submit = async () => {
    if (create.isPending) return;
    setError(null);
    try {
      const { cluster, draft } = await create.mutateAsync(undefined);
      onClose();
      onCreated(cluster, draft);
    } catch (e) {
      const fields = refusedFields(e);
      const steps = Object.keys(fields).map((k) => PLACE[k as keyof ClusterForm][0]);
      setRefused(fields);
      setError(e);
      if (steps.length) setStart((x) => ({ key: x.key + 1, step: Math.min(...steps) }));
    }
  };

  const pickSubnet = (s: string) => {
    const r = routerOf(provider.subnets.get(s));
    const behind = provider.subnets.get(f.vipSubnet)?.routerIds.includes(r?.id ?? '');
    set({ subnet: s, ...(r ? { external: r.externalNetworkId! } : {}), ...(behind ? {} : { vipSubnet: '' }) });
  };

  const inNetwork = (s: ProviderSubnet) => !profile?.network || s.network === profile.network;
  // those that can be chosen first
  const subnets = [...provider.subnets.values()].sort((a, b) => Number(!routerOf(a)) - Number(!routerOf(b)) || a.name.localeCompare(b.name));
  const listed = subnets.filter((s) => showAll || inNetwork(s) || s.id === f.subnet);
  const routed = (s: ProviderSubnet): { text: string; ok: boolean } => {
    const r = routerOf(s);
    if (r) return { ok: true, text: t('wizard.routed', { router: r.name, network: provider.networks.get(r.externalNetworkId!)?.name ?? r.externalNetworkId! }) };
    return { ok: false, text: t(s.routerIds.length ? 'wizard.noGateway' : 'wizard.noRouter') };
  };

  /** a step: Next only when everything up to here is right */
  const step = (n: number, name: string, content: ReactNode) => (
    <WizardStep
      key={n}
      name={name}
      id={`wiz-${n + 1}`}
      isDisabled={Array.from({ length: n }, (_, i) => i).some((i) => !stepOk(i))}
      footer={{
        isNextDisabled: !stepOk(n) || create.isPending,
        nextButtonText: n === REVIEW ? t('wizard.create') : t('wizard.next'),
        nextButtonProps: { isLoading: create.isPending },
        backButtonText: t('wizard.back'),
        cancelButtonText: t('common.cancel'),
      }}
    >
      {error != null && (
        <div style={{ marginBottom: 12 }} data-testid="wizard-error">
          <ErrorAlert error={error} />
        </div>
      )}
      {n === REVIEW ? (
        content
      ) : (
        <Form isHorizontal onSubmit={(e) => e.preventDefault()}>
          {content}
        </Form>
      )}
    </WizardStep>
  );

  const errorOf = (k: keyof ClusterForm) => (shown(k) ? fieldError(shown(k), k) : null);

  const details = (
    <>
      <TextField id="wiz-name" label={t('common.name')} value={f.name} onChange={(name) => set({ name })} error={shown('name')} help={t('rule.name')} isRequired autoFocus />
      <FormGroup label={t('cluster.version')} fieldId="wiz-version" isRequired>
        <Narrow width={240}>
          <FormSelect id="wiz-version" value={version} onChange={(_e, v) => {
            set({ version: v, os: '' });
            setGroup((g) => ({ ...g, os: '' }));
          }}>
            {available.map((v) => (
              <FormSelectOption key={v.version} value={v.version} label={v.version} />
            ))}
          </FormSelect>
        </Narrow>
        {errorOf('version')}
      </FormGroup>
      <FormGroup label={t('cluster.os')} labelIcon={hint(t('wizard.osHelp'))} fieldId="wiz-os" isRequired>
        <Narrow width={240}>
          <FormSelect id="wiz-os" value={os} onChange={(_e, v) => set({ os: v })}>
            {(chosen?.images ?? []).map((i) => (
              <FormSelectOption key={i.os} value={i.os} label={`${i.os} (Kubernetes ${i.patch})`} />
            ))}
          </FormSelect>
        </Narrow>
        {errorOf('os')}
      </FormGroup>
      <FormGroup label={t('cluster.ovirtCluster')} labelIcon={hint(t('wizard.ovirtClusterHelp'))} fieldId="wiz-ovirt-cluster">
        <ItemSelect id="wiz-ovirt-cluster" value={f.ovirtCluster} onChange={(ovirtCluster) => set({ ovirtCluster })} items={engine.data?.clusters ?? []} available={engine.has('clusters')} loading={engine.isLoading} empty={home ? t('wizard.byDefault', { name: home }) : t('cluster.ofTemplate')} />
        {errorOf('ovirtCluster')}
      </FormGroup>
      <FormGroup fieldId="wiz-protection">
        <Hinted text={t('cluster.protectionHelp')}>
          <Checkbox id="wiz-protection" label={t('cluster.protection')} isChecked={f.protect} onChange={(_e, protect) => set({ protect })} />
        </Hinted>
      </FormGroup>
      <FormGroup label={t('cluster.tags')} role="group" fieldId="wiz-tags">
        <TagsEditor id="wiz-tags" rows={f.tags} onChange={(rows) => set({ tags: rows })} errorRow={tags.row} addLabel={t('pairs.addTag')} />
        {errorOf('tags')}
      </FormGroup>
    </>
  );

  const network = (
    <>
      {!provider.available && (
        <Alert
          variant="warning"
          isInline
          title={t('wizard.noProvider')}
          data-testid="wiz-no-provider"
          actionLinks={<AlertActionLink onClick={() => provider.refetch()}>{t('common.retry')}</AlertActionLink>}
        >
          {errorMessage(provider.error)}
        </Alert>
      )}
      <FormGroup label={t('cluster.vnicProfile')} fieldId="wiz-vnic" isRequired>
        <ItemSelect
          id="wiz-vnic"
          value={f.vnic}
          onChange={(vnic) => set({ vnic })}
          items={engine.profiles}
          available={engine.has('vnicProfiles')}
          loading={engine.isLoading}
          empty={t('wizard.choose')}
          label={engine.profileLabel}
        />
        {errorOf('vnic')}
      </FormGroup>
      <FormGroup label={t('cluster.subnet')} fieldId="wiz-subnet" role={provider.available ? 'radiogroup' : undefined} isRequired>
        {!provider.available ? (
          <ItemSelect id="wiz-subnet" value={f.subnet} onChange={pickSubnet} items={[]} available={false} loading={false} empty="" />
        ) : (
          <>
            <div className="k8s-choices" data-testid="wiz-subnets">
              {listed.map((s) => {
                const r = routed(s);
                return (
                  <Radio
                    key={s.id}
                    id={`wiz-subnet-${s.name}`}
                    name="wiz-subnet"
                    label={`${s.name} — ${s.cidr} (${s.network})`}
                    description={r.text}
                    isDisabled={!r.ok}
                    isChecked={f.subnet === s.id}
                    onChange={() => pickSubnet(s.id)}
                  />
                );
              })}
              {!listed.length && <span>{provider.isLoading ? t('common.loading') : t('wizard.noSubnets')}</span>}
            </div>
            {profile?.network && subnets.some((s) => !inNetwork(s)) && (
              <div style={{ marginTop: 6 }}>
                <Checkbox id="wiz-subnets-all" label={t('wizard.showAll')} isChecked={showAll} onChange={(_e, v) => setShowAll(v)} />
              </div>
            )}
          </>
        )}
        {errorOf('subnet')}
        {profile?.network && subnet && !inNetwork(subnet) ? fieldWarning(t('wizard.networkMismatch', { profile: profile.network, subnet: subnet.network }), 'network') : null}
      </FormGroup>
      <FormGroup label={t('cluster.vipSubnet')} labelIcon={hint(t('wizard.vipHelp'))} fieldId="wiz-vip-subnet">
        <ItemSelect
          id="wiz-vip-subnet"
          value={f.vipSubnet}
          onChange={(vipSubnet) => set({ vipSubnet })}
          items={router ? subnets.filter((s) => s.id !== f.subnet && s.routerIds.includes(router.id)) : []}
          available={provider.available}
          loading={provider.isLoading}
          empty={subnet ? `${subnet.name} — ${subnet.cidr} (${t('cluster.asNodes')})` : t('cluster.asNodes')}
          label={(s) => `${s.name} — ${s.cidr} (${s.network})`}
        />
        {errorOf('vipSubnet')}
      </FormGroup>
      <FormGroup label={t('cluster.externalNetwork')} labelIcon={hint(t('wizard.externalHelp'))} fieldId="wiz-external" isRequired>
        <ItemSelect id="wiz-external" value={f.external} onChange={(external) => set({ external })} items={[...provider.networks.values()].filter((n) => n.external)} available={provider.available} loading={provider.isLoading} empty={t('wizard.choose')} />
        {errorOf('external')}
      </FormGroup>
      {/* a mistake must not hide */}
      <ExpandableSection toggleText={t('common.advanced')} isExpanded={advanced || !!shown('pods') || !!shown('services')} onToggle={(_e, v) => setAdvanced(v)} data-testid="wiz-advanced" isIndented>
        <div style={{ display: 'grid', gap: 10 }}>
          <TextField id="wiz-pods" label={t('cluster.podCidr')} value={f.pods} onChange={(pods) => set({ pods })} error={refused.pods ?? wrong.pods} help={t('wizard.cidrHelp', { shortest: POD_PREFIX[0], longest: POD_PREFIX[1] })} isRequired strict width={240} />
          <TextField id="wiz-services" label={t('cluster.serviceCidr')} value={f.services} onChange={(services) => set({ services })} error={refused.services ?? wrong.services} help={t('wizard.cidrHelp', { shortest: SERVICE_PREFIX[0], longest: SERVICE_PREFIX[1] })} isRequired strict width={240} />
        </div>
      </ExpandableSection>
    </>
  );

  const plane = (
    <>
      <FormGroup label={t('cluster.type')} labelIcon={hint(REPLICAS.map(typeHelp).join(' '))} fieldId="wiz-replicas">
        <Narrow width={360}>
          <FormSelect id="wiz-replicas" value={f.replicas} onChange={(_e, v) => set({ replicas: Number(v) as ClusterForm['replicas'] })}>
            {REPLICAS.map((n) => (
              <FormSelectOption
                key={n}
                value={n}
                isDisabled={!supported.includes(n)}
                label={t(supported.includes(n) ? 'wizard.type' : 'wizard.typeLater', { type: t(clusterType(n)), plane: t(n === 1 ? 'wizard.planeOne' : n === 3 ? 'wizard.planeThree' : 'wizard.planeFive', { n }) })}
              />
            ))}
          </FormSelect>
        </Narrow>
        {errorOf('replicas')}
      </FormGroup>
      <NumberField id="wiz-cpu" label={t('group.cpu')} value={f.cpu} onChange={(cpu) => set({ cpu })} error={refused.cpu ?? wrong.cpu} isRequired />
      <NumberField id="wiz-memory" label={t('group.memory')} value={f.memory} onChange={(memory) => set({ memory })} error={refused.memory ?? wrong.memory} isRequired />
      <NumberField id="wiz-disk" label={t('group.disk')} value={f.disk} onChange={(disk) => set({ disk })} error={refused.disk ?? wrong.disk} help={t('group.diskHelp')} isRequired />
      <SshKeysField id="wiz-ssh" value={f.ssh} onChange={(v) => set({ ssh: v })} help={t(ssh.keys.length ? 'cluster.sshKeysHelp' : 'cluster.sshKeysNone')} error={refused.ssh} />
    </>
  );

  const nodes = (
    <>
      <FormGroup fieldId="wiz-group">
        <Hinted text={t('wizard.withGroupHelp')}>
          <Checkbox id="wiz-group" label={t('wizard.withGroup')} isChecked={withGroup} onChange={(_e, v) => setWithGroup(v)} />
        </Hinted>
      </FormGroup>
      {withGroup && <GroupFields form={group} onChange={setGroup} errors={groupWrong} cluster={{ os, images: chosen?.images ?? [], ovirtCluster: engine.names.get(f.ovirtCluster) ?? home, vnicProfile: profile && engine.profileLabel(profile) }} room={room} />}
    </>
  );

  const reviewed = () => {
    const c = body();
    const g: NodeGroupCreate | null = withGroup ? groupBody(group) : null;
    const named = (v: string, name: string | undefined) => name ?? <Mono>{v}</Mono>;
    const subnetText = (v: string) => {
      const s = provider.subnets.get(v);
      return named(v, s && `${s.name} — ${s.cidr}`);
    };
    return (
      <>
        <div className="k8s-review-bar">
          <Alert variant="info" isInline isPlain title={t('wizard.reviewBody')} />
          <Hinted text={t('wizard.yamlHelp')}>
            <ToggleGroup isCompact aria-label={t('wizard.review')}>
              <ToggleGroupItem text={t('wizard.table')} isSelected={review === 'table'} onChange={() => setReview('table')} data-testid="wiz-view-table" />
              <ToggleGroupItem text="YAML" isSelected={review === 'yaml'} onChange={() => setReview('yaml')} data-testid="wiz-view-yaml" />
            </ToggleGroup>
          </Hinted>
        </div>
        {review === 'yaml' ? (
          <CodeBlock>
            {/* compat: a label "yes" is quoted, as kubectl would need it; an SSH key stays on its line */}
            <CodeBlockCode data-testid="wiz-review-yaml">{stringify(g ? { cluster: c, node_group: g } : { cluster: c }, { compat: 'yaml-1.1', lineWidth: 0 })}</CodeBlockCode>
          </CodeBlock>
        ) : (
          <Fields
            items={[
              [t('common.name'), c.name],
              [t('cluster.version'), version],
              [t('cluster.os'), os],
              [t('cluster.ovirtCluster'), f.ovirtCluster ? named(f.ovirtCluster, engine.names.get(f.ovirtCluster)) : (home ?? t('cluster.ofTemplate'))],
              [t('cluster.protection'), <YesNo key="p" value={f.protect} />],
              [t('cluster.tags'), <TagChips key="t" tags={tags.values} />],
              [t('cluster.vnicProfile'), named(f.vnic, profile?.name)],
              [t('cluster.subnet'), subnetText(f.subnet)],
              [t('cluster.vipSubnet'), f.vipSubnet ? subnetText(f.vipSubnet) : <>{subnetText(f.subnet)} ({t('cluster.asNodes')})</>],
              [t('cluster.externalNetwork'), named(f.external, provider.networks.get(f.external)?.name)],
              [t('cluster.podCidr'), c.network.pod_cidr],
              [t('cluster.serviceCidr'), c.network.service_cidr],
              [t('cluster.type'), t(clusterType(f.replicas))],
              [t('cluster.controlPlane'), `${f.replicas} × ${sizeText({ cpu: Number(f.cpu), memory_gb: Number(f.memory), disk_size_gb: Number(f.disk) }, t)}`],
              [t('cluster.sshKeys'), ssh.keys.length || <Hinted text={t('cluster.noSshKeysHelp')}>{t('cluster.noSshKeys')}</Hinted>],
              [t('wizard.group'), g ? g.name : t('common.no')],
              ...(g
                ? ([
                    [t('cluster.nodes'), t('wizard.scaling', { desired: g.scaling.desired_size, min: g.scaling.min_size, max: g.scaling.max_size })],
                    [t('group.autoscaling'), <YesNo key="a" value={!!g.autoscaling} />],
                    ...(g.os ? [[`${t('cluster.os')} (${g.name})`, g.os]] : []),
                    [t('group.size'), sizeText(g, t)],
                    ...(g.ovirt_cluster_id ? [[`${t('cluster.ovirtCluster')} (${g.name})`, named(g.ovirt_cluster_id, engine.names.get(g.ovirt_cluster_id))]] : []),
                    ...(g.vnic_profile_id ? [[`${t('cluster.vnicProfile')} (${g.name})`, named(g.vnic_profile_id, engine.names.get(g.vnic_profile_id))]] : []),
                    [t('group.labels'), <TagChips key="l" tags={g.labels ?? {}} />],
                    [t('group.taints'), <TagChips key="x" tags={Object.fromEntries((g.taints ?? []).map((x) => [`${x.key}${x.value ? `=${x.value}` : ''}:${x.effect}`, '']))} />],
                  ] as [string, ReactNode][])
                : []),
            ]}
          />
        )}
      </>
    );
  };

  return (
    <Modal variant={ModalVariant.large} isOpen onClose={onClose} hasNoBodyWrapper showClose={false} aria-label={t('wizard.title')} data-testid="dialog-cluster-create">
      <Wizard
        key={start.key}
        startIndex={start.step + 1}
        header={<WizardHeader title={t('wizard.title')} onClose={onClose} closeButtonAriaLabel={t('common.close')} />}
        onClose={onClose}
        onSave={submit}
        height={620}
        data-testid="cluster-wizard"
      >
        {step(0, t('wizard.details'), details)}
        {step(1, t('wizard.network'), network)}
        {step(2, t('cluster.controlPlane'), plane)}
        {step(3, t('wizard.group'), nodes)}
        {step(REVIEW, t('wizard.review'), stepOk(0) && stepOk(1) && stepOk(2) && stepOk(3) ? reviewed() : null)}
      </Wizard>
    </Modal>
  );
}
