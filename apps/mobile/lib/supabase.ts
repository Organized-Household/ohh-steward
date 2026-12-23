// The Supabase clients on the phone (DIP-S3.1 §2).
import { type SupabaseClient } from '@supabase/supabase-js';
import { createClient } from './steward-client';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import type { EnvConfig } from '@ohh/shared';
import { createSecureStorage } from './secure-storage';

let mainClient: SupabaseClient | null = null;
// S11.10 (DIP-S11.10 B-1 (a)): while Steward is locked, token refresh is held, even when the app
// comes to the front.
let refreshHeld = false;

// The signed-in client. The session lives in the Keychain / Keystore, this device only.
export function supabaseFor(config: EnvConfig): SupabaseClient {
  if (mainClient) return mainClient;
  mainClient = createClient(config.supabaseUrl, config.publishableKey, {
    auth: {
      storage: createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
  const client = mainClient;
  // Refresh the token only while the app is in front (supabase-js guidance for React Native).
  AppState.addEventListener('change', (state) => {
    if (state === 'active' && !refreshHeld) void client.auth.startAutoRefresh();
    else void client.auth.stopAutoRefresh();
  });
  return client;
}

/** Holds token refresh while Steward is locked (S11.10), and lets it run again after an unlock. */
export function holdTokenRefresh(held: boolean): void {
  refreshHeld = held;
  if (!mainClient) return;
  if (held) void mainClient.auth.stopAutoRefresh();
  else if (AppState.currentState === 'active') void mainClient.auth.startAutoRefresh();
}

// Where the phone remembers the household code after a child signs in (DIP-S3.2 D-8):
// the same Keychain / Keystore rules as the session.
export function householdCodeStorage() {
  return createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
}

// Where the phone keeps the last-use time for the idle timeout (DIP-S3.3 D-1): the same
// Keychain / Keystore rules as the session, so it never moves to another phone.
export function idleStorage() {
  return createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
}

// Used only to ask for a reset email. It keeps nothing, and uses the implicit flow so the
// link carries the recovery session to the web page, which has no PKCE verifier (D-5).
export function resetClientFor(config: EnvConfig): SupabaseClient {
  return createClient(config.supabaseUrl, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' },
  });
}

// Where the phone keeps the last colour pair it showed (DIP-S1.6 B-2 (a)): one of five names,
// nothing private, kept with the same store so no new native module is needed.
export function colourStorage() {
  return createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
}

// Where the phone keeps the last body font it showed (DIP-S1.7 D-3): one of six names, nothing
// private, kept with the same store so no new native module is needed.
export function fontStorage() {
  return createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
}

// Where the phone keeps each person's notifications choice and the newest item it has seen
// (DIP-S11.1 B-5): the same Keychain / Keystore rules as the session.
export function notifyStorage() {
  return createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
}

// Where the phone keeps each person's Face ID choice and failed-try count (DIP-S11.10 D-1): the
// same Keychain / Keystore rules as the session, never loosened.
export function faceStorage() {
  return createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
}

// Where the phone keeps Not now on the leftover card, per month (DIP-STEW-120 D-7): the same
// Keychain / Keystore rules as the session, never loosened.
export function leftoverStorage() {
  return createSecureStorage(SecureStore, SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
}
