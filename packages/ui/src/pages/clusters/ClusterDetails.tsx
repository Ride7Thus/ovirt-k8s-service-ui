import { Button, Card, CardBody, CardTitle, Stack, StackItem } from '@patternfly/react-core';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Cluster } from '@k8s-ui/shared';
import { isNotFound, useBackups, useCluster, useEngine, useNodeGroups, useNodes, useProvider } from '../../app/data';
import { download, formatTime, sizeText } from '../../app/format';
import { Capacity, ClusterState, Copy, Mono, Muted, TagChips, YesNo } from '../../components/Bits';
import { DetailsPage, Fields } from '../../components/Details';
import { useNotify } from '../../components/Notifications';
import { useT } from '../../i18n';
import { NodeGroupsTab } from '../nodes/NodeGroups';
import { NodesTab } from '../nodes/Nodes';
import { BackupsTab } from './Backups';
import { ClusterButtons, ClusterDialogs, type ClusterDialogKind } from './Clusters';
import { EventsTab } from './Events';
import { Health } from './Health';

export function ClusterDetails() {
  const { t } = useT();
  const id = useParams().id!;
  const navigate = useNavigate();
  const notify = useNotify();
  const cluster = useCluster(id);
  const groups = useNodeGroups(id);
  const nodes = useNodes(id);
  const backups = useBackups(id);
  const [dialog, setDialog] = useState<ClusterDialogKind | null>(null);
  const c = cluster.data;

  // the deletion is done while its page is open
  const gone = c?.status === 'DELETING' && isNotFound(cluster.error) ? c.name : null;
  useEffect(() => {
    if (gone === null) return;
    notify.info(t('cluster.removed', { name: gone }));
    navigate('/clusters', { replace: true });
  }, [gone, navigate, notify, t]);

  return (
    <>
      <DetailsPage
        basePath={`/clusters/${id}`}
        title={c?.name ?? id}
        crumbs={[{ label: t('nav.clusters'), to: '/clusters' }, { label: c?.name ?? id }]}
        actions={
          <span className="k8s-actions">
            <ClusterButtons cluster={c} open={setDialog} />
          </span>
        }
        isLoading={cluster.isLoading}
        error={c ? undefined : isNotFound(cluster.error) ? undefined : (cluster.error ?? undefined)}
        notFound={!c && isNotFound(cluster.error)}
        tabs={
          c
            ? [
                { key: 'general', title: t('common.general'), content: <General cluster={c} /> },
                { key: 'node-groups', title: `${t('cluster.tabGroups')} (${groups.data?.length ?? '…'})`, content: <NodeGroupsTab cluster={c} /> },
                { key: 'nodes', title: `${t('cluster.tabNodes')} (${nodes.data?.length ?? '…'})`, content: <NodesTab cluster={c} /> },
                { key: 'backups', title: `${t('cluster.tabBackups')} (${backups.data?.length ?? '…'})`, content: <BackupsTab cluster={c} /> },
                { key: 'events', title: t('cluster.tabEvents'), content: <EventsTab cluster={c} /> },
              ]
            : []
        }
      />
      {c && dialog && <ClusterDialogs kind={dialog} cluster={c} open={setDialog} />}
    </>
  );
}

function General({ cluster: c }: { cluster: Cluster }) {
  const { t } = useT();
  const engine = useEngine();
  const provider = useProvider();
  const named = (id: string, name: string | undefined) => (name ? <span title={id}>{name}</span> : <Mono>{id}</Mono>);
  const subnet = (id: string) => {
    const s = provider.subnets.get(id);
    return named(id, s && `${s.name} — ${s.cidr}`);
  };
  const n = c.network;
  const idField = (id: string | null, testId: string): ReactNode => (id ? <Copy text={id} testId={testId} /> : <Muted>{t('cluster.notMade')}</Muted>);

  return (
    <Stack hasGutter>
      <StackItem>
        <Health cluster={c} />
      </StackItem>
      <StackItem>
        <Fields
          items={[
            [t('common.name'), c.name],
            [t('common.id'), <Copy key="id" text={c.id} />],
            [t('common.status'), <ClusterState key="s" cluster={c} />],
            [t('cluster.version'), c.platform_version ? `${c.kubernetes_version} (${c.platform_version})` : c.kubernetes_version],
            [t('cluster.os'), c.os],
            [t('cluster.endpoint'), c.endpoint ? <Copy key="e" text={c.endpoint} testId="endpoint" /> : <Muted>—</Muted>],
            [
              t('cluster.ca'),
              c.certificate_authority_data ? (
                <Button key="ca" variant="link" isInline onClick={() => download(`${c.name}-ca.crt`, atob(c.certificate_authority_data!), 'application/x-pem-file')} data-testid="download-ca">
                  {t('common.download')}
                </Button>
              ) : (
                <Muted key="ca">—</Muted>
              ),
            ],
            [t('cluster.controlPlane'), `${c.control_plane.replicas === 1 ? `${t('cluster.thin')}, ` : ''}${c.control_plane.replicas} × ${sizeText(c.control_plane, t)}`],
            [t('cluster.nodes'), <Capacity key="n" ready={c.summary.nodes_ready} desired={c.summary.nodes_desired} />],
            [t('cluster.ovirtCluster'), c.ovirt_cluster_id ? named(c.ovirt_cluster_id, engine.names.get(c.ovirt_cluster_id)) : t('cluster.ofTemplate')],
            [t('cluster.vnicProfile'), named(n.vnic_profile_id, engine.names.get(n.vnic_profile_id))],
            [t('cluster.subnet'), subnet(n.subnet_id)],
            [t('cluster.vipSubnet'), n.vip_subnet_id ? subnet(n.vip_subnet_id) : t('cluster.asNodes')],
            [t('cluster.externalNetwork'), named(n.external_network_id, provider.networks.get(n.external_network_id)?.name)],
            [t('cluster.podCidr'), <Mono key="pc">{n.pod_cidr}</Mono>],
            [t('cluster.serviceCidr'), <Mono key="sc">{n.service_cidr}</Mono>],
            [t('cluster.sshKeys'), c.ssh_authorized_keys.length ? <span key="ssh">{c.ssh_authorized_keys.map((k, i) => <div key={i}>{keyTitle(k)}</div>)}</span> : t('cluster.noSshKeys')],
            [t('cluster.tags'), <TagChips key="t" tags={c.tags} />],
            [t('cluster.protection'), <YesNo key="p" value={c.deletion_protection} />],
            [t('common.createdAt'), formatTime(c.created_at)],
            [t('common.updatedAt'), formatTime(c.updated_at)],
          ]}
        />
      </StackItem>
      <StackItem>
        <Card isCompact data-testid="resources">
          <CardTitle>{t('cluster.resources')}</CardTitle>
          <CardBody>
            <Fields
              columns={1}
              items={[
                [t('cluster.asgId'), idField(c.resources.autoscaling_group_id, 'asg-id')],
                [t('cluster.lbId'), idField(c.resources.load_balancer_id, 'lb-id')],
                [t('cluster.fipId'), idField(c.resources.floating_ip_id, 'fip-id')],
                [t('cluster.dataDisk'), idField(c.resources.data_disk_id, 'data-disk-id')],
              ]}
            />
          </CardBody>
        </Card>
      </StackItem>
    </Stack>
  );
}

/** "ssh-ed25519 …HR4f admin@example": enough to know the key by. */
function keyTitle(key: string): string {
  const [type, data = '', ...comment] = key.split(/\s+/);
  return [type, `…${data.slice(-8)}`, ...comment].join(' ');
}
