import type { ReactNode } from 'react';

type Props = {
  children: ReactNode;
  className?: string;
};

export function StatusBar({ children, className }: Props) {
  return (
    <footer className={['doc-footer', 'ui-statusbar', className].filter(Boolean).join(' ')}>
      {children}
    </footer>
  );
}
