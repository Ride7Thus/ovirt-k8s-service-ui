import { Checkbox } from '@patternfly/react-core';
import { useState } from 'react';
import type { Cluster } from '@k8s-ui/shared';
import { EVENTS_LIMIT, useEvents, useRefreshCluster } from '../../app/data';
import { formatTime } from '../../app/format';
import { Muted, Tag } from '../../components/Bits';
import { ResourceList } from '../../components/ResourceList';
import { useT } from '../../i18n';

export function EventsTab({ cluster }: { cluster: Cluster }) {
  const { t } = useT();
  const events = useEvents(cluster.id);
  const refresh = useRefreshCluster(cluster.id);
  const [warnings, setWarnings] = useState(false);
  // the order of the service: events of the same second would mix
  const rows = events.data?.map((e, order) => ({ ...e, order })).filter((e) => !warnings || e.type === 'Warning');
  return (
    <>
      <ResourceList
        id="events"
        compact
        rows={rows}
        rowId={(e) => String(e.order)}
        isLoading={events.isLoading}
        error={events.error}
        onRetry={() => events.refetch()}
        onRefresh={refresh}
        searchText={(e) => `${e.reason} ${e.message} ${e.user ?? ''} ${e.resource_id ?? ''}`}
        emptyTitle={t(warnings ? 'event.noWarnings' : 'event.empty')}
        defaultSort={{ key: 'time', dir: 'asc' }}
        actions={() => <Checkbox id="events-warnings" label={t('event.warnings')} isChecked={warnings} onChange={(_e, v) => setWarnings(v)} />}
        columns={[
          { key: 'time', title: t('event.time'), render: (e) => formatTime(e.time), sort: (e) => e.order, nowrap: true },
          { key: 'type', title: t('event.type'), render: (e) => <Tag color={e.type === 'Warning' ? 'orange' : 'grey'}>{e.type}</Tag>, sort: (e) => e.type },
          { key: 'reason', title: t('event.reason'), render: (e) => e.reason, sort: (e) => e.reason, nowrap: true },
          { key: 'message', title: t('event.message'), render: (e) => e.message, width: 50 },
          { key: 'user', title: t('event.user'), render: (e) => e.user ?? <Muted>—</Muted>, sort: (e) => e.user },
        ]}
      />
      {events.data?.length === EVENTS_LIMIT && <Muted>{t('event.limit', { n: EVENTS_LIMIT })}</Muted>}
    </>
  );
}
