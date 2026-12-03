import type { ReactNode } from 'react';

type Props = {
  icon?: ReactNode;
  title: string;
  body: ReactNode;
  action?: ReactNode;
};

export function EmptyState({ icon, title, body, action }: Props) {
  return (
    <section className="ui-empty">
      {icon ? (
        <div className="ui-empty-icon" aria-hidden="true">
          {icon}
        </div>
      ) : null}
      <h2>{title}</h2>
      <p>{body}</p>
      {action}
    </section>
  );
}
