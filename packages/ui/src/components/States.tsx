import { AlertActionLink, Bullseye, Spinner } from '@patternfly/react-core';
import { ApiError, errorMessage } from '@k8s-ui/shared';
import { Alert } from './Alert';
import { useT } from '../i18n';

export function Loading() {
  const { t } = useT();
  return (
    <Bullseye style={{ minHeight: 160 }}>
      <Spinner size="lg" aria-label={t('common.loading')} />
    </Bullseye>
  );
}

/** API error as a PatternFly alert: "Error <code> — <title>: <message>". */
export function ErrorAlert({ error, onRetry, title }: { error: unknown; onRetry?: () => void; title?: string }) {
  const { t } = useT();
  const status = error instanceof ApiError ? error.status : undefined;
  const heading = title ?? (status ? `${t('common.error')} ${status}${error instanceof ApiError && error.title ? ` — ${error.title}` : ''}` : t('common.error'));
  return (
    <Alert
      variant="danger"
      isInline
      title={heading}
      data-testid="error-alert"
      actionLinks={onRetry ? <AlertActionLink onClick={onRetry}>{t('common.retry')}</AlertActionLink> : undefined}
    >
      {errorMessage(error)}
      {status === 403 && <p>{t('auth.noRole')}</p>}
    </Alert>
  );
}
