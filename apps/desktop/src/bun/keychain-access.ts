import { CodedError } from "../errors"
import { AccountOperationCancelled } from "./account-errors"

export type KeychainAccount = "refresh-token" | "verified-identity" | "client-secret"

type Keychain = {
  revision: (key: KeychainAccount) => string | undefined
  read: (key: KeychainAccount) => string | undefined
  write: (key: KeychainAccount, value: string) => void
  remove: (key: KeychainAccount) => void
}

const requiresUserAction = new Set([-128, -25293, -25308, -25315])

export function createKeychainAccess(keychain: Keychain) {
  const cache = new Map<KeychainAccount, { revision: string; value: string }>()
  let denied = false
  function access<T>(operation: () => T) {
    if (denied) throw new CodedError("keychainAccess", "Unable to access Keychain")
    try {
      return operation()
    } catch (error) {
      cache.clear()
      if (error instanceof CodedError && requiresUserAction.has(error.status ?? 0)) denied = true
      throw error
    }
  }
  function read(key: KeychainAccount) {
    const entry = cache.get(key)
    const revision = keychain.revision(key)
    if (entry && entry.revision === revision) return entry.value
    cache.delete(key)
    const value = keychain.read(key)
    if (revision && value) {
      if (keychain.revision(key) !== revision) throw new AccountOperationCancelled()
      cache.set(key, { revision, value })
    }
    return value
  }
  function write(key: KeychainAccount, value: string) {
    cache.delete(key)
    keychain.write(key, value)
  }
  function remove(key: KeychainAccount) {
    cache.delete(key)
    keychain.remove(key)
  }
  return {
    get denied() {
      return denied
    },
    retry() {
      denied = false
    },
    load: async () => access(() => read("refresh-token")),
    save: async (token: string) => access(() => write("refresh-token", token)),
    delete: async () => access(() => remove("refresh-token")),
    loadIdentity: async () => access(() => read("verified-identity")),
    saveIdentity: async (value: string) =>
      access(() => {
        if (read("verified-identity") !== value) write("verified-identity", value)
      }),
    deleteIdentity: async () => access(() => remove("verified-identity")),
    saveClientSecret: async (value: string) => access(() => write("client-secret", value)),
    deleteClientSecret: async () => access(() => remove("client-secret")),
  }
}
