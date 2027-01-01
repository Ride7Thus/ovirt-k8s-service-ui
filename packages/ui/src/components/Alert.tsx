import { Alert as PfAlert, type AlertProps } from '@patternfly/react-core';
import { useT } from '../i18n';

/** Alert whose kind is told to screen readers in the language of the page, not in English. */
export function Alert({ variant = 'info', ...props }: AlertProps) {
  const { t } = useT();
  return <PfAlert variant={variant} variantLabel={`${t(`alert.${variant}`)}:`} {...props} />;
}
