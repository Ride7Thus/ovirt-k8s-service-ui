// Display helpers shared by the pages.
import type { Cluster, ClusterStep, Problem } from '@k8s-ui/shared';
import type { T } from '../i18n';
import { en, type MessageKey } from '../i18n/en';

// undefined: the locale of the browser, whatever the language of WebAdmin is
const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** "Dec 28, 2026, 9:31 AM" as the browser writes it, in its time zone; "" for a time that is not there. */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return time.format(d);
}

/** "2 h 5 min", "12 min", "24 s" */
export function duration(seconds: number, t: T): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return t('common.seconds', { n: s });
  const m = Math.floor(s / 60);
  return m < 60 ? t('common.minutes', { n: m }) : t('common.hoursMinutes', { h: Math.floor(m / 60), m: m % 60 });
}

export const secondsSince = (iso: string) => (Date.now() - Date.parse(iso)) / 1000;

/** How long a step of the creation took, or takes until now. */
export function stepSeconds(s: ClusterStep): number | null {
  if (!s.started_at) return null;
  return s.finished_at ? (Date.parse(s.finished_at) - Date.parse(s.started_at)) / 1000 : secondsSince(s.started_at);
}

/** "4 vCPU · 8 GiB · 60 GiB disk" */
export function sizeText(x: { cpu: number; memory_gb: number; disk_size_gb: number }, t: T): string {
  return [t('common.vcpus', { n: x.cpu }), t('common.gib', { n: x.memory_gb }), t('common.disk', { n: x.disk_size_gb })].join(' · ');
}

/** What a cluster is called by its control plane. */
export const clusterType = (replicas: number): MessageKey => (replicas === 1 ? 'cluster.thin' : replicas === 3 ? 'cluster.standard' : 'cluster.faultTolerant');

/** "3.1 MiB", "12 MiB" */
export function mibText(bytes: number, t: T): string {
  const n = bytes / 1024 / 1024;
  return t('common.mib', { n: n < 10 ? n.toFixed(1) : Math.round(n) });
}

export function problemText(p: Problem, t: T): string {
  return t(`rule.${p.code}`, p.vars);
}

/** whether there is a text with this key */
export const known = (key: string): key is MessageKey => key in en;

/** A problem of a cluster in plain words; a code of a later version of the service as it is. */
export function issueTitle(code: string, t: T): string {
  const key = `issue.${code}`;
  return known(key) ? t(key) : code;
}

/** The Kubernetes API of the cluster is up: it gives kubeconfigs. */
export function isApiUp(c: Cluster): boolean {
  return c.status !== 'DELETING' && !!c.endpoint && c.progress.some((s) => s.step === 'ApiAvailable' && s.state === 'Done');
}

/** Saves a text as a file of the user. Nothing of it stays in the page. */
export function download(name: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
