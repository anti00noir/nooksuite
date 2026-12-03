import { IconButton } from './Button';
import { CheckIcon, CloseIcon } from './icons';

type Props = {
  message: string | null;
  onDismiss: () => void;
};

export function Toast({ message, onDismiss }: Props) {
  return (
    <div className="ui-toast-region" aria-live="polite" aria-atomic="true">
      {message ? (
        <div className="ui-toast" role="status">
          <span className="ui-toast-icon" aria-hidden="true">
            <CheckIcon />
          </span>
          <span className="ui-toast-message">{message}</span>
          <IconButton label="Dismiss" icon={<CloseIcon />} onClick={onDismiss} />
        </div>
      ) : null}
    </div>
  );
}
