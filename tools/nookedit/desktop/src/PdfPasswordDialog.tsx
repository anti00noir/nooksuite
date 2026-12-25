import { useEffect, useRef, useState } from 'react';

type Props = {
  name: string;
  incorrect: boolean;
  onUnlock: (password: string) => void;
  onCancel: () => void;
};

export function PdfPasswordDialog({
  name,
  incorrect,
  onUnlock,
  onCancel,
}: Props) {
  const [password, setPassword] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <form
        className="dialog dialog-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-password-title"
        onSubmit={(event) => {
          event.preventDefault();
          onUnlock(password);
        }}
      >
        <h2 id="pdf-password-title">Password required</h2>
        <p>
          “{name}” is encrypted. Enter the user or owner password to open it.
          The password stays in memory for this editing session only.
        </p>
        {incorrect && (
          <p className="dialog-error" role="alert">
            That password did not open the document. Try again.
          </p>
        )}
        <label className="dialog-field">
          Password
          <input
            ref={inputRef}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
          />
        </label>
        <div className="dialog-actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Unlock
          </button>
        </div>
      </form>
    </div>
  );
}
