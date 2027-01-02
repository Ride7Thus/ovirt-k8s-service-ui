// The application load balancers of a cluster, one for each Gateway. They are made and changed in the cluster: this page
// only shows them.
import { Button, ClipboardCopyButton, CodeBlock, CodeBlockAction, CodeBlockCode, EmptyState, EmptyStateBody, EmptyStateHeader, EmptyStateIcon, Modal, ModalVariant, Stack, StackItem } from '@patternfly/react-core';
import { NetworkIcon, SyncAltIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useState, type ReactNode } from 'react';
import type { Cluster, LoadBalancer } from '@k8s-ui/shared';
import { useLoadBalancers, useRefreshCluster } from '../../app/data';
import { formatTime, secondsSince } from '../../app/format';
import { Alert } from '../../components/Alert';
import { Capacity, Copy, Mono, Muted, StatusLabel, Tag } from '../../components/Bits';
import { ExternalLink, target } from '../../components/External';
import { hint, Hinted } from '../../components/Hint';
import { ErrorAlert, Loading } from '../../components/States';
import { useT } from '../../i18n';

/** how long before its end a certificate is pointed at */
const EXPIRES_SOON = 30;

const EXAMPLE = `apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: edge
  namespace: shop
spec:
  gatewayClassName: ovirt-alb
  listeners:
    - name: https
      protocol: HTTPS
      port: 443
      tls:
        certificateRefs:
          - name: shop-tls
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: site
  namespace: shop
spec:
  parentRefs:
    - name: edge
  hostnames:
    - shop.example.com
  rules:
    - backendRefs:
        - name: web
          port: 80
`;

export function LoadBalancersTab({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const balancers = useLoadBalancers(cluster.id);
  const refresh = useRefreshCluster(cluster.id);
  const [example, setExample] = useState(false);
  if (balancers.error && !balancers.data) return <ErrorAlert error={balancers.error} onRetry={() => balancers.refetch()} />;
  if (!balancers.data) return <Loading />;
  if (!balancers.data.length) {
    return (
      <EmptyState data-testid="balancers-empty">
        <EmptyStateHeader titleText={t('balancer.empty')} icon={<EmptyStateIcon icon={NetworkIcon} />} headingLevel="h2" />
        <EmptyStateBody>{t('balancer.what')}</EmptyStateBody>
        <div className="k8s-example">
          <Example />
        </div>
      </EmptyState>
    );
  }
  return (
    <Stack hasGutter data-testid="balancers">
      <StackItem className="k8s-balancer-actions">
        <Button variant="secondary" onClick={() => setExample(true)} data-testid="balancer-example">
          {t('balancer.example')}
        </Button>
        <Button variant="plain" aria-label={t('common.refresh')} onClick={refresh}>
          <SyncAltIcon />
        </Button>
      </StackItem>
      {balancers.data.map((b) => (
        <StackItem key={`${b.namespace}/${b.name}`}>
          <Balancer balancer={b} />
        </StackItem>
      ))}
      {example && (
        <Modal variant={ModalVariant.medium} title={t('balancer.exampleTitle')} isOpen onClose={() => setExample(false)}>
          <Example />
        </Modal>
      )}
    </Stack>
  );
}

function Example() {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <>
      <p>{t('balancer.exampleHelp')}</p>
      <CodeBlock
        actions={
          <CodeBlockAction>
            <ClipboardCopyButton
              id="copy-example"
              textId="example"
              aria-label={t('common.copy')}
              variant="plain"
              onClick={() => {
                void navigator.clipboard?.writeText(EXAMPLE);
                setCopied(true);
              }}
              onTooltipHidden={() => setCopied(false)}
            >
              {copied ? t('common.copied') : t('common.copy')}
            </ClipboardCopyButton>
          </CodeBlockAction>
        }
      >
        <CodeBlockCode id="example">{EXAMPLE}</CodeBlockCode>
      </CodeBlock>
    </>
  );
}

function Balancer({ balancer: b }: { balancer: LoadBalancer }) {
  const { t } = useT();
  const name = `${b.namespace}/${b.name}`;
  return (
    <section className="k8s-balancer" aria-label={name} data-testid={`balancer-${b.name}`}>
      <header>
        <h2>{name}</h2>
        <StatusLabel status={b.status} />
        <Hinted text={t(b.internal ? 'balancer.internalHelp' : 'balancer.externalHelp')}>
          <Tag>{t(b.internal ? 'balancer.internal' : 'balancer.external')}</Tag>
        </Hinted>
        <span className="k8s-balancer-address">
          {t('balancer.address')}: {b.address ? <Copy text={b.address} /> : <Muted>{t('balancer.noAddress')}</Muted>}
        </span>
        <span className="k8s-balancer-address" data-testid="balancer-allowed">
          {t('balancer.allowed')}:{' '}
          {b.allowed_cidrs === null ? <Muted>{t('balancer.allowedUnreadable')}</Muted> : b.allowed_cidrs.length ? b.allowed_cidrs.join(', ') : <Muted>{t('balancer.allowedAll')}</Muted>}
          {hint(t('balancer.allowedHelp'))}
        </span>
      </header>
      {b.status_reason && <div className="k8s-reason">{b.status_reason}</div>}
      {b.listeners.map((l) => l.problem && <Problem key={`l-${l.name}`} title={t('balancer.listenerProblem', { name: l.name })} text={l.problem} />)}
      {b.routes.map((r) => r.problem && <Problem key={`r-${r.namespace}/${r.name}`} title={t('balancer.routeProblem', { name: `${r.namespace}/${r.name}` })} text={r.problem} />)}
      <Listeners balancer={b} />
      <Rules balancer={b} />
      {b.services.length > 0 && <Services balancer={b} />}
    </section>
  );
}

const Problem = ({ title, text }: { title: string; text: string }) => (
  <Alert variant="warning" isInline isPlain title={title} data-testid="balancer-problem">
    {text}
  </Alert>
);

function Grid({ title, help, columns, rows }: { title: string; help?: string; columns: string[]; rows: ReactNode[][] }) {
  return (
    <>
      <h3>
        {title}
        {hint(help)}
      </h3>
      <Table variant="compact" aria-label={title} className="k8s-table">
        <Thead>
          <Tr>
            {columns.map((c) => (
              <Th key={c} modifier="nowrap">
                {c}
              </Th>
            ))}
          </Tr>
        </Thead>
        <Tbody>
          {rows.map((cells, i) => (
            <Tr key={i}>
              {cells.map((cell, j) => (
                <Td key={j} dataLabel={columns[j]}>
                  {cell}
                </Td>
              ))}
            </Tr>
          ))}
        </Tbody>
      </Table>
    </>
  );
}

function Listeners({ balancer }: { balancer: LoadBalancer }) {
  const { t } = useT();
  return (
    <Grid
      title={t('balancer.listeners')}
      columns={[t('balancer.listener'), t('balancer.port'), t('balancer.host'), t('balancer.certificate'), t('balancer.routeCount')]}
      rows={balancer.listeners.map((l) => [
        l.name,
        `${l.protocol} ${l.port}`,
        l.hostname ?? <Muted>{t('balancer.anyHost')}</Muted>,
        l.certificates.length ? l.certificates.map((c) => <Certificate key={c.name} certificate={c} />) : <Muted>—</Muted>,
        l.routes,
      ])}
    />
  );
}

function Certificate({ certificate: c }: { certificate: LoadBalancer['listeners'][number]['certificates'][number] }) {
  const { t } = useT();
  const days = Math.floor(-secondsSince(c.not_after) / 86_400);
  return (
    <div>
      {c.name} <Muted>({c.hostnames.join(', ')})</Muted>, {t('balancer.until', { time: formatTime(c.not_after) })}{' '}
      {days < EXPIRES_SOON && <Tag color={days < 0 ? 'red' : 'orange'}>{days < 0 ? t('balancer.expired') : t('balancer.expires', { n: days })}</Tag>}
    </div>
  );
}

function Rules({ balancer }: { balancer: LoadBalancer }) {
  const { t } = useT();
  if (!balancer.rules.length) {
    return (
      <>
        <h3>{t('balancer.rules')}</h3>
        <Muted>{t('balancer.noRules')}</Muted>
      </>
    );
  }
  return (
    <Grid
      title={t('balancer.rules')}
      help={t('balancer.rulesHelp')}
      columns={[t('balancer.host'), t('balancer.port'), t('balancer.path'), t('balancer.method'), t('balancer.goesTo'), t('balancer.route')]}
      rows={balancer.rules.map((r) => [
        r.hostname ?? <Muted>{t('balancer.anyHost')}</Muted>,
        r.ports.join(', '),
        <>
          <Mono>{r.path}</Mono> {r.path_exact && <Muted>({t('balancer.exact')})</Muted>}
        </>,
        r.method ?? <Muted>{t('balancer.anyMethod')}</Muted>,
        <Goes rule={r} />,
        r.route,
      ])}
    />
  );
}

/** What becomes of a request: several services get their shares of them. */
function Goes({ rule: r }: { rule: LoadBalancer['rules'][number] }) {
  const { t } = useT();
  if (r.redirect !== null) return <>{t('balancer.redirect', { to: r.redirect })}</>;
  if (r.respond !== null) return <Tag color={r.respond >= 500 ? 'red' : 'grey'}>{t('balancer.respond', { status: r.respond })}</Tag>;
  const all = r.services.reduce((sum, s) => sum + s.weight, 0);
  return (
    <>
      {r.services.map((s) => (
        <div key={s.service}>
          {s.service}
          {r.services.length > 1 && ` — ${Math.round((s.weight / all) * 100)}%`}
        </div>
      ))}
    </>
  );
}

function Services({ balancer }: { balancer: LoadBalancer }) {
  const { t } = useT();
  return (
    <Grid
      title={t('balancer.services')}
      help={t('balancer.healthyHelp')}
      columns={[t('balancer.service'), t('balancer.healthy'), t('balancer.silent')]}
      rows={balancer.services.map((s) => {
        const silent = s.nodes.filter((n) => !n.healthy);
        return [
          s.name,
          <Capacity ready={s.nodes.length - silent.length} desired={s.nodes.length} />,
          silent.length ? (
            silent.map((n) => (
              <div key={n.name}>
                <ExternalLink to={target.vm(n.name)}>{n.name}</ExternalLink>
                {n.message && `: ${n.message}`}
              </div>
            ))
          ) : (
            <Muted>—</Muted>
          ),
        ];
      })}
    />
  );
}
