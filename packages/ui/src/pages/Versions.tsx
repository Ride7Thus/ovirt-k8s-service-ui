// The catalog of Kubernetes versions: which template of oVirt the nodes start from, by the version
// and the operating system. A row is an image; the status is that of the whole version.
import { Button, Checkbox, FormGroup, FormSelect, FormSelectOption, PageSection } from '@patternfly/react-core';
import { useState } from 'react';
import { checkOs, checkPatch, checkUuid, checkVersion, type KubernetesVersion, type KubernetesVersionUpdate, type NodeImage } from '@k8s-ui/shared';
import { Alert } from '../components/Alert';
import { useApi } from '../app/auth';
import { keys, useApiMutation, useClusters, useEngine, useInfo, useVersions } from '../app/data';
import { problemText } from '../app/format';
import { Mono, Tag } from '../components/Bits';
import { ExternalLink, target } from '../components/External';
import { ConfirmRemove, FormModal } from '../components/Dialogs';
import { fieldError, ItemSelect, Narrow, TextField } from '../components/fields';
import { hint } from '../components/Hint';
import { PageHeader } from '../components/PageHeader';
import { ResourceList } from '../components/ResourceList';
import { useT } from '../i18n';

type Status = KubernetesVersion['status'];
const STATUSES: Status[] = ['available', 'deprecated'];
const order = (v: string) => Number(v.split('.')[1]);

interface Image extends NodeImage {
  version: KubernetesVersion;
}
const nameOf = (i: Image) => `${i.version.version}, ${i.os}`;

export function Versions() {
  const { t } = useT();
  const api = useApi();
  const versions = useVersions();
  const clusters = useClusters();
  const engine = useEngine();
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'remove'; image: Image } | 'new' | null>(null);
  const images = versions.data?.flatMap((version) => version.images.map((i): Image => ({ ...i, version })));
  const usedBy = (i: Image) => (clusters.data ?? []).filter((c) => c.kubernetes_version === i.version.version && c.os === i.os);

  const remove = useApiMutation(
    async ({ version: { version, images: all }, os }: Image) =>
      // the last image goes with its version
      void (all.length > 1
        ? await api.ovks.DELETE('/v1/kubernetes-versions/{version}/images/{os}', { params: { path: { version, os } } })
        : await api.ovks.DELETE('/v1/kubernetes-versions/{version}', { params: { path: { version } } })),
    { invalidate: [keys.versions], success: (i) => t('version.removed', { version: nameOf(i) }) },
  );

  return (
    <>
      <PageHeader title={t('nav.versions')} crumbs={[{ label: t('nav.versions') }]} />
      <PageSection>
        <ResourceList
          id="versions"
          rows={images}
          rowId={nameOf}
          isLoading={versions.isLoading}
          error={versions.error}
          onRetry={() => versions.refetch()}
          onRefresh={() => versions.refetch()}
          searchText={(v) => `${v.version.version} ${v.os} ${v.patch} ${v.version.status} ${engine.names.get(v.template_id) ?? ''} ${v.template_id}`}
          defaultSort={{ key: 'version', dir: 'desc' }}
          emptyTitle={t('version.empty')}
          emptyBody={t('version.emptyBody')}
          columns={[
            { key: 'version', title: t('common.version'), render: (v) => v.version.version, sort: (v) => order(v.version.version) },
            { key: 'os', title: t('cluster.os'), render: (v) => (v.version.default_os === v.os && v.version.images.length > 1 ? `${v.os} (${t('version.default')})` : v.os), sort: (v) => v.os },
            { key: 'patch', title: t('version.patch'), render: (v) => v.patch },
            { key: 'template', title: t('version.template'), render: (v) => (engine.names.has(v.template_id) ? <ExternalLink to={target.template(engine.names.get(v.template_id)!)} id={v.template_id}>{engine.names.get(v.template_id)}</ExternalLink> : <Mono>{v.template_id}</Mono>), sort: (v) => engine.names.get(v.template_id) ?? v.template_id },
            { key: 'status', title: t('common.status'), render: (v) => <Tag color={v.version.status === 'available' ? 'green' : 'orange'}>{t(`version.${v.version.status}`)}</Tag>, sort: (v) => v.version.status },
            {
              key: 'clusters',
              title: t('nav.clusters'),
              render: (v) => <span data-testid={`used-${v.version.version}-${v.os}`} title={usedBy(v).map((c) => c.name).join(', ')}>{usedBy(v).length}</span>,
              sort: (v) => usedBy(v).length,
            },
          ]}
          actions={(sel) => {
            const stays = !sel ? undefined : usedBy(sel).length ? t('version.used') : sel.version.images.length > 1 && sel.version.default_os === sel.os ? t('version.defaultStays') : undefined;
            return (
              <>
                <Button variant="secondary" onClick={() => setDialog('new')} data-testid="action-new">
                  {t('common.new')}
                </Button>
                <Button variant="secondary" isDisabled={!sel} onClick={() => sel && setDialog({ kind: 'edit', image: sel })} data-testid="action-edit">
                  {t('common.edit')}
                </Button>
                <span title={stays}>
                  <Button variant="secondary" isDisabled={!sel || !!stays || !clusters.data} onClick={() => sel && setDialog({ kind: 'remove', image: sel })} data-testid="action-remove">
                    {t('common.remove')}
                  </Button>
                </span>
              </>
            );
          }}
        />
      </PageSection>
      {(dialog === 'new' || (dialog && dialog.kind === 'edit')) && <VersionDialog image={dialog === 'new' ? undefined : dialog.image} versions={versions.data ?? []} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'new' && dialog.kind === 'remove' && (
        <ConfirmRemove id="version-remove" title={t('version.removeTitle')} isOpen onClose={() => setDialog(null)} onConfirm={() => remove.mutateAsync(dialog.image)} items={[nameOf(dialog.image)]} warning={t('version.removeBody')} />
      )}
    </>
  );
}

function VersionDialog({ image, versions, onClose }: { image?: Image; versions: KubernetesVersion[]; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const engine = useEngine();
  const [f, setF] = useState({ version: image?.version.version ?? '', os: image?.os ?? '', patch: image?.patch ?? '', template: image?.template_id ?? '' });
  const [status, setStatus] = useState<Status>();
  const [isDefault, setDefault] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  // a new image may be of a version that is there
  const version = versions.find((v) => v.version === f.version);
  const wrongVersion = checkVersion(f.version);
  // of a version that is there already the service takes images
  const supported = useInfo().data?.kubernetes_versions;
  const unsupported = !wrongVersion && !version && !!supported && !supported.includes(f.version);
  const wrongPatch = wrongVersion ? undefined : checkPatch(f.version, f.patch);
  const wrongOs = checkOs(f.os);
  const isTaken = !image && !!version?.images.some((i) => i.os === f.os);
  const wrongTemplate = f.template ? checkUuid(f.template) : undefined;
  const newImage = !image || f.patch !== image.patch || f.template !== image.template_id;
  // the first image of a version is the default one
  const isDefaultNow = !version || version.default_os === f.os;
  const settings: KubernetesVersionUpdate = version
    ? { ...(isDefault && !isDefaultNow ? { default_os: f.os } : {}), ...(status && status !== version.status ? { status } : {}) }
    : {};

  const save = useApiMutation(
    async () => {
      const body = { patch: f.patch, template_id: f.template };
      if (!version) return void (await api.ovks.POST('/v1/kubernetes-versions', { body: { version: f.version, os: f.os, ...body, status: status ?? 'available' } }));
      if (newImage) await api.ovks.PUT('/v1/kubernetes-versions/{version}/images/{os}', { params: { path: { version: f.version, os: f.os } }, body });
      if (Object.keys(settings).length) await api.ovks.PATCH('/v1/kubernetes-versions/{version}', { params: { path: { version: f.version } }, body: settings });
    },
    { invalidate: [keys.versions], success: () => t(image ? 'version.updated' : 'version.created', { version: `${f.version}, ${f.os}` }) },
  );

  return (
    <FormModal
      id="version"
      title={image ? t('version.editTitle', { version: nameOf(image) }) : t('version.newTitle')}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined)}
      canSubmit={!wrongVersion && !unsupported && !wrongOs && !wrongPatch && !isTaken && !!f.template && !wrongTemplate && (newImage || Object.keys(settings).length > 0)}
    >
      <TextField
        id="version-version"
        label={t('common.version')}
        value={f.version}
        onChange={(v) => set({ version: v.trim() })}
        error={wrongVersion ? problemText(wrongVersion, t) : unsupported ? t('version.unsupported', { versions: supported.join(', ') }) : undefined}
        placeholder="1.37"
        isRequired
        isDisabled={!!image}
        width={140}
      />
      <TextField
        id="version-os"
        label={t('cluster.os')}
        value={f.os}
        onChange={(v) => set({ os: v.trim() })}
        error={wrongOs ? problemText(wrongOs, t) : isTaken ? t('version.taken') : undefined}
        placeholder="debian-13"
        isRequired
        isDisabled={!!image}
        width={240}
      />
      <TextField id="version-patch" label={t('version.patch')} value={f.patch} onChange={(v) => set({ patch: v.trim() })} error={wrongPatch && problemText(wrongPatch, t)} help={t('version.patchHelp')} placeholder="1.37.4" isRequired width={140} />
      <FormGroup label={t('version.template')} labelIcon={hint(t('version.templateHelp'))} fieldId="version-template" isRequired>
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
        {wrongTemplate ? fieldError(problemText(wrongTemplate, t), 'template') : null}
      </FormGroup>
      <FormGroup fieldId="version-default">
        <Checkbox id="version-default" label={t('version.isDefault')} isChecked={isDefault || isDefaultNow} isDisabled={isDefaultNow} onChange={(_e, v) => setDefault(v)} />
      </FormGroup>
      <FormGroup label={t('common.status')} labelIcon={hint(t('version.statusHelp'))} fieldId="version-status">
        <Narrow width={240}>
          <FormSelect id="version-status" value={status ?? version?.status ?? 'available'} onChange={(_e, v) => setStatus(v as Status)}>
            {STATUSES.map((s) => (
              <FormSelectOption key={s} value={s} label={t(`version.${s}`)} />
            ))}
          </FormSelect>
        </Narrow>
      </FormGroup>
      {image && newImage && <Alert variant="info" isInline title={t('version.nodesStay')} data-testid="version-nodes-stay" />}
    </FormModal>
  );
}
