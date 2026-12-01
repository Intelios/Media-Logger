import { useState, type ReactNode } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { cn } from '../../lib/utils_ui';

export function SettingSwitch({
    checked,
    onChange,
    label,
    disabled = false,
    busy = false,
    large = false,
}: {
    checked: boolean;
    onChange: (next: boolean) => void;
    label: string;
    disabled?: boolean;
    busy?: boolean;
    large?: boolean;
}) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            aria-busy={busy || undefined}
            disabled={disabled || busy}
            onClick={() => onChange(!checked)}
            className={cn('st-switch', checked && 'is-on', large && 'is-large', busy && 'is-busy')}
        >
            <span className="st-switch-knob">{busy && <Loader2 size={12} className="spin" />}</span>
        </button>
    );
}

export function SettingSegmented<T extends string | number>({
    options,
    value,
    onChange,
    label,
    disabled = false,
    className,
}: {
    options: readonly { value: T; label: ReactNode }[];
    value: T;
    onChange: (next: T) => void;
    label: string;
    disabled?: boolean;
    className?: string;
}) {
    return (
        <div role="radiogroup" aria-label={label} className={cn('st-seg', disabled && 'is-disabled', className)}>
            {options.map((option) => (
                <button
                    key={String(option.value)}
                    type="button"
                    role="radio"
                    aria-checked={option.value === value}
                    disabled={disabled}
                    onClick={() => onChange(option.value)}
                    className={cn(option.value === value && 'is-on')}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

/** A saved key shows masked with its last four characters; Replace swaps in a field. */
export function maskSecret(value: string): string {
    const tail = value.length > 8 ? value.slice(-4) : '';
    return `${'•'.repeat(12)}${tail}`;
}

export function SavedTag({ children = 'Saved' }: { children?: ReactNode }) {
    return (
        <span className="st-saved">
            <Check size={14} strokeWidth={2.8} />
            {children}
        </span>
    );
}

/**
 * One API key: masked with Replace once saved, a field with Save otherwise.
 * Drafts stay local so typing never touches the saved value until Save.
 */
export function SecretKeyField({
    saved,
    onSave,
    fieldLabel,
    placeholder,
}: {
    saved: string;
    onSave: (value: string) => void;
    fieldLabel: string;
    placeholder: string;
}) {
    const [editing, setEditing] = useState(!saved);
    const [draft, setDraft] = useState('');

    if (saved && !editing) {
        return (
            <div className="st-key-row">
                <span className="st-mask"><b>{fieldLabel}</b>{maskSecret(saved)}</span>
                <button type="button" className="st-btn" onClick={() => { setDraft(saved); setEditing(true); }}>
                    Replace
                </button>
            </div>
        );
    }

    const submit = () => {
        onSave(draft);
        setEditing(!draft.trim());
    };

    return (
        <form
            className="st-key-row"
            onSubmit={(event) => {
                event.preventDefault();
                submit();
            }}
        >
            <input
                className="st-field"
                type="text"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={placeholder}
                aria-label={fieldLabel}
                spellCheck={false}
                autoComplete="off"
            />
            <button type="submit" className="st-btn is-accent">Save</button>
            {saved && (
                <button type="button" className="st-btn is-quiet" onClick={() => { setDraft(''); setEditing(false); }}>
                    Cancel
                </button>
            )}
        </form>
    );
}
