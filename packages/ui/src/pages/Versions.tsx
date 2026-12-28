// The catalog of Kubernetes versions: which template of oVirt the nodes of a version start from.
import { Alert, Button, FormGroup, FormSelect, FormSelectOption, PageSection } from '@patternfly/react-core';
import { useState } from 'react';
import { checkPatch, checkUuid, checkVersion, type KubernetesVersion, type KubernetesVersionUpdate } from '@k8s-ui/shared';
import { useApi } from '../app/auth';
import { keys, useApiMutation, useClusters, useEngine, useVersions } from '../app/data';
import { problemText } from '../app/format';
import { Mono, Tag } from '../components/Bits';
import { ConfirmRemove, FormModal } from '../components/Dialogs';
import { fieldError, fieldHelp, ItemSelect, Narrow, TextField } from '../components/fields';
import { PageHeader } from '../components/PageHeader';
import { ResourceList } from '../components/ResourceList';
import { useT } from '../i18n';

type Status = KubernetesVersion['status'];
const STATUSES: Status[] = ['available', 'deprecated'];
const order = (v: string) => Number(v.split('.')[1]);

export function Versions() {
  const { t } = useT();
  const api = useApi();
  const versions = useVersions();
  const clusters = useClusters();
  const engine = useEngine();
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'remove'; version: KubernetesVersion } | 'new' | null>(null);
  const usedBy = (v: KubernetesVersion) => (clusters.data ?? []).filter((c) => c.kubernetes_version === v.version);

  const remove = useApiMutation(async (version: string) => void (await api.ovks.DELETE('/v1/kubernetes-versions/{version}', { params: { path: { version } } })), {
    invalidate: [keys.versions],
    success: (version) => t('version.removed', { version }),
  });

  return (
    <>
      <PageHeader title={t('nav.versions')} crumbs={[{ label: t('nav.versions') }]} />
      <PageSection>
        <ResourceList
          id="versions"
          rows={versions.data}
          rowId={(v) => v.version}
          isLoading={versions.isLoading}
          error={versions.error}
          onRetry={() => versions.refetch()}
          onRefresh={() => versions.refetch()}
          searchText={(v) => `${v.version} ${v.patch} ${v.status} ${engine.names.get(v.template_id) ?? ''} ${v.template_id}`}
          defaultSort={{ key: 'version', dir: 'desc' }}
          emptyTitle={t('version.empty')}
          emptyBody={t('version.emptyBody')}
          columns={[
            { key: 'version', title: t('common.version'), render: (v) => v.version, sort: (v) => order(v.version) },
            { key: 'patch', title: t('version.patch'), render: (v) => v.patch },
            { key: 'template', title: t('version.template'), render: (v) => (engine.names.has(v.template_id) ? <span title={v.template_id}>{engine.names.get(v.template_id)}</span> : <Mono>{v.template_id}</Mono>), sort: (v) => engine.names.get(v.template_id) ?? v.template_id },
            { key: 'status', title: t('common.status'), render: (v) => <Tag color={v.status === 'available' ? 'green' : 'orange'}>{t(`version.${v.status}`)}</Tag>, sort: (v) => v.status },
            {
              key: 'clusters',
              title: t('nav.clusters'),
              render: (v) => <span data-testid={`used-${v.version}`} title={usedBy(v).map((c) => c.name).join(', ')}>{usedBy(v).length}</span>,
              sort: (v) => usedBy(v).length,
            },
          ]}
          actions={(sel) => {
            const used = !!sel && usedBy(sel).length > 0;
            return (
              <>
                <Button variant="secondary" onClick={() => setDialog('new')} data-testid="action-new">
                  {t('common.new')}
                </Button>
                <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', version: sel })} data-testid="action-edit">
                  {t('common.edit')}
                </Button>
                <span title={used ? t('version.used') : undefined}>
                  <Button variant="secondary" isDisabled={!sel || used || !clusters.data} onClick={() => sel && setDialog({ kind: 'remove', version: sel })} data-testid="action-remove">
                    {t('common.remove')}
                  </Button>
                </span>
              </>
            );
          }}
        />
      </PageSection>
      {(dialog === 'new' || (dialog && dialog.kind === 'edit')) && <VersionDialog version={dialog === 'new' ? undefined : dialog.version} taken={(versions.data ?? []).map((v) => v.version)} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'new' && dialog.kind === 'remove' && (
        <ConfirmRemove id="version-remove" title={t('version.removeTitle')} isOpen onClose={() => setDialog(null)} onConfirm={() => remove.mutateAsync(dialog.version.version)} items={[dialog.version.version]} warning={t('version.removeBody')} />
      )}
    </>
  );
}

function VersionDialog({ version, taken, onClose }: { version?: KubernetesVersion; taken: string[]; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const engine = useEngine();
  const [f, setF] = useState({ version: version?.version ?? '', patch: version?.patch ?? '', template: version?.template_id ?? '', status: version?.status ?? ('available' as Status) });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  const wrongVersion = version ? undefined : checkVersion(f.version);
  const wrongPatch = wrongVersion ? undefined : checkPatch(f.version, f.patch);
  const isTaken = !version && taken.includes(f.version);
  const wrongTemplate = f.template ? checkUuid(f.template) : undefined;
  const changes: KubernetesVersionUpdate = version
    ? {
        ...(f.patch === version.patch ? {} : { patch: f.patch }),
        ...(f.template === version.template_id ? {} : { template_id: f.template }),
        ...(f.status === version.status ? {} : { status: f.status }),
      }
    : {};

  const save = useApiMutation(
    async () =>
      version
        ? (await api.ovks.PATCH('/v1/kubernetes-versions/{version}', { params: { path: { version: version.version } }, body: changes })).data!
        : (await api.ovks.POST('/v1/kubernetes-versions', { body: { version: f.version, patch: f.patch, template_id: f.template, status: f.status } })).data!,
    { invalidate: [keys.versions], success: (_a, v) => t(version ? 'version.updated' : 'version.created', { version: v.version }) },
  );

  return (
    <FormModal
      id="version"
      title={version ? t('version.editTitle', { version: version.version }) : t('version.newTitle')}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined)}
      canSubmit={!wrongVersion && !wrongPatch && !isTaken && !!f.template && !wrongTemplate && (!version || Object.keys(changes).length > 0)}
    >
      <TextField
        id="version-version"
        label={t('common.version')}
        value={f.version}
        onChange={(v) => set({ version: v.trim() })}
        error={wrongVersion ? problemText(wrongVersion, t) : isTaken ? t('version.taken') : undefined}
        placeholder="1.37"
        isRequired
        isDisabled={!!version}
        width={140}
      />
      <TextField id="version-patch" label={t('version.patch')} value={f.patch} onChange={(v) => set({ patch: v.trim() })} error={wrongPatch && problemText(wrongPatch, t)} help={t('version.patchHelp')} placeholder="1.37.4" isRequired width={140} />
      <FormGroup label={t('version.template')} fieldId="version-template" isRequired>
        <ItemSelect
          id="version-template"
          value={f.template}
          onChange={(template) => set({ template })}
          items={engine.data?.templates ?? []}
          available={engine.has('templates')}
          loading={engine.isLoading}
          empty={t('wizard.choose')}
          label={(x) => [x.name, x.version && `(${x.version})`, x.status && x.status !== 'ok' && `— ${x.status}`].filter(Boolean).join(' ')}
        />
        {wrongTemplate ? fieldError(problemText(wrongTemplate, t), 'template') : fieldHelp(t('version.templateHelp'))}
      </FormGroup>
      <FormGroup label={t('common.status')} fieldId="version-status">
        <Narrow width={240}>
          <FormSelect id="version-status" value={f.status} onChange={(_e, v) => set({ status: v as Status })}>
            {STATUSES.map((s) => (
              <FormSelectOption key={s} value={s} label={t(`version.${s}`)} />
            ))}
          </FormSelect>
        </Narrow>
        {fieldHelp(t('version.statusHelp'))}
      </FormGroup>
      {(changes.template_id || changes.patch) && <Alert variant="info" isInline title={t('version.nodesStay')} data-testid="version-nodes-stay" />}
    </FormModal>
  );
}
