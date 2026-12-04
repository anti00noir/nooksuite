import { useEffect, useId, useRef } from 'react';

import { IconButton } from './Button';
import { CloseIcon } from './icons';

export type ShortcutGroup = {
  title: string;
  items: { keys: string; label: string }[];
};

type Props = {
  groups: ShortcutGroup[];
  onClose: () => void;
};

export function ShortcutsDialog({ groups, onClose }: Props) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      returnFocus.current?.focus();
    };
  }, []);

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="dialog shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="shortcuts-head">
          <h2 id={titleId}>Keyboard shortcuts</h2>
          <IconButton
            ref={closeRef}
            label="Close keyboard shortcuts"
            icon={<CloseIcon />}
            onClick={onClose}
          />
        </div>

        <div className="shortcuts-groups">
          {groups.map((group) => (
            <section key={group.title} className="shortcut-group">
              <h3>{group.title}</h3>
              <dl>
                {group.items.map((item) => (
                  <div key={item.label} className="shortcut-row">
                    <dt>
                      <kbd>{item.keys}</kbd>
                    </dt>
                    <dd>{item.label}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <p className="shortcuts-hint">
          Press <kbd>?</kbd> any time to open this list.
        </p>
      </div>
    </div>
  );
}
