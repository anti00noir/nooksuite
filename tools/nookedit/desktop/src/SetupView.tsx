import { Alert, Button, ThemeToggle } from './ui';
import { FolderIcon } from './ui/icons';
import type { Theme } from './lib/theme';

type Props = {
  available: boolean;
  busy: boolean;
  defaultPath: string | null;
  error: string | null;
  theme: Theme;
  onToggleTheme: () => void;
  onChoose: () => void;
  onUseDefault: () => void;
};

export function SetupView({
  available,
  busy,
  defaultPath,
  error,
  theme,
  onToggleTheme,
  onChoose,
  onUseDefault,
}: Props) {
  return (
    <main className="setup">
      <section className="setup-card">
        <div className="setup-head">
          <p className="eyebrow">NookEdit</p>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
        <h1>Choose a library</h1>
        <p className="setup-copy">
          Documents live in a folder you pick. NookBin will read the same library
          once the native host is available.
        </p>

        {defaultPath && (
          <p className="setup-default">
            Default location: <code>{defaultPath}</code>
          </p>
        )}

        <div className="setup-actions">
          <Button
            variant="primary"
            icon={<FolderIcon />}
            onClick={onChoose}
            disabled={!available || busy}
          >
            {busy ? 'Opening…' : 'Choose folder…'}
          </Button>
          <Button
            onClick={onUseDefault}
            disabled={!available || busy || !defaultPath}
          >
            Use default location
          </Button>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}

        {!available && (
          <p className="setup-note">
            This screen needs the desktop app. Run <code>npm run tauri dev</code>{' '}
            to open a library.
          </p>
        )}
      </section>
    </main>
  );
}
