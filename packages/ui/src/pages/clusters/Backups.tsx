// The backups of a cluster: all objects of its Kubernetes API, not the data on persistent volumes.
import { Button, List, ListItem, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import { compareVersions, type Backup, type Cluster } from '@k8s-ui/shared';
import { Alert } from '../../components/Alert';
import { useApi } from '../../app/auth';
import { keys, useApiMutation, useBackups, useNodeGroups, useRefreshCluster } from '../../app/data';
import { formatTime, isApiUp, mibText } from '../../app/format';
import { Muted, StatusLabel } from '../../components/Bits';
import { Fields } from '../../components/Details';
import { ConfirmRemove, FormModal } from '../../components/Dialogs';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';

type Dialog = { kind: 'restore' | 'remove'; backup: Backup };

export function BackupsTab({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const api = useApi();
  const backups = useBackups(cluster.id);
  const refresh = useRefreshCluster(cluster.id);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<unknown>(null);
  const make = useApiMutation(async () => (await api.ovks.POST('/v1/clusters/{cluster_id}/backups', { params: { path: { cluster_id: cluster.id } } })).data!, {
    invalidate: [keys.clusters],
    success: () => t('backup.started', { name: cluster.name }),
  });
  const pending = backups.data?.some((b) => b.status === 'CREATING');

  const columns: Column<Backup>[] = [
    { key: 'created', title: t('common.createdAt'), render: (b) => formatTime(b.created_at), sort: (b) => b.created_at, nowrap: true },
    {
      key: 'status',
      title: t('common.status'),
      render: (b) => (
        <>
          <StatusLabel status={b.status} />
          {b.status_reason && <div className="k8s-reason">{b.status_reason}</div>}
        </>
      ),
      sort: (b) => b.status,
      width: 30,
    },
    { key: 'reason', title: t('backup.reason'), render: (b) => t(`backup.reason.${b.reason}`), sort: (b) => b.reason },
    { key: 'version', title: 'Kubernetes', render: (b) => b.platform_version, sort: (b) => b.platform_version, nowrap: true },
    { key: 'size', title: t('backup.size'), render: (b) => (b.size_bytes === null ? <Muted>—</Muted> : mibText(b.size_bytes, t)), sort: (b) => b.size_bytes ?? 0, nowrap: true },
    { key: 'user', title: t('event.user'), render: (b) => b.user ?? <Muted>—</Muted>, sort: (b) => b.user },
  ];

  return (
    <>
      <ResourceList
        id="backups"
        compact
        rows={backups.data}
        rowId={(b) => b.id}
        columns={columns}
        isLoading={backups.isLoading}
        error={error ?? backups.error}
        onRetry={() => {
          setError(null);
          backups.refetch();
        }}
        onRefresh={refresh}
        searchText={(b) => `${formatTime(b.created_at)} ${b.platform_version} ${t(`backup.reason.${b.reason}`)} ${b.user ?? ''} ${b.id}`}
        emptyTitle={t('backup.empty')}
        emptyBody={t('backup.what')}
        defaultSort={{ key: 'created', dir: 'desc' }}
        actions={(sel) => (
          <>
            <Button
              variant="secondary"
              isDisabled={cluster.status !== 'ACTIVE' || !isApiUp(cluster) || pending || make.isPending}
              onClick={() => make.mutateAsync(undefined).catch(setError)}
              data-testid="backup-new"
            >
              {t('backup.new')}
            </Button>
            <Button
              variant="secondary"
              isDisabled={sel?.status !== 'AVAILABLE' || (cluster.status !== 'ACTIVE' && cluster.status !== 'UPDATING')}
              onClick={() => sel && setDialog({ kind: 'restore', backup: sel })}
              data-testid="action-restore"
            >
              {t('backup.restore')}
            </Button>
            <Button variant="secondary" isDisabled={!sel || cluster.status === 'DELETING'} onClick={() => sel && setDialog({ kind: 'remove', backup: sel })} data-testid="action-remove-backup">
              {t('common.remove')}
            </Button>
          </>
        )}
      />
      {dialog?.kind === 'restore' && <RestoreDialog cluster={cluster} backup={dialog.backup} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveBackupDialog cluster={cluster} backup={dialog.backup} onClose={() => setDialog(null)} />}
    </>
  );
}

function RestoreDialog({ cluster, backup, onClose }: { cluster: Cluster; backup: Backup; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const groups = useNodeGroups(cluster.id);
  const [typed, setTyped] = useState('');
  const replicas = cluster.control_plane.replicas;
  // the kubelet must not be newer than the API
  const newer = (groups.data ?? []).filter((g) => compareVersions(backup.kubernetes_version, g.kubernetes_version) > 0).map((g) => g.name);
  const restore = useApiMutation(
    async () => (await api.ovks.POST('/v1/clusters/{cluster_id}/restore', { params: { path: { cluster_id: cluster.id } }, body: { backup_id: backup.id } })).data!,
    { invalidate: [keys.clusters], success: (_a, c) => t('backup.restoring', { name: c.name }) },
  );
  return (
    <FormModal
      id="backup-restore"
      title={t('backup.restoreTitle', { name: cluster.name })}
      isOpen
      onClose={onClose}
      onSubmit={() => restore.mutateAsync(undefined)}
      submitLabel={t('backup.restore')}
      canSubmit={newer.length === 0 && typed === cluster.name}
      variant="small"
    >
      <Fields
        columns={1}
        items={[
          [t('backup.of'), formatTime(backup.created_at)],
          [t('group.imageNow'), `Kubernetes ${cluster.platform_version}`],
          [t('backup.version'), `Kubernetes ${backup.platform_version}`],
        ]}
      />
      {newer.length > 0 ? (
        <Alert variant="danger" isInline title={t('backup.newer', { names: newer.join(', ') })} data-testid="restore-blocked">
          {t('backup.newerHelp')}
        </Alert>
      ) : (
        <>
          <Alert variant="warning" isInline title={t('backup.restoreWarning')}>
            <List>
              <ListItem>{replicas > 1 ? t('backup.restoreApiMany', { n: replicas }) : t('backup.restoreApi')}</ListItem>
              <ListItem>{t('backup.restoreNodes')}</ListItem>
              <ListItem>{t('backup.restoreVolumes')}</ListItem>
            </List>
          </Alert>
          <div>
            <label htmlFor="restore-name">{t('cluster.removeType', { name: cluster.name })}</label>
            <TextInput id="restore-name" value={typed} onChange={(_e, v) => setTyped(v)} autoComplete="off" />
          </div>
        </>
      )}
    </FormModal>
  );
}

function RemoveBackupDialog({ cluster, backup, onClose }: { cluster: Cluster; backup: Backup; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const remove = useApiMutation(async () => api.ovks.DELETE('/v1/clusters/{cluster_id}/backups/{backup_id}', { params: { path: { cluster_id: cluster.id, backup_id: backup.id } } }), {
    invalidate: [keys.clusters],
    success: () => t('backup.removed', { time: formatTime(backup.created_at) }),
  });
  return (
    <ConfirmRemove
      id="backup-remove"
      title={t('backup.removeTitle')}
      isOpen
      onClose={onClose}
      onConfirm={() => remove.mutateAsync(undefined)}
      items={[`${formatTime(backup.created_at)}, Kubernetes ${backup.platform_version}`]}
      warning={backup.status === 'CREATING' && cluster.status === 'UPDATING' ? t('backup.removeWaits') : undefined}
    />
  );
}
