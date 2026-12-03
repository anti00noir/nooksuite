import type {
  ButtonHTMLAttributes,
  ReactNode,
  Ref,
} from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'primary',
  secondary: '',
  ghost: 'ghost',
  danger: 'danger',
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({
  variant = 'secondary',
  icon,
  className,
  children,
  type = 'button',
  ref,
  ...props
}: ButtonProps) {
  const classes = ['ui-button', VARIANT_CLASS[variant], className]
    .filter(Boolean)
    .join(' ');

  return (
    <button ref={ref} type={type} className={classes} {...props}>
      {icon ? (
        <span className="ui-button-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children ? <span className="ui-button-label">{children}</span> : null}
    </button>
  );
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  ref?: Ref<HTMLButtonElement>;
};

export function IconButton({
  label,
  icon,
  variant = 'ghost',
  className,
  type = 'button',
  ref,
  ...props
}: IconButtonProps) {
  const classes = [
    'ui-button',
    'ui-icon-button',
    VARIANT_CLASS[variant],
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      aria-label={label}
      title={label}
      {...props}
    >
      {icon}
    </button>
  );
}
