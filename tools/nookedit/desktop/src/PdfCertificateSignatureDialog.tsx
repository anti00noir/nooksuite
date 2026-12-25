import { useEffect, useRef, useState } from 'react';

import { loadCertificateSigner } from './lib/pdf-cert-signatures';
import type {
  PdfCertificateSignatureRequest,
  PdfSignatureSummary,
} from './lib/pdf-cert-signatures';

export type PdfSignaturePageOption = {
  key: string;
  page: number;
};

type Props = {
  name: string;
  pages: PdfSignaturePageOption[];
  initialPageKey: string;
  encrypted: boolean;
  existing: PdfSignatureSummary[];
  pending: PdfCertificateSignatureRequest | null;
  busy: boolean;
  onCancel: () => void;
  onSign: (request: PdfCertificateSignatureRequest) => void;
  onRemovePending: () => void;
};

export function PdfCertificateSignatureDialog({
  name,
  pages,
  initialPageKey,
  encrypted,
  existing,
  pending,
  busy,
  onCancel,
  onSign,
  onRemovePending,
}: Props) {
  const [source, setSource] = useState<'pem' | 'pkcs12'>('pem');
  const [certificatePem, setCertificatePem] = useState('');
  const [certificateName, setCertificateName] = useState('');
  const [privateKeyPem, setPrivateKeyPem] = useState('');
  const [privateKeyName, setPrivateKeyName] = useState('');
  const [p12Data, setP12Data] = useState<Uint8Array | null>(null);
  const [p12Name, setP12Name] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [reason, setReason] = useState('');
  const [location, setLocation] = useState('');
  const [pageKey, setPageKey] = useState(initialPageKey);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy && !working) onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, working, onCancel]);

  useEffect(() => {
    if (!pages.some((page) => page.key === pageKey) && pages[0]) {
      setPageKey(pages[0].key);
    }
  }, [pageKey, pages]);

  async function submit() {
    if (pending || encrypted || working || busy) return;
    setWorking(true);
    setError(null);
    try {
      if (source === 'pem') {
        if (!certificatePem || !privateKeyPem) {
          throw new Error('Choose both the PEM certificate and its private key.');
        }
      } else if (!p12Data) {
        throw new Error('Choose a PKCS#12 (.p12 or .pfx) file.');
      }
      const signer = await loadCertificateSigner(
        source === 'pem'
          ? {
              kind: 'pem',
              certificatePem,
              privateKeyPem,
              passphrase: passphrase || undefined,
            }
          : {
              kind: 'pkcs12',
              data: p12Data!,
              passphrase: passphrase || undefined,
            },
      );
      onSign({
        id: `cert-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 8)}`,
        entryKey: pageKey || pages[0]?.key || '',
        rect: [36, 36, 220, 64],
        reason: reason.trim(),
        location: location.trim(),
        signer,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy && !working) {
          onCancel();
        }
      }}
    >
      <div
        className="dialog dialog-form dialog-settings dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-cert-sign-title"
      >
        <h2 id="pdf-cert-sign-title">Certificate signature</h2>
        <p>
          Add a cryptographic PDF signature to “{name}”. The signature covers
          the saved file and includes a visible signature box near the bottom
          left of the chosen page.
        </p>

        {existing.length > 0 && (
          <>
            <h3 className="settings-subhead">Existing signatures</h3>
            <ul className="signature-list">
              {existing.map((signature, index) => (
                <li key={signature.id || `${signature.fieldName}-${index}`}>
                  <strong>
                    {signature.signerName || signature.fieldName || 'Signature'}
                  </strong>
                  <span>
                    {[
                      signature.reason,
                      signature.location,
                      signature.signingTime,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Signed PDF field'}
                  </span>
                  <small
                    className={
                      signature.coversWholeDocument ? undefined : 'is-warning'
                    }
                  >
                    {signature.coversWholeDocument
                      ? 'Covers the whole document'
                      : `Modified after signing (${signature.modificationsAfterSignature} update${
                          signature.modificationsAfterSignature === 1 ? '' : 's'
                        })`}
                  </small>
                </li>
              ))}
            </ul>
            <p className="dialog-warning" role="note">
              Saving this PDF rewrites the file and invalidates existing
              certificate signatures.
            </p>
          </>
        )}

        {pending && (
          <div className="signature-pending">
            <div>
              <strong>Queued signature: {pending.signer.name}</strong>
              <span>
                {pending.reason || 'No reason given'}
                {pending.location ? ` · ${pending.location}` : ''}
              </span>
              <small>
                Save or export this PDF to apply it. Only one certificate
                signature can be queued per save.
              </small>
            </div>
            <button
              type="button"
              onClick={onRemovePending}
              disabled={busy || working}
            >
              Remove
            </button>
          </div>
        )}

        {encrypted && (
          <p className="dialog-warning" role="note">
            Password protection is active for this save. Remove protection
            before adding a certificate signature; the two cannot be saved
            together.
          </p>
        )}

        <div className="dialog-row">
          <label>
            Signing credentials
            <select
              value={source}
              onChange={(event) =>
                setSource(event.target.value as 'pem' | 'pkcs12')
              }
              disabled={busy || working || !!pending}
            >
              <option value="pem">PEM certificate + private key</option>
              <option value="pkcs12">PKCS#12 (.p12/.pfx)</option>
            </select>
          </label>
          <label>
            Signature page
            <select
              value={pageKey}
              onChange={(event) => setPageKey(event.target.value)}
              disabled={busy || working || !!pending}
            >
              {pages.map((page) => (
                <option key={page.key} value={page.key}>
                  Page {page.page}
                </option>
              ))}
            </select>
          </label>
        </div>

        {source === 'pem' ? (
          <div className="settings-grid">
            <label className="dialog-field">
              Certificate (PEM)
              <input
                type="file"
                accept=".pem,.crt,.cer,application/x-pem-file,application/x-x509-ca-cert"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setCertificatePem(await file.text());
                  setCertificateName(file.name);
                  setError(null);
                }}
                disabled={busy || working || !!pending}
              />
              {certificateName && (
                <small className="dialog-hint">{certificateName}</small>
              )}
            </label>
            <label className="dialog-field">
              Private key (PEM)
              <input
                type="file"
                accept=".pem,.key"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setPrivateKeyPem(await file.text());
                  setPrivateKeyName(file.name);
                  setError(null);
                }}
                disabled={busy || working || !!pending}
              />
              {privateKeyName && (
                <small className="dialog-hint">{privateKeyName}</small>
              )}
            </label>
          </div>
        ) : (
          <label className="dialog-field">
            PKCS#12 file
            <input
              type="file"
              accept=".p12,.pfx,application/x-pkcs12"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                setP12Data(new Uint8Array(await file.arrayBuffer()));
                setP12Name(file.name);
                setError(null);
              }}
              disabled={busy || working || !!pending}
            />
            {p12Name && <small className="dialog-hint">{p12Name}</small>}
          </label>
        )}

        <div className="settings-grid">
          <label className="dialog-field">
            Key passphrase (if encrypted)
            <input
              type="password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              autoComplete="off"
              disabled={busy || working || !!pending}
            />
          </label>
          <label className="dialog-field">
            Reason (optional)
            <input
              type="text"
              value={reason}
              placeholder="Approved this document"
              onChange={(event) => setReason(event.target.value)}
              disabled={busy || working || !!pending}
            />
          </label>
          <label className="dialog-field">
            Location (optional)
            <input
              type="text"
              value={location}
              placeholder="City, country"
              onChange={(event) => setLocation(event.target.value)}
              disabled={busy || working || !!pending}
            />
          </label>
        </div>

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
            disabled={busy || working}
          >
            Close
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => void submit()}
            disabled={
              busy || working || !!pending || encrypted || pages.length === 0
            }
          >
            {working
              ? 'Reading certificate…'
              : pending
                ? 'Signature queued'
                : 'Queue signature'}
          </button>
        </div>
      </div>
    </div>
  );
}
