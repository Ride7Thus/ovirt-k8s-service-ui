// Small form helpers shared by the dialogs.
import { FormGroup, FormHelperText, FormSelect, FormSelectOption, HelperText, HelperTextItem, TextArea, TextInput } from '@patternfly/react-core';
import type { ReactNode } from 'react';
import { sshKeys, type EngineItem } from '@k8s-ui/shared';
import { problemText } from '../app/format';
import { useT } from '../i18n';
import { hint } from './Hint';

function helper(variant: 'default' | 'error' | 'warning', text: ReactNode, testId?: string) {
  return (
    <FormHelperText>
      <HelperText>
        <HelperTextItem variant={variant} hasIcon={variant === 'warning'} data-testid={testId}>
          {text}
        </HelperTextItem>
      </HelperText>
    </FormHelperText>
  );
}

export const fieldError = (text: ReactNode, id?: string) => helper('error', text, id && `error-${id}`);
/** A caution that does not block the dialog. */
export const fieldWarning = (text: ReactNode, id?: string) => helper('warning', text, id && `warning-${id}`);
/** What is so now; what a field is for goes into a Hint. */
export const fieldNote = (text: ReactNode) => helper('default', text);

/** Width of a short field: PF puts `style` of TextInput / FormSelect on the inner element, not on its wrapper. */
export function Narrow({ width = 140, children }: { width?: number; children: ReactNode }) {
  return <div style={{ maxWidth: width }}>{children}</div>;
}

/** A labelled text field; the error shows once something is typed (or with `strict`). */
export function TextField({
  id,
  label,
  value,
  onChange,
  error,
  help,
  note,
  isRequired,
  isDisabled,
  strict,
  width,
  placeholder,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  /** what the field is for, behind a question mark */
  help?: string;
  /** what is so now, under the field */
  note?: string;
  isRequired?: boolean;
  isDisabled?: boolean;
  strict?: boolean;
  width?: number;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const shown = error && (strict || value) ? error : undefined;
  const input = <TextInput id={id} value={value} onChange={(_e, v) => onChange(v)} validated={shown ? 'error' : 'default'} isDisabled={isDisabled} placeholder={placeholder} autoFocus={autoFocus} isRequired={isRequired} />;
  return (
    <FormGroup label={label} labelIcon={hint(help)} fieldId={id} isRequired={isRequired}>
      {width ? <Narrow width={width}>{input}</Narrow> : input}
      {shown ? fieldError(shown, id) : note ? fieldNote(note) : null}
    </FormGroup>
  );
}

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 7);

/** A whole number typed as text ("" is no value). */
export function NumberField(p: Omit<Parameters<typeof TextField>[0], 'width'>) {
  return <TextField {...p} strict width={140} onChange={(v) => p.onChange(digits(v))} />;
}

const UUID_PLACEHOLDER = '00000000-0000-0000-0000-000000000000';

/** A choice of engine or provider objects, or an ID field when there is no list to choose from. */
export function ItemSelect<I extends EngineItem>({
  id,
  value,
  onChange,
  items,
  available,
  loading,
  empty,
  label = (x) => x.name,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  items: I[];
  available: boolean;
  loading: boolean;
  /** what no value means */
  empty: string;
  label?: (x: I) => string;
}) {
  const { t } = useT();
  if (!available) return <TextInput id={id} value={value} onChange={(_e, v) => onChange(v.trim())} placeholder={UUID_PLACEHOLDER} />;
  return (
    <FormSelect id={id} value={value} onChange={(_e, v) => onChange(v)}>
      <FormSelectOption value="" label={loading ? t('common.loading') : empty} />
      {value && !items.some((x) => x.id === value) && <FormSelectOption value={value} label={value} />}
      {items.map((x) => (
        <FormSelectOption key={x.id} value={x.id} label={label(x)} />
      ))}
    </FormSelect>
  );
}

/** Public keys, one per line. A private one is refused here: it is not sent anywhere. */
export function SshKeysField({ id, value, onChange, help, error }: { id: string; value: string; onChange: (v: string) => void; help: string; error?: string }) {
  const { t } = useT();
  const { problem } = sshKeys(value);
  const shown = problem ? problemText(problem, t) : error;
  return (
    <FormGroup label={t('cluster.sshKeys')} labelIcon={hint(help)} fieldId={id}>
      <TextArea id={id} className="k8s-script-input" value={value} onChange={(_e, v) => onChange(v)} rows={4} placeholder="ssh-ed25519 AAAA… user@host" validated={shown ? 'error' : 'default'} resizeOrientation="vertical" />
      {shown ? fieldError(shown, id) : null}
    </FormGroup>
  );
}
