'use client';
// The show/hide password field for the web (owner rule, Dec 13, 2026). It holds its own state, so it
// is a client component; the rest of the web UI stays hook-free and renders in server components.
// The eye is Lucide's Eye / EyeClosed (owner, Dec 13, 2026; STEW-185, Dec 21: closed while masked,
// open while shown).
import { Eye, EyeClosed } from 'lucide-react';
import { useState } from 'react';
import { cssColors, sizes } from '../tokens';
import { PASSWORD_TOGGLE_ICON_COLOR, passwordToggleLabel } from './specs';
import { rem } from './style-web';

export interface PasswordFieldProps {
  inputProps: React.InputHTMLAttributes<HTMLInputElement> & { id: string };
  label: string;
}

export function PasswordField({ inputProps, label }: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  const color = cssColors[PASSWORD_TOGGLE_ICON_COLOR];
  return (
    <div style={{ position: 'relative' }}>
      <input
        {...inputProps}
        type={shown ? 'text' : 'password'}
        style={{ ...inputProps.style, paddingRight: rem(sizes.minTouch + 4) }}
      />
      <button
        type="button"
        aria-label={passwordToggleLabel(label, shown)}
        aria-controls={inputProps.id}
        onClick={() => setShown((value) => !value)}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: rem(sizes.minTouch),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'transparent',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
        }}
      >
        {shown ? (
          <Eye aria-hidden="true" size={20} color={color} />
        ) : (
          <EyeClosed aria-hidden="true" size={20} color={color} />
        )}
      </button>
    </div>
  );
}
