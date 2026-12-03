import type { ReactNode } from 'react';

import { IconButton } from './Button';
import { AlertIcon, CloseIcon, InfoIcon } from './icons';

type Tone = 'danger' | 'warning' | 'info';

type Props = {
  tone?: Tone;
  children: ReactNode;
  onDismiss?: () => void;
  className?: string;
};

export function Alert({ tone = 'danger', children, onDismiss, className }: Props) {
  return (
    <div
      className={['ui-alert', `ui-alert-${tone}`, className].filter(Boolean).join(' ')}
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      <span className="ui-alert-icon" aria-hidden="true">
        {tone === 'info' ? <InfoIcon /> : <AlertIcon />}
      </span>
      <div className="ui-alert-body">{children}</div>
      {onDismiss ? (
        <IconButton
          label="Dismiss"
          icon={<CloseIcon />}
          onClick={onDismiss}
        />
      ) : null}
    </div>
  );
}
