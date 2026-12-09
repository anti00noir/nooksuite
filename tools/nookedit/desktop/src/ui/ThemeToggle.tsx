import type { Theme } from '../lib/theme';
import { IconButton } from './Button';
import { MoonIcon, SunIcon } from './icons';

type Props = {
  theme: Theme;
  onToggle: () => void;
};

export function ThemeToggle({ theme, onToggle }: Props) {
  const next = theme === 'dark' ? 'light' : 'dark';

  return (
    <IconButton
      label={`Switch to ${next} theme`}
      icon={theme === 'dark' ? <SunIcon /> : <MoonIcon />}
      onClick={onToggle}
    />
  );
}
