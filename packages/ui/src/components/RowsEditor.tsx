// Rows of fields with + and − buttons, like the tags editor: the taints of
// a node group.
import { Button, Flex, FlexItem } from '@patternfly/react-core';
import { MinusCircleIcon, PlusCircleIcon } from '@patternfly/react-icons';
import type { ReactNode } from 'react';

let nextId = 1;

/** A stable React key for a new row. */
export const rowId = () => nextId++;

export function RowsEditor<R extends { id: number }>({
  id,
  rows,
  onChange,
  make,
  render,
  addLabel,
  removeLabel,
}: {
  id: string;
  rows: R[];
  onChange: (rows: R[]) => void;
  /** a new empty row */
  make: () => Omit<R, 'id'>;
  /** the fields of a row; `update` changes this row */
  render: (row: R, i: number, update: (patch: Partial<R>) => void) => ReactNode;
  addLabel: string;
  removeLabel: string;
}) {
  const update = (rid: number, patch: Partial<R>) => onChange(rows.map((r) => (r.id === rid ? { ...r, ...patch } : r)));
  return (
    <div data-testid={`${id}-editor`}>
      {rows.map((r, i) => (
        <Flex key={r.id} spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsFlexStart' }} flexWrap={{ default: 'nowrap' }} style={{ marginBottom: 8 }} data-testid={`${id}-row-${i}`}>
          {render(r, i, (patch) => update(r.id, patch))}
          <FlexItem>
            <Button variant="plain" aria-label={removeLabel} title={removeLabel} onClick={() => onChange(rows.filter((x) => x.id !== r.id))} data-testid={`${id}-remove-${i}`}>
              <MinusCircleIcon />
            </Button>
          </FlexItem>
        </Flex>
      ))}
      <Button variant="link" isInline icon={<PlusCircleIcon />} onClick={() => onChange([...rows, { ...make(), id: rowId() } as R])} data-testid={`${id}-add`}>
        {addLabel}
      </Button>
    </div>
  );
}
