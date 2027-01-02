import { Tooltip } from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import type { ReactNode } from 'react';

/** What a field is for, behind a question mark next to its label. Errors and warnings do not belong here: they must be seen. */
export function Hint({ text }: { text: string }) {
  return (
    // the name of the button is the text already
    <Tooltip content={text} aria="none" isContentLeftAligned>
      <button type="button" className="k8s-hint" aria-label={text}>
        <OutlinedQuestionCircleIcon />
      </button>
    </Tooltip>
  );
}

export const hint = (text: string | undefined) => (text ? <Hint text={text} /> : undefined);

/** A checkbox or a radio button with a hint. Beside it, not in its label: that would be a second name of it. */
export function Hinted({ text, children }: { text?: string; children: ReactNode }) {
  return (
    <div className="k8s-hinted">
      {children}
      {hint(text)}
    </div>
  );
}
