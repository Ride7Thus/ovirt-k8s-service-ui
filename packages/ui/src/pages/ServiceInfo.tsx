// Service info: ovirt-k8s-service (GET /v1/info) with the services it needs, this UI, and what
// the UI reads by itself: the lists of the engine and of ovirt-provider-ovn.
import { Card, CardBody, CardTitle, Grid, GridItem, PageSection } from '@patternfly/react-core';
import type { ReactNode } from 'react';
import { errorMessage, type Dependency } from '@k8s-ui/shared';
import { Alert } from '../components/Alert';
import { useCapabilities } from '../app/capabilities';
import { useClusters, useEngine, useInfo, useProvider } from '../app/data';
import { formatTime } from '../app/format';
import { Mono, Muted, UpDown } from '../components/Bits';
import { Fields } from '../components/Details';
import { PageHeader } from '../components/PageHeader';
import { ErrorAlert, Loading } from '../components/States';
import { useT } from '../i18n';

function DependencyState({ d }: { d: Dependency }) {
  const { t } = useT();
  const version = [d.version && t('service.has', { version: d.version }), d.min_version && t('service.needs', { version: d.min_version })].filter(Boolean).join(', ');
  return (
    <span data-testid={`dependency-${d.name}`}>
      <UpDown up={d.state === 'Ok'} label={t(`dependency.${d.state}`)} /> {t(`dependency.${d.state}`)}
      {version && ` (${version})`}
      {d.message && <div className="k8s-reason">{d.message}</div>}
    </span>
  );
}

export function ServiceInfo() {
  const { t } = useT();
  const info = useInfo();
  const caps = useCapabilities();
  const engine = useEngine();
  const provider = useProvider();
  // it tells why the controller does nothing when that is the database
  const clusters = useClusters();
  const old = info.data?.dependencies.find((d) => d.state === 'TooOld');

  /** how a list of the dialogs is read */
  const catalog = (configured: boolean, q: { isError: boolean; error: unknown; data?: unknown }, missing: string[] = []): ReactNode => {
    if (!configured) return <><UpDown up={null} /> {t('service.catalogOff')}</>;
    if (q.isError) return <><UpDown up={false} /> {t('service.catalogError', { error: errorMessage(q.error) })}</>;
    if (!q.data) return <Muted>{t('common.loading')}</Muted>;
    if (missing.length) return <><UpDown up={false} /> {t('service.catalogPart', { lists: missing.join(', ') })}</>;
    return <><UpDown up /> {t('dependency.Ok')}</>;
  };

  return (
    <>
      <PageHeader title={t('nav.service')} crumbs={[{ label: t('nav.service') }]} />
      <PageSection>
        <Grid hasGutter>
          <GridItem lg={6} md={12}>
            <Card isCompact className="k8s-card-accent" data-testid="service-backend">
              <CardTitle>{t('service.backend')}</CardTitle>
              <CardBody>
                {info.error && !info.data ? (
                  <ErrorAlert error={info.error} onRetry={() => info.refetch()} />
                ) : !info.data ? (
                  <Loading />
                ) : (
                  <>
                    {old && (
                      <Alert variant="warning" isInline title={t('cluster.blocked')} style={{ marginBottom: 12 }} data-testid="service-blocked">
                        {t('cluster.blockedOld', { name: old.name, version: old.version ?? '?', min: old.min_version ?? '?' })}
                      </Alert>
                    )}
                    <Fields
                      columns={1}
                      items={[
                        [t('common.version'), <Mono key="v">{info.data.version}</Mono>],
                        [t('service.commit'), <Mono key="c">{info.data.commit}</Mono>],
                        [
                          t('service.controller'),
                          <span key="s" data-testid="controller-state">
                            <UpDown up={info.data.controller.healthy} /> {t(info.data.controller.healthy ? 'service.healthy' : 'service.unhealthy')}
                            {!info.data.controller.healthy && <div className="k8s-reason">{clusters.error ? errorMessage(clusters.error) : t('service.unhealthyHelp')}</div>}
                          </span>,
                        ],
                        ...info.data.dependencies.map((d): [string, ReactNode] => [t(`dependency.${d.name}`), <DependencyState key={d.name} d={d} />]),
                      ]}
                    />
                  </>
                )}
              </CardBody>
            </Card>
          </GridItem>
          <GridItem lg={6} md={12}>
            <Card isCompact className="k8s-card-accent" data-testid="service-ui">
              <CardTitle>{t('service.ui')}</CardTitle>
              <CardBody>
                {caps.error ? (
                  <ErrorAlert error={caps.error} />
                ) : !caps.data ? (
                  <Loading />
                ) : (
                  <Fields
                    columns={1}
                    items={[
                      [t('common.version'), <Mono key="v">{caps.data.version}</Mono>],
                      [t('service.commit'), <Mono key="c">{caps.data.build.commit}</Mono>],
                      [t('service.buildDate'), formatTime(caps.data.build.date)],
                      [t('service.engineLists'), <span key="e" data-testid="engine-state">{catalog(caps.data.engine, engine, engine.data?.unavailable)}</span>],
                      [t('service.providerLists'), <span key="p" data-testid="provider-state">{catalog(caps.data.provider, provider)}</span>],
                    ]}
                  />
                )}
              </CardBody>
            </Card>
          </GridItem>
        </Grid>
      </PageSection>
    </>
  );
}
