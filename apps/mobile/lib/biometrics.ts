// The phone's biometric check, through expo-local-authentication (S11.10; DIP-S11.10 D-2, B-2 (a),
// reviewer's build notes 1 and 2). The only file that calls the module.
// - Only a strong biometric counts (Android BIOMETRIC_STRONG; on iPhone Face ID and Touch ID are
//   strong). A phone with only a weak face unlock is offered nothing.
// - The phone's passcode is never offered: iOS disableDeviceFallback, Android strong biometrics only.
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';
import type { BiometricKind, BiometricResult, Biometrics } from './face-unlock';

const CANCELS: readonly string[] = ['user_cancel', 'user_fallback', 'system_cancel', 'app_cancel'];

/** Maps the module's answer to the four outcomes face-unlock knows. Exported for tests. */
export function resultFrom(answer: LocalAuthentication.LocalAuthenticationResult): BiometricResult {
  if (answer.success) return 'pass';
  if (answer.error === 'authentication_failed') return 'fail';
  return CANCELS.includes(answer.error) ? 'cancel' : 'error';
}

/** Which strong biometric the phone has set up, from the module's answers. Exported for tests. */
export function kindFrom(
  os: string,
  hasHardware: boolean,
  enrolled: boolean,
  level: LocalAuthentication.SecurityLevel,
  types: readonly LocalAuthentication.AuthenticationType[],
): BiometricKind | null {
  if (!hasHardware || !enrolled || level !== LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG) return null;
  const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
  const finger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
  if (os === 'ios') return face ? 'face-id' : finger ? 'fingerprint' : null;
  // Android reports every kind the phone has; with a fingerprint set up, that's the strong one.
  return finger ? 'fingerprint' : face ? 'face' : null;
}

export const phoneBiometrics: Biometrics = {
  async available() {
    const [hasHardware, enrolled, level, types] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.getEnrolledLevelAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);
    return kindFrom(Platform.OS, hasHardware, enrolled, level, types);
  },
  async check(prompt: string) {
    const answer = await LocalAuthentication.authenticateAsync({
      promptMessage: prompt,
      cancelLabel: 'Cancel',
      disableDeviceFallback: true,
      biometricsSecurityLevel: 'strong',
    });
    return resultFrom(answer);
  },
};
