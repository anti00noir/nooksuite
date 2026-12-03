import type { ReactNode } from 'react';

type ToolbarProps = {
  label?: string;
  className?: string;
  children: ReactNode;
};

export function Toolbar({ label, className, children }: ToolbarProps) {
  return (
    <div
      className={['ui-toolbar', className].filter(Boolean).join(' ')}
      role="toolbar"
      aria-label={label}
    >
      {children}
    </div>
  );
}

type ToolbarGroupProps = {
  className?: string;
  grow?: boolean;
  children: ReactNode;
};

export function ToolbarGroup({ className, grow, children }: ToolbarGroupProps) {
  return (
    <div
      className={[
        'ui-toolbar-group',
        grow ? 'is-grow' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  );
}

export function ToolbarSpacer() {
  return <span className="ui-toolbar-spacer" aria-hidden="true" />;
}
