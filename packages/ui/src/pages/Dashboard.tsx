// Overview: tiles (clusters, nodes, versions, the service), what needs attention, and the clusters.
import { Card, CardBody, CardTitle, Gallery, Grid, GridItem, List, ListItem, PageSection } from '@patternfly/react-core';
import { CheckCircleIcon, ExclamationTriangleIcon } from '@patternfly/react-icons';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Cluster, ClusterStatus } from '@k8s-ui/shared';
import { useCapabilities } from '../app/capabilities';
import { useAllEvents, useClusters, useInfo, useVersions } from '../app/data';
import { duration, formatTime, issueTitle, secondsSince } from '../app/format';
import { Capacity, ClusterState, Muted, NameLink, UpDown } from '../components/Bits';
import { PageHeader } from '../components/PageHeader';
import { ResourceList } from '../components/ResourceList';
import { ErrorAlert } from '../components/States';
import { useT } from '../i18n';

const STATUSES: ClusterStatus[] = ['ACTIVE', 'CREATING', 'UPDATING', 'FAILED', 'DELETING'];
/** a cluster takes about 10 minutes */
const LONG_CREATION = 30 * 60;

function Tile({ title, to, value, testId, children }: { title: string; to: string; value: ReactNode; testId: string; children?: ReactNode }) {
  return (
    <Card className="k8s-tile k8s-card-accent" isCompact data-testid={testId}>
      <CardTitle>
        <Link to={to}>{title}</Link>
      </CardTitle>
      <CardBody>
        <div className="k8s-tile-value">{value}</div>
        {children && <div className="k8s-tile-parts">{children}</div>}
      </CardBody>
    </Card>
  );
}

/** Each line links to where the reason is. */
function useAttention(): ReactNode[] {
  const { t } = useT();
  const clusters = useClusters();
  const versions = useVersions();
  const info = useInfo();
  const lines: ReactNode[] = [];
  const line = (to: string, name: string, text: string) => lines.push(<><NameLink to={to}>{name}</NameLink>: {text}</>);

  if (info.error) line('/service', t('service.backend'), t('service.catalogError', { error: (info.error as Error).message }));
  if (info.data && !info.data.controller.healthy) line('/service', t('service.controller'), t('dash.controllerDown'));
  for (const d of info.data?.dependencies ?? []) if (d.state !== 'Ok') line('/service', t(`dependency.${d.name}`), d.message ?? t(`dependency.${d.state}`));

  const deprecated = new Set((versions.data ?? []).filter((v) => v.status === 'deprecated').map((v) => v.version));
  for (const c of clusters.data ?? []) {
    const to = `/clusters/${c.id}/general`;
    if (c.status === 'FAILED') line(to, c.name, t('dash.failed', { reason: c.status_reason ?? '—' }));
    for (const x of c.health.issues) line(to, c.name, issueTitle(x.code, t));
    const seconds = secondsSince(c.created_at);
    if (c.status === 'CREATING' && seconds > LONG_CREATION) line(to, c.name, t('dash.longCreation', { time: duration(seconds, t) }));
    if (c.status !== 'DELETING' && deprecated.has(c.kubernetes_version)) line('/versions', c.name, t('dash.deprecated', { version: c.kubernetes_version }));
  }
  return lines;
}

const LIVE_EVENTS = 30;

/** What happens in the clusters, the newest first. */
function LiveEvents({ clusters }: { clusters: Cluster[] }) {
  const { t } = useT();
  const events = useAllEvents(LIVE_EVENTS);
  const names = new Map(clusters.map((c) => [c.id, c.name]));
  return (
    <Card isCompact data-testid="dash-events">
      <CardTitle>{t('dash.events')}</CardTitle>
      <CardBody>
        {events.error != null && !events.data ? (
          <ErrorAlert error={events.error} onRetry={() => events.refetch()} />
        ) : !events.data ? (
          t('common.loading')
        ) : events.data.length === 0 ? (
          <Muted>{t('event.empty')}</Muted>
        ) : (
          <List isPlain className="k8s-live-events" tabIndex={0} aria-label={t('dash.events')}>
            {events.data.map((e, i) => (
              <ListItem key={`${e.time}-${e.cluster_id}-${e.reason}-${i}`} data-type={e.type}>
                <div className="k8s-live-event-head">
                  <span>
                    {e.type === 'Warning' && <ExclamationTriangleIcon className="k8s-status-warn" aria-label={e.type} />} <NameLink to={`/clusters/${e.cluster_id}/events`}>{names.get(e.cluster_id) ?? e.cluster_id}</NameLink> · {e.reason}
                  </span>
                  <Muted>{formatTime(e.time)}</Muted>
                </div>
                <div>{e.message}</div>
              </ListItem>
            ))}
          </List>
        )}
      </CardBody>
    </Card>
  );
}

export function Dashboard() {
  const { t } = useT();
  const clusters = useClusters();
  const versions = useVersions();
  const info = useInfo();
  const caps = useCapabilities();
  const attention = useAttention();

  const cs = clusters.data ?? [];
  const available = (versions.data ?? []).filter((v) => v.status === 'available');
  const sum = (key: 'nodes_ready' | 'nodes_desired') => cs.reduce((a, c) => a + c.summary[key], 0);

  return (
    <>
      <PageHeader title={t('nav.dashboard')} crumbs={[{ label: t('nav.dashboard') }]} />
      <PageSection>
        {clusters.error != null && !clusters.data ? (
          <ErrorAlert error={clusters.error} onRetry={() => clusters.refetch()} />
        ) : (
          <Grid hasGutter>
            <GridItem span={12}>
              <Gallery hasGutter minWidths={{ default: '220px' }}>
                <Tile title={t('nav.clusters')} to="/clusters" value={cs.length} testId="tile-clusters">
                  {STATUSES.map((s) => (
                    <span key={s}>
                      {t(`status.${s}`)}: <b>{cs.filter((c) => c.status === s).length}</b>
                    </span>
                  ))}
                </Tile>
                <Tile title={t('cluster.nodes')} to="/clusters" value={<Capacity ready={sum('nodes_ready')} desired={sum('nodes_desired')} testId="tile-nodes-value" />} testId="tile-nodes">
                  <span>
                    {t('dash.ready')}: <b>{sum('nodes_ready')}</b>
                  </span>
                  <span>
                    {t('dash.desired')}: <b>{sum('nodes_desired')}</b>
                  </span>
                </Tile>
                <Tile title={t('nav.versions')} to="/versions" value={available.length} testId="tile-versions">
                  {available.map((v) => (
                    <b key={v.version}>{v.patch}</b>
                  ))}
                </Tile>
                <Tile
                  title={t('service.controller')}
                  to="/service"
                  testId="tile-service"
                  value={
                    info.data ? (
                      <span style={{ fontSize: 20 }}>
                        <UpDown up={info.data.controller.healthy} /> {t(info.data.controller.healthy ? 'service.healthy' : 'service.unhealthy')}
                      </span>
                    ) : (
                      '—'
                    )
                  }
                >
                  {info.data && (
                    <span>
                      {t('common.version')}: <b>{info.data.version}</b>
                    </span>
                  )}
                </Tile>
              </Gallery>
            </GridItem>
            <GridItem lg={8} md={12}>
              <Card isCompact data-testid="dash-clusters">
                <CardTitle>{t('nav.clusters')}</CardTitle>
                <CardBody>
                  <ResourceList<Cluster>
                    id="dash-clusters"
                    compact
                    rows={clusters.data}
                    rowId={(c) => c.id}
                    isLoading={clusters.isLoading}
                    error={clusters.error}
                    onRetry={() => clusters.refetch()}
                    emptyTitle={t('cluster.empty')}
                    defaultSort={{ key: 'name', dir: 'asc' }}
                    columns={[
                      { key: 'name', title: t('common.name'), render: (c) => <NameLink to={`/clusters/${c.id}/general`}>{c.name}</NameLink>, sort: (c) => c.name, nowrap: true },
                      { key: 'status', title: t('common.status'), render: (c) => <ClusterState cluster={c} />, sort: (c) => c.status, nowrap: true },
                      { key: 'version', title: t('cluster.version'), render: (c) => c.platform_version ?? c.kubernetes_version, sort: (c) => c.platform_version ?? c.kubernetes_version },
                      { key: 'nodes', title: t('cluster.nodes'), render: (c) => <Capacity ready={c.summary.nodes_ready} desired={c.summary.nodes_desired} />, sort: (c) => c.summary.nodes_desired },
                      { key: 'groups', title: t('cluster.tabGroups'), render: (c) => c.summary.node_groups, sort: (c) => c.summary.node_groups },
                    ]}
                  />
                </CardBody>
              </Card>
            </GridItem>
            <GridItem lg={4} md={12}>
              <Card isCompact data-testid="dash-attention">
                <CardTitle>{t('dash.attention')}</CardTitle>
                <CardBody>
                  {attention.length ? (
                    <List isPlain className="k8s-warnings">
                      {attention.map((a, i) => (
                        <ListItem key={i} icon={<ExclamationTriangleIcon className="k8s-status-warn" />}>
                          {/* one flex item: a long text wraps instead of splitting into columns */}
                          <span>{a}</span>
                        </ListItem>
                      ))}
                    </List>
                  ) : clusters.data && info.data ? (
                    <span>
                      <CheckCircleIcon className="k8s-status-up" /> {t('dash.allGood')}
                    </span>
                  ) : (
                    t('common.loading')
                  )}
                  {caps.data && (
                    <div className="k8s-app-version k8s-muted" data-testid="app-version">
                      {t('service.uiVersion', { version: caps.data.version, commit: caps.data.build.commit, date: formatTime(caps.data.build.date) })}
                    </div>
                  )}
                </CardBody>
              </Card>
              <div style={{ marginTop: 16 }}>
                <LiveEvents clusters={cs} />
              </div>
            </GridItem>
          </Grid>
        )}
      </PageSection>
    </>
  );
}
