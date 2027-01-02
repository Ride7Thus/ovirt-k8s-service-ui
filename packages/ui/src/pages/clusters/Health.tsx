// What stands above the fields of a cluster: how far its creation is, and its problems.
import { Stack, StackItem } from '@patternfly/react-core';
import { CheckCircleIcon, ExclamationCircleIcon, InProgressIcon, MinusIcon, OutlinedClockIcon } from '@patternfly/react-icons';
import type { ReactNode } from 'react';
import type { Cluster, ClusterStep, HealthIssue } from '@k8s-ui/shared';
import { Alert } from '../../components/Alert';
import { duration, issueTitle, known, stepSeconds } from '../../app/format';
import { NameLink } from '../../components/Bits';
import { ResourceIds } from '../../components/External';
import { useT } from '../../i18n';

const ICONS: Record<ClusterStep['state'], ReactNode> = {
  Done: <CheckCircleIcon className="k8s-status-up" />,
  Running: <InProgressIcon style={{ color: 'var(--ovirt-blue)' }} />,
  Pending: <OutlinedClockIcon />,
  Failed: <ExclamationCircleIcon className="k8s-status-down" />,
  Skipped: <MinusIcon />,
};

export function Progress({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const failed = cluster.status === 'FAILED';
  return (
    <div className="k8s-steps" data-testid="progress">
      <h2>{t('progress.title')}</h2>
      {cluster.progress.map((s) => {
        const seconds = stepSeconds(s);
        return (
          <div key={s.step} className={`k8s-step k8s-step-${s.state}`} data-testid={`step-${s.step}`}>
            <span aria-hidden>{ICONS[s.state]}</span>
            <span className="k8s-step-name">{t(`step.${s.step}`)}</span>
            {/* the state in words: not by the icon only */}
            <span>{s.state === 'Done' && seconds !== null ? duration(seconds, t) : s.state === 'Running' && seconds !== null ? t('progress.running', { time: duration(seconds, t) }) : t(`progress.${s.state}`)}</span>
            <span className="k8s-step-text">{s.message}</span>
          </div>
        );
      })}
      {failed && (
        <p style={{ marginTop: 8 }}>
          {t('progress.look')} <NameLink to={`/clusters/${cluster.id}/events`}>{t('cluster.tabEvents')}</NameLink>, <NameLink to={`/clusters/${cluster.id}/nodes`}>{t('cluster.tabNodes')}</NameLink>
        </p>
      )}
    </div>
  );
}

/** A problem in plain words, the message of the service and what to do; a code of a later version as it is. */
function Issue({ cluster, issue }: { cluster: Cluster; issue: HealthIssue }) {
  const { t } = useT();
  const hint = `issue.${issue.code}.hint`;
  return (
    <Alert variant="warning" isInline title={issueTitle(issue.code, t)} data-testid={`issue-${issue.code}`}>
      <p>{issue.message}</p>
      {issue.resource_ids.length > 0 && (
        <p>
          <ResourceIds cluster={cluster} ids={issue.resource_ids} />
        </p>
      )}
      {known(hint) && <p>{t(hint)}</p>}
    </Alert>
  );
}

export function Health({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const creating = cluster.status === 'CREATING' || cluster.status === 'FAILED';
  return (
    <Stack hasGutter>
      {cluster.status === 'FAILED' && (
        <StackItem>
          <Alert variant="danger" isInline title={t('cluster.failed')} data-testid="cluster-failed">
            <p>{cluster.status_reason}</p>
            <p>{t('cluster.failedHelp')}</p>
          </Alert>
        </StackItem>
      )}
      {cluster.status === 'DELETING' && (
        <StackItem>
          <Alert variant="info" isInline title={t('cluster.deleting')} data-testid="cluster-deleting" />
        </StackItem>
      )}
      {cluster.status === 'UPDATING' && (
        <StackItem>
          <Alert variant="info" isInline title={t('cluster.updating')} data-testid="cluster-updating">
            <p>{cluster.status_reason}</p>
            <p>{t(cluster.control_plane.replicas > 1 ? 'cluster.updatingHelpMany' : 'cluster.updatingHelp')}</p>
          </Alert>
        </StackItem>
      )}
      {cluster.health.issues.map((issue, i) => (
        <StackItem key={i}>
          <Issue cluster={cluster} issue={issue} />
        </StackItem>
      ))}
      {creating && (
        <StackItem>
          <Progress cluster={cluster} />
        </StackItem>
      )}
    </Stack>
  );
}
