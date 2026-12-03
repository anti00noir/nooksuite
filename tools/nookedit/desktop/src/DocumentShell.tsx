import type { ReactNode } from 'react';

import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { BackIcon } from './ui/icons';

type Props = {
  title: string;
  subtitle: ReactNode;
  dirty: boolean;
  onBack: () => void;
  actions: ReactNode;
  error: string | null;
  onDismissError: () => void;
  children: ReactNode;
  footer?: ReactNode;
};

export function DocumentShell({
  title,
  subtitle,
  dirty,
  onBack,
  actions,
  error,
  onDismissError,
  children,
  footer,
}: Props) {
  return (
    <main className="document">
      <header className="doc-header">
        <Button
          variant="ghost"
          className="back"
          icon={<BackIcon />}
          onClick={onBack}
        >
          Library
        </Button>

        <div className="doc-heading">
          <h1 title={title}>
            {title}
            {dirty && (
              <span className="dirty-dot" aria-label="Unsaved changes" />
            )}
          </h1>
          <p className="doc-sub">{subtitle}</p>
        </div>

        <div className="doc-header-actions">{actions}</div>
      </header>

      {error && (
        <Alert tone="danger" onDismiss={onDismissError}>
          {error}
        </Alert>
      )}

      {children}
      {footer}
    </main>
  );
}
