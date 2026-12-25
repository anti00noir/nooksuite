import { useEffect, useRef, useState } from 'react';

import {
  clonePdfSecuritySettings,
  isWeakPdfEncryption,
  PDF_ENCRYPTION_ALGORITHMS,
  PDF_PERMISSION_FIELDS,
  validatePdfSecurity,
  type PdfEncryptionAlgorithm,
  type PdfSecurityMode,
  type PdfSecurityPermissions,
  type PdfSecuritySettings,
} from './lib/pdf-security';

type Props = {
  name: string;
  encrypted: boolean;
  settings: PdfSecuritySettings;
  hasSignatures: boolean;
  busy: boolean;
  onCancel: () => void;
  onApply: (settings: PdfSecuritySettings) => void;
};

export function PdfSecurityDialog({
  name,
  encrypted,
  settings,
  hasSignatures,
  busy,
  onCancel,
  onApply,
}: Props) {
  const [draft, setDraft] = useState<PdfSecuritySettings>(() => {
    const initial = clonePdfSecuritySettings(settings);
    if (!encrypted && initial.mode === 'unchanged') {
      initial.mode = 'protect';
    }
    return initial;
  });
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  function setMode(mode: PdfSecurityMode) {
    setDraft((current) => ({ ...current, mode }));
    setError(null);
  }

  function setPassword(key: 'userPassword' | 'ownerPassword', value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(null);
  }

  function setAlgorithm(algorithm: PdfEncryptionAlgorithm) {
    setDraft((current) => ({ ...current, algorithm }));
    setError(null);
  }

  function setPermission(
    key: keyof PdfSecurityPermissions,
    value: boolean,
  ) {
    setDraft((current) => ({
      ...current,
      permissions: { ...current.permissions, [key]: value },
    }));
  }

  function submit() {
    const errorMessage = validatePdfSecurity(draft);
    if (errorMessage) {
      setError(errorMessage);
      return;
    }
    onApply(clonePdfSecuritySettings(draft));
  }

  const protecting = draft.mode === 'protect';

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="dialog dialog-form dialog-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-security-title"
      >
        <h2 id="pdf-security-title">Password protection</h2>
        <p>
          Protect “{name}” with a password and permissions, keep its current
          protection, or remove protection when saving.
        </p>

        {encrypted && (
          <label className="dialog-choice">
            <input
              type="radio"
              name="pdf-security-mode"
              checked={draft.mode === 'unchanged'}
              onChange={() => setMode('unchanged')}
              disabled={busy}
            />
            <span>
              Keep current protection
              <small>
                Re-encrypts with the password used to open this document
                (AES-256, all permissions allowed).
              </small>
            </span>
          </label>
        )}

        <label className="dialog-choice">
          <input
            type="radio"
            name="pdf-security-mode"
            checked={draft.mode === 'protect'}
            onChange={() => setMode('protect')}
            disabled={busy}
          />
          <span>
            {encrypted ? 'Change passwords and permissions' : 'Protect with a password'}
            <small>
              {encrypted
                ? 'Replace the existing protection with new passwords and permissions.'
                : 'Require a password to open the saved PDF.'}
            </small>
          </span>
        </label>

        {encrypted && (
          <label className="dialog-choice">
            <input
              type="radio"
              name="pdf-security-mode"
              checked={draft.mode === 'remove'}
              onChange={() => setMode('remove')}
              disabled={busy}
            />
            <span>
              Remove protection
              <small>
                Saves the PDF without encryption or password requirements.
              </small>
            </span>
          </label>
        )}

        {protecting && (
          <>
            <div className="dialog-row settings-passwords">
              <label>
                User password (to open)
                <input
                  type="password"
                  value={draft.userPassword}
                  onChange={(event) =>
                    setPassword('userPassword', event.target.value)
                  }
                  autoComplete="new-password"
                  disabled={busy}
                />
              </label>
              <label>
                Owner password (full access)
                <input
                  type="password"
                  value={draft.ownerPassword}
                  onChange={(event) =>
                    setPassword('ownerPassword', event.target.value)
                  }
                  autoComplete="new-password"
                  disabled={busy}
                />
              </label>
            </div>
            <p className="dialog-hint settings-hint">
              Enter at least one password. Passwords stay in memory for this
              session and are needed again to reopen or change protection.
            </p>

            <div className="dialog-row">
              <label>
                Encryption
                <select
                  value={draft.algorithm}
                  onChange={(event) =>
                    setAlgorithm(event.target.value as PdfEncryptionAlgorithm)
                  }
                  disabled={busy}
                >
                  {PDF_ENCRYPTION_ALGORITHMS.map((algorithm) => (
                    <option key={algorithm} value={algorithm}>
                      {algorithm === 'AES-256'
                        ? 'AES-256 (recommended)'
                        : algorithm === 'AES-128'
                          ? 'AES-128 (older viewers)'
                          : algorithm === 'RC4-128'
                            ? 'RC4-128 (weak)'
                            : 'RC4-40 (weak)'}
                    </option>
                  ))}
                </select>
              </label>
              {isWeakPdfEncryption(draft.algorithm) && (
                <label className="settings-check settings-weak">
                  <input
                    type="checkbox"
                    checked={draft.allowWeakCryptography}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        allowWeakCryptography: event.target.checked,
                      }))
                    }
                    disabled={busy}
                  />
                  <span>Allow weak RC4 encryption for older viewers</span>
                </label>
              )}
            </div>

            <fieldset className="settings-fieldset">
              <legend>Allowed actions</legend>
              {PDF_PERMISSION_FIELDS.map((permission) => (
                <label className="settings-check" key={permission.key}>
                  <input
                    type="checkbox"
                    checked={draft.permissions[permission.key]}
                    onChange={(event) =>
                      setPermission(permission.key, event.target.checked)
                    }
                    disabled={busy}
                  />
                  <span>
                    {permission.label}
                    <small>{permission.description}</small>
                  </span>
                </label>
              ))}
            </fieldset>
          </>
        )}

        {hasSignatures && (
          <p className="dialog-warning" role="note">
            This document already has a certificate signature. Saving changes
            rewrites the file and invalidates existing signatures.
          </p>
        )}
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}

        <div className="dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className={draft.mode === 'remove' ? 'primary danger' : 'primary'}
            onClick={submit}
            disabled={busy}
          >
            {draft.mode === 'remove' ? 'Remove protection' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  );
}
