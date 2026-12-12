// Session storage for supabase-js on the phone: iOS Keychain / Android Keystore through
// expo-secure-store (ATD NFR-2). "This device only", so a restored backup on a new phone
// carries no session and the person signs in again (PIB §6.6).

export interface SecureStoreLike {
  getItemAsync(key: string, options?: { keychainAccessible?: number }): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: { keychainAccessible?: number }): Promise<void>;
  deleteItemAsync(key: string, options?: { keychainAccessible?: number }): Promise<void>;
}

export interface AuthStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

// expo-secure-store keys allow letters, digits, ".", "-" and "_" only.
const KEY_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

function checkKey(key: string): string {
  if (!KEY_PATTERN.test(key)) throw new Error('invalid_storage_key');
  return key;
}

export function createSecureStorage(store: SecureStoreLike, keychainAccessible: number): AuthStorage {
  const options = { keychainAccessible };
  return {
    getItem: (key) => store.getItemAsync(checkKey(key), options),
    setItem: (key, value) => store.setItemAsync(checkKey(key), value, options),
    removeItem: (key) => store.deleteItemAsync(checkKey(key), options),
  };
}
