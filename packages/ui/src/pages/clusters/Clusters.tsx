import { Button, PageSection } from '@patternfly/react-core';
import { useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import type { Cluster } from '@k8s-ui/shared';
import { Alert } from '../../components/Alert';
import { useClusters, useInfo, useVersions } from '../../app/data';
import { formatTime, isApiUp } from '../../app/format';
import { Capacity, ClusterState, Copy, Muted, NameLink, Tag } from '../../components/Bits';
import { PageHeader } from '../../components/PageHeader';
import { ResourceList, type Column } from '../../components/ResourceList';
import { useT } from '../../i18n';
import { ClusterDetails } from './ClusterDetails';
import { EditClusterDialog, KubeconfigDialog, RemoveClusterDialog, UpgradeClusterDialog, useUpgrades } from './ClusterDialogs';
import { CreateClusterWizard } from './CreateClusterWizard';

export function ClustersSection() {
  return (
    <Routes>
      <Route index element={<Clusters />} />
      <Route path=":id" element={<ToGeneral />} />
      <Route path=":id/:tab" element={<ClusterDetails />} />
    </Routes>
  );
}

function ToGeneral() {
  const { id } = useParams();
  return <Navigate to={`/clusters/${id}/general`} replace />;
}

/** Why no cluster can be created at all, or null. The service itself refuses then. */
export function useCreationBlock(): { text: ReactNode; to: string; link: string } | null {
  const { t } = useT();
  const info = useInfo();
  const versions = useVersions();
  const old = info.data?.dependencies.find((d) => d.state === 'TooOld');
  if (old) return { text: t('cluster.blockedOld', { name: old.name, version: old.version ?? '?', min: old.min_version ?? '?' }), to: '/service', link: t('nav.service') };
  if (versions.data && !versions.data.some((v) => v.status === 'available')) return { text: t('cluster.blockedVersions'), to: '/versions', link: t('nav.versions') };
  return null;
}

export type ClusterDialogKind = 'edit' | 'kubeconfig' | 'upgrade' | 'remove';

/** The dialogs of a cluster, for the list and for its page. */
export function ClusterDialogs({ kind, cluster, open }: { kind: ClusterDialogKind; cluster: Cluster; open: (kind: ClusterDialogKind | null) => void }) {
  const close = () => open(null);
  if (kind === 'edit') return <EditClusterDialog cluster={cluster} onClose={close} />;
  if (kind === 'kubeconfig') return <KubeconfigDialog cluster={cluster} onClose={close} />;
  if (kind === 'upgrade') return <UpgradeClusterDialog cluster={cluster} onClose={close} />;
  return <RemoveClusterDialog cluster={cluster} onClose={close} onEdit={() => open('edit')} />;
}

export function ClusterButtons({ cluster, open }: { cluster: Cluster | undefined; open: (kind: ClusterDialogKind) => void }) {
  const { t } = useT();
  const gone = !cluster || cluster.status === 'DELETING';
  const upgrades = useUpgrades(cluster);
  const noApi = !!cluster && !gone && !isApiUp(cluster);
  return (
    <>
      <Button variant="secondary" isDisabled={gone} onClick={() => open('edit')} data-testid="action-edit">
        {t('common.edit')}
      </Button>
      <span title={noApi ? t('kubeconfig.notYet') : undefined} data-testid="kubeconfig-why">
        <Button variant="secondary" isDisabled={gone || noApi} onClick={() => open('kubeconfig')} data-testid="action-kubeconfig">
          {t('kubeconfig.action')}
        </Button>
      </span>
      <Button variant="secondary" isDisabled={upgrades.length === 0} onClick={() => open('upgrade')} data-testid="action-upgrade">
        {t('group.upgrade')}
      </Button>
      <Button variant="secondary" isDisabled={gone} onClick={() => open('remove')} data-testid="action-remove">
        {t('common.remove')}
      </Button>
    </>
  );
}

export function Clusters() {
  const { t } = useT();
  const navigate = useNavigate();
  const clusters = useClusters();
  const blocked = useCreationBlock();
  const [dialog, setDialog] = useState<{ kind: ClusterDialogKind; cluster: Cluster } | 'new' | null>(null);

  const columns: Column<Cluster>[] = [
    {
      key: 'name',
      title: t('common.name'),
      render: (c) => (
        <NameLink to={`/clusters/${c.id}/general`} testId={`link-${c.name}`}>
          {c.name}
        </NameLink>
      ),
      sort: (c) => c.name,
      nowrap: true,
    },
    { key: 'status', title: t('common.status'), render: (c) => <ClusterState cluster={c} />, sort: (c) => c.status, nowrap: true },
    {
      key: 'version',
      title: t('cluster.version'),
      render: (c) => (
        <>
          {c.platform_version ?? c.kubernetes_version}
          {c.upgrade_available && (
            <div>
              <Tag color="blue">{t('group.upgradeAvailable')}</Tag>
            </div>
          )}
        </>
      ),
      sort: (c) => c.platform_version ?? c.kubernetes_version,
    },
    { key: 'endpoint', title: t('cluster.endpoint'), render: (c) => (c.endpoint ? <Copy text={c.endpoint} /> : <Muted>—</Muted>), sort: (c) => c.endpoint, nowrap: true },
    { key: 'plane', title: t('cluster.controlPlane'), render: (c) => c.control_plane.replicas, sort: (c) => c.control_plane.replicas },
    {
      key: 'nodes',
      title: t('cluster.nodes'),
      render: (c) => <Capacity ready={c.summary.nodes_ready} desired={c.summary.nodes_desired} testId={`nodes-${c.name}`} />,
      sort: (c) => c.summary.nodes_desired,
    },
    { key: 'created', title: t('common.createdAt'), render: (c) => formatTime(c.created_at), sort: (c) => c.created_at, nowrap: true },
  ];

  return (
    <>
      <PageHeader title={t('nav.clusters')} crumbs={[{ label: t('nav.clusters') }]} />
      <PageSection>
        {blocked && (
          <Alert variant="warning" isInline title={t('cluster.blocked')} style={{ marginBottom: 12 }} data-testid="creation-blocked">
            {blocked.text} <NameLink to={blocked.to}>{blocked.link}</NameLink>
          </Alert>
        )}
        <ResourceList
          id="clusters"
          rows={clusters.data}
          rowId={(c) => c.id}
          columns={columns}
          isLoading={clusters.isLoading}
          error={clusters.error}
          onRetry={() => clusters.refetch()}
          onRefresh={() => clusters.refetch()}
          searchText={(c) => [c.name, c.id, c.kubernetes_version, c.endpoint, ...Object.entries(c.tags).map((x) => x.join('='))].join(' ')}
          emptyTitle={t('cluster.empty')}
          emptyBody={
            <>
              <p>{t('cluster.emptyBody')}</p>
              <ul style={{ textAlign: 'left', listStyle: 'disc', paddingLeft: 20, marginTop: 8 }}>
                <li>{t('cluster.needVersion')}</li>
                <li>{t('cluster.needSubnet')}</li>
                <li>{t('cluster.needProfile')}</li>
              </ul>
            </>
          }
          actions={(sel) => (
            <>
              <Button variant="secondary" isDisabled={!!blocked} onClick={() => setDialog('new')} data-testid="action-new">
                {t('common.new')}
              </Button>
              <ClusterButtons cluster={sel} open={(kind) => sel && setDialog({ kind, cluster: sel })} />
            </>
          )}
        />
      </PageSection>
      {dialog === 'new' ? (
        <CreateClusterWizard onClose={() => setDialog(null)} onCreated={(c, draft) => navigate(draft ? `/clusters/${c.id}/node-groups` : `/clusters/${c.id}/general`, { state: draft })} />
      ) : (
        dialog && <ClusterDialogs kind={dialog.kind} cluster={dialog.cluster} open={(kind) => setDialog(kind && { kind, cluster: dialog.cluster })} />
      )}
    </>
  );
}
