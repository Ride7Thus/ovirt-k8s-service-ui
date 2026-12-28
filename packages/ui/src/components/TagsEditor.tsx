// Tags or labels as rows of two fields, key and value: the link adds a row, the
// minus button of a row removes it. Rows with an empty key and value are ignored.
import { Button, Flex, FlexItem, TextInput } from '@patternfly/react-core';
import { MinusCircleIcon, PlusCircleIcon } from '@patternfly/react-icons';
import { useT } from '../i18n';

export interface TagRow {
  /** stable React key of the row */
  id: number;
  key: string;
  value: string;
}

let nextId = 1;

export function tagRows(tags: Record<string, string> | undefined): TagRow[] {
  return Object.entries(tags ?? {}).map(([key, value]) => ({ id: nextId++, key, value }));
}

export function TagsEditor({ id, rows, onChange, errorRow, addLabel }: { id: string; rows: TagRow[]; onChange: (rows: TagRow[]) => void; errorRow?: number; addLabel: string }) {
  const { t } = useT();
  const update = (rowId: number, patch: Partial<TagRow>) => onChange(rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)));
  return (
    <div data-testid={`${id}-editor`}>
      {rows.map((r, i) => (
        <Flex key={r.id} spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }} flexWrap={{ default: 'nowrap' }} style={{ marginBottom: 8 }} data-testid={`${id}-row-${i}`}>
          <FlexItem flex={{ default: 'flex_1' }}>
            <TextInput
              id={`${id}-key-${i}`}
              aria-label={t('pairs.key')}
              placeholder={t('pairs.key')}
              value={r.key}
              onChange={(_e, v) => update(r.id, { key: v })}
              validated={errorRow === i ? 'error' : 'default'}
            />
          </FlexItem>
          <FlexItem flex={{ default: 'flex_2' }}>
            <TextInput id={`${id}-value-${i}`} aria-label={t('pairs.value')} placeholder={t('pairs.value')} value={r.value} onChange={(_e, v) => update(r.id, { value: v })} />
          </FlexItem>
          <FlexItem>
            <Button variant="plain" aria-label={t('pairs.remove')} title={t('pairs.remove')} onClick={() => onChange(rows.filter((x) => x.id !== r.id))} data-testid={`${id}-remove-${i}`}>
              <MinusCircleIcon />
            </Button>
          </FlexItem>
        </Flex>
      ))}
      <Button variant="link" isInline icon={<PlusCircleIcon />} onClick={() => onChange([...rows, { id: nextId++, key: '', value: '' }])} data-testid={`${id}-add`}>
        {addLabel}
      </Button>
    </div>
  );
}
