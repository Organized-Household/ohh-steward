import { describe, expect, it, vi } from 'vitest';

// The native module and React Native aren't loaded in tests: stand-ins with the module's own values.
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));

const { blockedFrom, kindFrom, resultFrom } = await import('./biometrics');

const STRONG = 3;
const WEAK = 2;
const FINGER = 1;
const FACE = 2;

describe('which strong biometric the phone has (build notes 1, 2)', () => {
  it('iPhone: Face ID, or Touch ID as fingerprint', () => {
    expect(kindFrom('ios', true, true, STRONG, [FACE])).toBe('face-id');
    expect(kindFrom('ios', true, true, STRONG, [FINGER])).toBe('fingerprint');
  });

  it('Android: only a strong biometric counts; a fingerprint is named first', () => {
    expect(kindFrom('android', true, true, STRONG, [FINGER, FACE])).toBe('fingerprint');
    expect(kindFrom('android', true, true, STRONG, [FACE])).toBe('face');
    expect(kindFrom('android', true, true, WEAK, [FACE])).toBeNull();
  });

  it('nothing set up, no hardware, or only the passcode: nothing offered', () => {
    expect(kindFrom('ios', false, true, STRONG, [FACE])).toBeNull();
    expect(kindFrom('ios', true, false, STRONG, [FACE])).toBeNull();
    expect(kindFrom('android', true, true, 1, [])).toBeNull();
    expect(kindFrom('ios', true, true, STRONG, [])).toBeNull();
  });
});

describe('the check’s answer', () => {
  it('a pass, a non-match, a cancel and anything else', () => {
    expect(resultFrom({ success: true })).toBe('pass');
    expect(resultFrom({ success: false, error: 'authentication_failed' })).toBe('fail');
    for (const error of ['user_cancel', 'user_fallback', 'system_cancel', 'app_cancel'] as const) {
      expect(resultFrom({ success: false, error })).toBe('cancel');
    }
    for (const error of ['lockout', 'not_enrolled', 'not_available', 'passcode_not_set', 'unknown'] as const) {
      expect(resultFrom({ success: false, error })).toBe('error');
    }
  });
});

describe('Face ID turned off for Steward (STEW-146 D-1)', () => {
  it('is blocked on an iPhone with Face ID that reports no usable biometric', () => {
    expect(blockedFrom('ios', false, [FACE])).toBe(true);
  });

  it('is not blocked when Face ID works, on Touch ID, on Android or with no biometric at all', () => {
    expect(blockedFrom('ios', true, [FACE])).toBe(false);
    expect(blockedFrom('ios', false, [FINGER])).toBe(false);
    expect(blockedFrom('ios', false, [])).toBe(false);
    expect(blockedFrom('android', false, [FACE])).toBe(false);
  });
});
