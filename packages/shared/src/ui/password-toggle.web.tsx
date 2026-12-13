'use client';
// The show/hide password field for the web (owner rule, Dec 13, 2026). It holds its own state, so it
// is a client component; the rest of the web UI stays hook-free and renders in server components.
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
        <svg
          aria-hidden="true"
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
          {shown ? <line x1="4" y1="20" x2="20" y2="4" /> : null}
        </svg>
      </button>
    </div>
  );
}
