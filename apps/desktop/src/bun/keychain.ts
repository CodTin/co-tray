import { dlopen, FFIType, ptr, toArrayBuffer } from "bun:ffi"

import { CodedError } from "../errors"

const keychain = dlopen("/System/Library/Frameworks/Security.framework/Security", {
  SecKeychainFindGenericPassword: {
    args: ["ptr", "u32", "ptr", "u32", "ptr", "ptr", "ptr", "ptr"],
    returns: "i32",
  },
  SecKeychainAddGenericPassword: {
    args: ["ptr", "u32", "ptr", "u32", "ptr", "u32", "ptr", "ptr"],
    returns: "i32",
  },
  SecKeychainItemModifyAttributesAndData: { args: ["ptr", "ptr", "u32", "ptr"], returns: "i32" },
  SecKeychainItemFreeContent: { args: ["ptr", "ptr"], returns: "i32" },
  SecKeychainItemDelete: { args: ["ptr"], returns: "i32" },
})
const core = dlopen("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", {
  CFRelease: { args: [FFIType.ptr], returns: FFIType.void },
})
const service = Buffer.from("CoTray OAuth")
const refreshAccount = Buffer.from("refresh-token")
const secretAccount = Buffer.from("client-secret")
const identityAccount = Buffer.from("verified-identity")
const notFound = -25300

function find(account: Buffer) {
  const size = new Uint32Array(1)
  const data = new BigUint64Array(1)
  const item = new BigUint64Array(1)
  const status = keychain.symbols.SecKeychainFindGenericPassword(
    null,
    service.length,
    ptr(service),
    account.length,
    ptr(account),
    ptr(size),
    ptr(data),
    ptr(item),
  )
  if (status === notFound) return undefined
  if (status !== 0) throw new CodedError("keychainAccess", "Unable to access Keychain")
  try {
    return {
      value: Buffer.from(toArrayBuffer(data[0]!, 0, size[0])).toString("utf8"),
      item: item[0]!,
    }
  } catch (error) {
    core.symbols.CFRelease(item[0]!)
    throw error
  } finally {
    keychain.symbols.SecKeychainItemFreeContent(null, data[0]!)
  }
}

async function load(account: Buffer) {
  const result = find(account)
  if (!result) return undefined
  core.symbols.CFRelease(result.item)
  return result.value
}

async function save(account: Buffer, value: string) {
  if (!value) throw new Error("Invalid refresh token")
  const bytes = Buffer.from(value)
  const existing = find(account)
  let status: number
  if (existing) {
    try {
      status = keychain.symbols.SecKeychainItemModifyAttributesAndData(
        existing.item,
        null,
        bytes.length,
        ptr(bytes),
      )
    } finally {
      core.symbols.CFRelease(existing.item)
      bytes.fill(0)
    }
  } else {
    try {
      status = keychain.symbols.SecKeychainAddGenericPassword(
        null,
        service.length,
        ptr(service),
        account.length,
        ptr(account),
        bytes.length,
        ptr(bytes),
        null,
      )
    } finally {
      bytes.fill(0)
    }
  }
  if (status !== 0) throw new CodedError("keychainSave", "Unable to save token in Keychain")
}

async function remove(account: Buffer) {
  const existing = find(account)
  if (!existing) return
  try {
    if (keychain.symbols.SecKeychainItemDelete(existing.item) !== 0)
      throw new Error("Unable to delete token from Keychain")
  } finally {
    core.symbols.CFRelease(existing.item)
  }
}

export const loadRefreshToken = () => load(refreshAccount)
export const saveRefreshToken = (value: string) => save(refreshAccount, value)
export const deleteRefreshToken = () => remove(refreshAccount)
export const loadClientSecret = () => load(secretAccount)
export const saveClientSecret = (value: string) => save(secretAccount, value)
export const deleteClientSecret = () => remove(secretAccount)
export const loadVerifiedIdentity = () => load(identityAccount)
export const saveVerifiedIdentity = (value: string) => save(identityAccount, value)
export const deleteVerifiedIdentity = () => remove(identityAccount)
