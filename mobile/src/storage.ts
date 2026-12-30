import * as SecureStore from 'expo-secure-store';

/**
 * Shared SecureStore options. AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY keeps the session readable by the
 * notification background task while the phone is locked after the first unlock, without syncing
 * tokens to other devices.
 */
export const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
