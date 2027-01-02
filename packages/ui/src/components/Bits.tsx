import { ClipboardCopy, Label, List, ListItem, Tooltip } from '@patternfly/react-core';
import { ArrowCircleDownIcon, ArrowCircleUpIcon, ExclamationCircleIcon, ExclamationTriangleIcon, InProgressIcon, QuestionCircleIcon } from '@patternfly/react-icons';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Backup, Cluster, ClusterStatus, LoadBalancer, Node, NodeGroupStatus } from '@k8s-ui/shared';
import { useT } from '../i18n';

/** oVirt-style up/down status arrow. */
export function UpDown({ up, label }: { up: boolean | null | undefined; label?: string }) {
  const { t } = useT();
  const text = label ?? (up ? t('common.up') : up === false ? t('common.down') : t('common.unknown'));
  const icon = up ? (
    <ArrowCircleUpIcon className="k8s-status-up" />
  ) : up === false ? (
    <ArrowCircleDownIcon className="k8s-status-down" />
  ) : (
    <QuestionCircleIcon className="k8s-status-unknown" />
  );
  return (
    <Tooltip content={text}>
      <span aria-label={text} data-status={up ? 'up' : up === false ? 'down' : 'unknown'}>
        {icon}
      </span>
    </Tooltip>
  );
}

export function NameLink({ to, children, testId }: { to: string; children: ReactNode; testId?: string }) {
  return (
    <Link to={to} onClick={(e) => e.stopPropagation()} data-testid={testId}>
      {children}
    </Link>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="k8s-mono">{children}</span>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <span className="k8s-muted">{children}</span>;
}

export function YesNo({ value }: { value: boolean | null | undefined }) {
  const { t } = useT();
  return <>{value ? t('common.yes') : t('common.no')}</>;
}

type Color = 'grey' | 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'cyan' | 'gold';

export function Tag({ children, color = 'grey', icon }: { children: ReactNode; color?: Color; icon?: ReactNode }) {
  return (
    <Label isCompact color={color} icon={icon}>
      {children}
    </Label>
  );
}

/** A short text with a button that copies it. */
export function Copy({ text, testId }: { text: string; testId?: string }) {
  const { t } = useT();
  return (
    <span className="k8s-mono" data-testid={testId} onClick={(e) => e.stopPropagation()}>
      <ClipboardCopy variant="inline-compact" isReadOnly hoverTip={t('common.copy')} clickTip={t('common.copied')}>
        {text}
      </ClipboardCopy>
    </span>
  );
}

type Status = ClusterStatus | NodeGroupStatus | Backup['status'] | LoadBalancer['status'];

const STATUS: Record<Status, { color: Color; icon?: ReactNode }> = {
  CREATING: { color: 'blue', icon: <InProgressIcon /> },
  ACTIVE: { color: 'green' },
  AVAILABLE: { color: 'green' },
  PENDING: { color: 'blue', icon: <InProgressIcon /> },
  UPDATING: { color: 'blue', icon: <InProgressIcon /> },
  DEGRADED: { color: 'orange', icon: <ExclamationTriangleIcon /> },
  FAILED: { color: 'red', icon: <ExclamationCircleIcon /> },
  DELETING: { color: 'orange', icon: <InProgressIcon /> },
};

/** Status of a cluster, a node group, a backup or a load balancer. */
export function StatusLabel({ status }: { status: Status }) {
  const { t } = useT();
  return (
    <span data-state={status}>
      <Tag color={STATUS[status].color} icon={STATUS[status].icon}>
        {t(`status.${status}`)}
      </Tag>
    </span>
  );
}

/** Status of a cluster with the number of its problems; the tooltip lists them. */
export function ClusterState({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const issues = cluster.health.issues;
  return (
    <span className="k8s-state">
      <StatusLabel status={cluster.status} />
      {issues.length > 0 && (
        <Tooltip
          content={
            <List isPlain>
              {issues.map((x, i) => (
                <ListItem key={i}>{`${x.code}: ${x.message}`}</ListItem>
              ))}
            </List>
          }
        >
          <span aria-label={t('issue.count', { n: issues.length })} data-testid={`issues-${cluster.name}`} tabIndex={0}>
            <ExclamationTriangleIcon className="k8s-status-warn" /> {issues.length}
          </span>
        </Tooltip>
      )}
    </span>
  );
}

/** The lifecycle state of a VM as ovirt-autoscaling has it, not translated. */
export function LifecycleLabel({ state }: { state: string | null }) {
  if (!state) return <Muted>—</Muted>;
  const color = state === 'InService' ? 'green' : state.startsWith('Pending') ? 'blue' : state === 'Failed' ? 'red' : state === 'Standby' ? 'grey' : 'orange';
  return (
    <Tag color={color} icon={state === 'InService' || state === 'Standby' ? undefined : <InProgressIcon />}>
      {state}
    </Tag>
  );
}

const BOOTSTRAP: Record<Exclude<Node['bootstrap_state'], 'Ready'>, Color> = { Waiting: 'grey', Issued: 'blue', Running: 'blue', Failed: 'red', Rejected: 'red' };

/** Ready / NotReady as Kubernetes tells; how far the node is while it starts, and why it does not. */
export function NodeState({ node }: { node: Node }) {
  const { t } = useT();
  const s = node.bootstrap_state;
  if (node.kubernetes_ready) return <Tag color="green">Ready</Tag>;
  if (s === 'Ready') return <Tag color="red" icon={<ExclamationCircleIcon />}>NotReady</Tag>;
  const bad = s === 'Failed' || s === 'Rejected';
  return (
    <span data-testid={`bootstrap-${s}`}>
      <Tooltip content={t(`bootstrap.${s}`)}>
        <span tabIndex={0}>
          <Tag color={BOOTSTRAP[s]} icon={bad ? <ExclamationCircleIcon /> : s === 'Waiting' ? undefined : <InProgressIcon />}>
            {s}
          </Tag>
        </span>
      </Tooltip>
      {node.bootstrap_message && <div className="k8s-reason">{node.bootstrap_message}</div>}
    </span>
  );
}

/** Nodes ready of those wanted, with a bar over [0, max] and a mark at the wanted number. */
export function Capacity({ ready, desired, max, testId }: { ready: number; desired: number; max?: number; testId?: string }) {
  const { t } = useT();
  const scale = Math.max(max ?? 0, desired, ready, 1);
  return (
    <Tooltip content={max === undefined ? t('node.capacityHelp', { n: ready, desired }) : t('group.capacityHelp', { n: ready, desired, max })}>
      <span className="k8s-capacity" data-testid={testId}>
        <span className="k8s-capacity-bar" aria-hidden>
          <span className="k8s-capacity-fill" style={{ width: `${(ready / scale) * 100}%`, background: ready < desired ? 'var(--ovirt-orange)' : undefined }} />
          <span className="k8s-capacity-desired" style={{ left: `calc(${(desired / scale) * 100}% - 1px)` }} />
        </span>
        <span>
          <b>{ready}</b> / {desired}
        </span>
      </span>
    </Tooltip>
  );
}

/** Tags or labels: key=value chips. */
export function TagChips({ tags }: { tags: Record<string, string> }) {
  const entries = Object.entries(tags);
  if (!entries.length) return <Muted>—</Muted>;
  return (
    <span className="k8s-tags">
      {entries.map(([k, v]) => (
        <Tag key={k} color="cyan">{v ? `${k}=${v}` : k}</Tag>
      ))}
    </span>
  );
}
