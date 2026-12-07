import { forwardRef, type ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: 'sm' | 'md';
}

const LOOK: Record<ButtonVariant, React.CSSProperties> = {
    primary: { background: 'var(--sys-terra)', color: '#FFFFFF', border: '1px solid var(--sys-terra)' },
    secondary: { background: '#FFFFFF', color: 'var(--sys-text)', border: '1px solid var(--sys-border)' },
    danger: { background: '#FFFFFF', color: 'var(--sys-danger)', border: '1px solid var(--sys-danger)' },
    ghost: { background: 'transparent', color: 'var(--sys-terra-text)', border: '1px solid transparent' },
};

/** The admin site's button. `type` defaults to "button". */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    { variant = 'primary', size = 'md', className = '', style, type = 'button', ...rest }, ref,
) {
    const pad = size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3.5 text-sm';
    const hover = variant === 'primary' ? 'hover:!bg-[var(--sys-terra-dark)]' : 'hover:bg-zinc-50';
    return (
        <button ref={ref} type={type}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${pad} ${hover} ${className}`}
            style={{ ...LOOK[variant], ...style }} {...rest} />
    );
});
