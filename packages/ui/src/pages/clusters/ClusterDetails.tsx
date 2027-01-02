import { Button, Card, CardBody, CardTitle, Stack, StackItem } from '@patternfly/react-core';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Cluster } from '@k8s-ui/shared';
import { isNotFound, useBackups, useCluster, useEngine, useLoadBalancers, useNodeGroups, useNodes, useProvider, useVersions } from '../../app/data';
import { clusterType, download, formatTime, sizeText } from '../../app/format';
import { Capacity, ClusterState, Copy, Mono, Muted, TagChips, YesNo } from '../../components/Bits';
import { DetailsPage, Fields } from '../../components/Details';
import { addressOf, ExternalLink, target, type Target } from '../../components/External';
import { useNotify } from '../../components/Notifications';
import { Hinted } from '../../components/Hint';
import { useT } from '../../i18n';
import { NodeGroupsTab } from '../nodes/NodeGroups';
import { NodesTab } from '../nodes/Nodes';
import { BackupsTab } from './Backups';
import { ClusterButtons, ClusterDialogs, type ClusterDialogKind } from './Clusters';
import { EventsTab } from './Events';
import { Health } from './Health';
import { LoadBalancersTab } from './LoadBalancers';

export function ClusterDetails() {
  const { t } = useT();
  const id = useParams().id!;
  const navigate = useNavigate();
  const notify = useNotify();
  const cluster = useCluster(id);
  const groups = useNodeGroups(id);
  const nodes = useNodes(id);
  const backups = useBackups(id);
  const balancers = useLoadBalancers(id);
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
                ...(balancers.enabled ? [{ key: 'load-balancers', title: `${t('cluster.tabBalancers')} (${balancers.data?.length ?? '…'})`, content: <LoadBalancersTab cluster={c} /> }] : []),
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
  // without its name an object of WebAdmin has no address
  const named = (id: string, name: string | undefined, to: (name: string) => Target) => (name ? <ExternalLink key={id} to={to(name)} id={id}>{name}</ExternalLink> : <Mono>{id}</Mono>);
  const subnet = (id: string) => {
    const s = provider.subnets.get(id);
    return named(id, s && `${s.name} — ${s.cidr}`, () => target.subnet(id));
  };
  const n = c.network;
  const r = c.resources;
  const profile = engine.data?.vnicProfiles.find((p) => p.id === n.vnic_profile_id);
  const home = engine.homeOf(useVersions().data?.find((v) => v.version === c.kubernetes_version)?.images.find((i) => i.os === c.os)?.template_id);
  const made = (id: string | null, name: string | null | undefined, to: (id: string) => Target, testId: string): ReactNode =>
    id ? (
      <ExternalLink to={to(id)} id={id} testId={testId}>
        {name ?? id}
      </ExternalLink>
    ) : (
      <Muted>{t('cluster.notMade')}</Muted>
    );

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
              t('cluster.internalEndpoint'),
              c.internal_endpoint ? (
                <Copy key="i" text={c.internal_endpoint} testId="internal-endpoint" />
              ) : c.endpoint ? (
                <Hinted text={t('cluster.noInternalEndpointHelp')}>{t('cluster.noInternalEndpoint')}</Hinted>
              ) : (
                <Muted>—</Muted>
              ),
            ],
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
            [t('cluster.type'), t(clusterType(c.control_plane.replicas))],
            [t('cluster.controlPlane'), `${c.control_plane.replicas} × ${sizeText(c.control_plane, t)}`],
            [t('cluster.nodes'), <Capacity key="n" ready={c.summary.nodes_ready} desired={c.summary.nodes_desired} />],
            [t('cluster.ovirtCluster'), c.ovirt_cluster_id ? named(c.ovirt_cluster_id, engine.names.get(c.ovirt_cluster_id), target.ovirtCluster) : home ? <ExternalLink to={target.ovirtCluster(home)}>{home}</ExternalLink> : t('cluster.ofTemplate')],
            [t('cluster.vnicProfile'), named(n.vnic_profile_id, profile?.name, () => target.vnicProfile(profile!))],
            [t('cluster.subnet'), subnet(n.subnet_id)],
            [t('cluster.vipSubnet'), n.vip_subnet_id ? subnet(n.vip_subnet_id) : <>{subnet(n.subnet_id)} ({t('cluster.asNodes')})</>],
            [t('cluster.externalNetwork'), named(n.external_network_id, provider.networks.get(n.external_network_id)?.name, () => target.network(n.external_network_id))],
            [t('cluster.podCidr'), <Mono key="pc">{n.pod_cidr}</Mono>],
            [t('cluster.serviceCidr'), <Mono key="sc">{n.service_cidr}</Mono>],
            [t('cluster.sshKeys'), c.ssh_authorized_keys.length ? <SshKeys key="ssh" keys={c.ssh_authorized_keys} /> : <Hinted text={t('cluster.noSshKeysHelp')}>{t('cluster.noSshKeys')}</Hinted>],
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
                [t('cluster.asgId'), made(r.autoscaling_group_id, r.autoscaling_group_name, target.autoscalingGroup, 'asg-id')],
                [t('cluster.lbId'), made(r.load_balancer_id, r.load_balancer_name, target.loadBalancer, 'lb-id')],
                [t('cluster.fipId'), made(r.floating_ip_id, addressOf(c), target.floatingIp, 'fip-id')],
                [t('cluster.dataDisk'), made(r.data_disk_id, r.data_disk_name, (id) => target.disk(r.data_disk_name ?? id), 'data-disk-id')],
              ]}
            />
          </CardBody>
        </Card>
      </StackItem>
    </Stack>
  );
}

/** The keys are long and seldom looked at: shown when asked for. */
function SshKeys({ keys }: { keys: string[] }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="link" isInline onClick={() => setOpen(!open)} aria-expanded={open} data-testid="ssh-keys-toggle">
        {open ? t('cluster.hideKeys') : keys.length === 1 ? t('cluster.showKey') : t('cluster.showKeys', { n: keys.length })}
      </Button>
      {open && (
        <div className="k8s-ssh-keys" data-testid="ssh-keys">
          {keys.map((k, i) => (
            <Copy key={i} text={k} />
          ))}
        </div>
      )}
    </>
  );
}
