// The dialogs of a cluster: edit, remove, kubeconfig.
import { AlertActionLink, Button, Checkbox, FormGroup, FormSelect, FormSelectOption, List, ListItem, Modal, ModalVariant, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { checkTags, sshKeys, type Cluster, type ClusterUpdate } from '@k8s-ui/shared';
import { Alert } from '../../components/Alert';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useNodes, useVersions } from '../../app/data';
import { download, formatTime, problemText } from '../../app/format';
import { Copy } from '../../components/Bits';
import { Fields } from '../../components/Details';
import { FormModal } from '../../components/Dialogs';
import { fieldError, Narrow, SshKeysField } from '../../components/fields';
import { hint, Hinted } from '../../components/Hint';
import { ErrorAlert } from '../../components/States';
import { tagRows, TagsEditor } from '../../components/TagsEditor';
import { useT } from '../../i18n';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function EditClusterDialog({ cluster, onClose }: { cluster: Cluster; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const [tags, setTags] = useState(() => tagRows(cluster.tags));
  const [ssh, setSsh] = useState(cluster.ssh_authorized_keys.join('\n'));
  const [protect, setProtect] = useState(cluster.deletion_protection);
  const checked = checkTags(tags);
  const parsed = sshKeys(ssh);

  // only what was changed: someone else may have changed the rest
  const body: ClusterUpdate = {
    ...(same(checked.values, cluster.tags) ? {} : { tags: checked.values }),
    ...(same(parsed.keys, cluster.ssh_authorized_keys) ? {} : { ssh_authorized_keys: parsed.keys }),
    ...(protect === cluster.deletion_protection ? {} : { deletion_protection: protect }),
  };
  const save = useApiMutation(async () => (await api.ovks.PATCH('/v1/clusters/{cluster_id}', { params: { path: { cluster_id: cluster.id } }, body })).data!, {
    invalidate: [keys.clusters],
    success: (_a, c) => t('cluster.updated', { name: c.name }),
  });

  return (
    <FormModal
      id="cluster-edit"
      title={t('cluster.editTitle', { name: cluster.name })}
      isOpen
      onClose={onClose}
      onSubmit={() => save.mutateAsync(undefined)}
      canSubmit={!checked.problem && !parsed.problem && Object.keys(body).length > 0}
    >
      <FormGroup fieldId="edit-protection">
        <Hinted text={t('cluster.protectionHelp')}>
          <Checkbox id="edit-protection" label={t('cluster.protection')} isChecked={protect} onChange={(_e, v) => setProtect(v)} />
        </Hinted>
      </FormGroup>
      <FormGroup label={t('cluster.tags')} role="group" fieldId="edit-tags">
        <TagsEditor id="edit-tags" rows={tags} onChange={setTags} errorRow={checked.row} addLabel={t('pairs.addTag')} />
        {checked.problem ? fieldError(problemText(checked.problem, t), 'tags') : null}
      </FormGroup>
      <SshKeysField id="edit-ssh" value={ssh} onChange={setSsh} help={t('cluster.sshKeysEdit')} />
    </FormModal>
  );
}

/**
 * The images its control plane can have now: a newer one of its version, and one of the next version.
 * In an upgrade only the first: it may be stuck with a broken image.
 */
export function useUpgrades(cluster: Cluster | undefined): { version: string; patch: string }[] {
  const versions = useVersions();
  const updating = cluster?.status === 'UPDATING';
  if (!cluster || (!updating && cluster.status !== 'ACTIVE') || !cluster.resources.data_disk_id) return [];
  const [major, minor] = cluster.kubernetes_version.split('.').map(Number);
  return [cluster.kubernetes_version, `${major}.${minor + 1}`].flatMap((version, step) => {
    const v = versions.data?.find((x) => x.version === version);
    const patch = v?.images.find((i) => i.os === cluster.os)?.patch;
    return patch && (step ? !updating && v!.status === 'available' : cluster.upgrade_available) ? [{ version, patch }] : [];
  });
}

export function UpgradeClusterDialog({ cluster, onClose }: { cluster: Cluster; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const options = useUpgrades(cluster);
  const [chosen, setChosen] = useState('');
  const to = options.find((o) => o.version === chosen) ?? options[0];
  const replicas = cluster.control_plane.replicas;
  const upgrade = useApiMutation(
    async () => (await api.ovks.POST('/v1/clusters/{cluster_id}/upgrade', { params: { path: { cluster_id: cluster.id } }, body: { kubernetes_version: to.version } })).data!,
    { invalidate: [keys.clusters], success: (_a, c) => t('cluster.upgrading', { name: c.name }) },
  );
  return (
    <FormModal
      id="cluster-upgrade"
      title={t('cluster.upgradeTitle', { name: cluster.name })}
      isOpen
      onClose={onClose}
      onSubmit={() => upgrade.mutateAsync(undefined)}
      submitLabel={t('group.upgrade')}
      canSubmit={!!to}
      variant="small"
    >
      <Fields
        columns={1}
        items={[
          [t('cluster.os'), cluster.os],
          [t('group.imageNow'), `Kubernetes ${cluster.platform_version}`],
        ]}
      />
      <FormGroup label={t('group.imageNew')} labelIcon={hint(t('cluster.upgradeSteps'))} fieldId="upgrade-version">
        <Narrow width={240}>
          <FormSelect id="upgrade-version" value={to?.version} onChange={(_e, v) => setChosen(v)}>
            {options.map((o) => (
              <FormSelectOption key={o.version} value={o.version} label={`Kubernetes ${o.patch}`} />
            ))}
          </FormSelect>
        </Narrow>
      </FormGroup>
      <Alert variant={replicas > 1 ? 'info' : 'warning'} isInline title={t(replicas > 1 ? 'cluster.upgradeWarningMany' : 'cluster.upgradeWarning')}>
        {replicas > 1 ? t('cluster.upgradeHelpMany', { n: replicas }) : t('cluster.upgradeHelp')}
      </Alert>
    </FormModal>
  );
}

export function RemoveClusterDialog({ cluster, onClose, onEdit }: { cluster: Cluster; onClose: () => void; onEdit: () => void }) {
  const { t } = useT();
  const api = useApi();
  const nodes = useNodes(cluster.id);
  const [typed, setTyped] = useState('');
  const [volumes, setVolumes] = useState(false);
  const remove = useApiMutation(
    async () => (await api.ovks.DELETE('/v1/clusters/{cluster_id}', { params: { path: { cluster_id: cluster.id }, query: volumes ? { delete_volumes: true } : {} } })).data!,
    {
      invalidate: [keys.clusters],
      success: () => t('cluster.removing', { name: cluster.name }),
    },
  );
  const [error, setError] = useState<unknown>(null);
  const go = () => {
    setError(null);
    remove.mutateAsync(undefined).then(onClose, setError);
  };
  const off = cluster.deletion_protection || typed !== cluster.name || remove.isPending;

  return (
    <Modal
      variant={ModalVariant.small}
      title={t('cluster.removeTitle', { name: cluster.name })}
      titleIconVariant="warning"
      isOpen
      onClose={onClose}
      data-testid="dialog-cluster-remove"
      actions={[
        <Button key="ok" variant="danger" onClick={go} isDisabled={off} isLoading={remove.isPending} data-testid="dialog-ok">
          {t('common.remove')}
        </Button>,
        <Button key="cancel" variant="secondary" onClick={onClose} data-testid="dialog-cancel">
          {t('common.cancel')}
        </Button>,
      ]}
    >
      {error != null && (
        <div style={{ marginBottom: 12 }}>
          <ErrorAlert error={error} />
        </div>
      )}
      {cluster.deletion_protection ? (
        <Alert
          variant="warning"
          isInline
          title={t('cluster.protected')}
          data-testid="remove-blocked"
          actionLinks={
            <AlertActionLink onClick={onEdit} data-testid="remove-edit">
              {t('common.edit')}
            </AlertActionLink>
          }
        >
          {t('cluster.protectedHelp')}
        </Alert>
      ) : (
        <>
          <p>{t('cluster.removeBody')}</p>
          <List style={{ margin: '8px 0 12px 20px' }} data-testid="remove-items">
            <ListItem>{t('cluster.removeGroups', { n: cluster.summary.node_groups })}</ListItem>
            <ListItem>{t('cluster.removeVms', { n: nodes.data?.length ?? '…' })}</ListItem>
            <ListItem>{t('cluster.removeBalancer')}</ListItem>
            <ListItem>{t('cluster.removeAddress', { address: cluster.endpoint ? new URL(cluster.endpoint).hostname : '—' })}</ListItem>
            <ListItem>{t('cluster.removeBackups')}</ListItem>
          </List>
          <Alert variant="danger" isInline isPlain title={t('cluster.removeData')} style={{ marginBottom: 12 }} />
          <div style={{ marginBottom: 12 }}>
            <Hinted text={t('cluster.removeVolumesHelp')}>
              <Checkbox id="remove-volumes" label={t('cluster.removeVolumes')} isChecked={volumes} onChange={(_e, v) => setVolumes(v)} />
            </Hinted>
          </div>
          <label htmlFor="remove-name">{t('cluster.removeType', { name: cluster.name })}</label>
          <TextInput id="remove-name" value={typed} onChange={(_e, v) => setTyped(v)} onKeyDown={(e) => e.key === 'Enter' && !off && go()} autoComplete="off" />
        </>
      )}
    </Modal>
  );
}

const TTL_HOURS = [1, 8, 24, 168] as const;

/**
 * Issues a kubeconfig and saves it as a file. Its content is a secret of an administrator: it goes
 * from the answer to the file, past the cache of the queries, and the page keeps only when it ends.
 */
export function KubeconfigDialog({ cluster, onClose }: { cluster: Cluster; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const queries = useQueryClient();
  const [ttl, setTtl] = useState(24);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const file = `${cluster.name}.kubeconfig`;

  const get = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.ovks.POST('/v1/clusters/{cluster_id}/kubeconfig', { params: { path: { cluster_id: cluster.id } }, body: { ttl_hours: ttl } });
      download(file, data!.kubeconfig, 'application/yaml');
      setExpires(data!.expires_at);
      queries.invalidateQueries({ queryKey: [...keys.clusters, cluster.id, 'events'] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      variant={ModalVariant.small}
      title={t('kubeconfig.title', { name: cluster.name })}
      isOpen
      onClose={onClose}
      data-testid="dialog-kubeconfig"
      actions={
        expires
          ? [
              <Button key="close" variant="primary" onClick={onClose} data-testid="dialog-close">
                {t('common.close')}
              </Button>,
            ]
          : [
              <Button key="ok" variant="primary" onClick={get} isDisabled={busy} isLoading={busy} data-testid="dialog-ok">
                {t('kubeconfig.download')}
              </Button>,
              <Button key="cancel" variant="secondary" onClick={onClose} data-testid="dialog-cancel">
                {t('common.cancel')}
              </Button>,
            ]
      }
    >
      {error != null && (
        <div style={{ marginBottom: 12 }}>
          <ErrorAlert error={error} />
        </div>
      )}
      {expires ? (
        <div data-testid="kubeconfig-done">
          <Alert variant="success" isInline title={t('kubeconfig.saved', { file })} style={{ marginBottom: 12 }}>
            {t('kubeconfig.until', { time: formatTime(expires) })}
          </Alert>
          <p style={{ marginBottom: 4 }}>{t('kubeconfig.try')}</p>
          <Copy text={`kubectl --kubeconfig ${file} get nodes`} />
        </div>
      ) : (
        <>
          <Alert variant="warning" isInline title={t('kubeconfig.admin')} style={{ marginBottom: 12 }}>
            {t('kubeconfig.adminHelp')}
          </Alert>
          <FormGroup label={t('kubeconfig.ttl')} labelIcon={hint(t('kubeconfig.ttlHelp'))} fieldId="kubeconfig-ttl">
            <Narrow width={200}>
              <FormSelect id="kubeconfig-ttl" value={ttl} onChange={(_e, v) => setTtl(Number(v))}>
                {TTL_HOURS.map((h) => (
                  <FormSelectOption key={h} value={h} label={t(`kubeconfig.ttl${h}`)} />
                ))}
              </FormSelect>
            </Narrow>
          </FormGroup>
        </>
      )}
    </Modal>
  );
}
