import { dlopen, FFIType, ptr, toArrayBuffer } from "bun:ffi"
import { dirname, join } from "node:path"

import { CodedError } from "../errors"
import { createKeychainAccess, type KeychainAccount } from "./keychain-access"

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
const metadata = dlopen(join(dirname(process.execPath), "../Resources/app/native/keychain.dylib"), {
  keychainRevision: { args: ["buffer", "buffer", "buffer", "usize"], returns: "usize" },
})
const service = Buffer.from("CoTray OAuth\0")
const notFound = -25300

function revision(key: KeychainAccount) {
  const bytes = Buffer.alloc(1024)
  const size = Number(
    metadata.symbols.keychainRevision(service, Buffer.from(key + "\0"), bytes, bytes.length),
  )
  return size ? bytes.toString("base64", 0, size) : undefined
}

function find(key: KeychainAccount, password = false) {
  const account = Buffer.from(key)
  const size = new Uint32Array(1)
  const data = new BigUint64Array(1)
  const item = new BigUint64Array(1)
  const status = keychain.symbols.SecKeychainFindGenericPassword(
    null,
    service.length - 1,
    ptr(service),
    account.length,
    ptr(account),
    password ? ptr(size) : null,
    password ? ptr(data) : null,
    ptr(item),
  )
  if (status === notFound) return undefined
  if (status !== 0) throw new CodedError("keychainAccess", "Unable to access Keychain", status)
  if (!password) return { item: item[0]!, value: undefined }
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

function read(key: KeychainAccount) {
  const result = find(key, true)
  if (!result) return undefined
  core.symbols.CFRelease(result.item)
  return result.value
}

function write(key: KeychainAccount, value: string) {
  if (!value) throw new Error("Invalid refresh token")
  const existing = find(key)
  const account = Buffer.from(key)
  const bytes = Buffer.from(value)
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
        service.length - 1,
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
  if (status !== 0) throw new CodedError("keychainSave", "Unable to save token in Keychain", status)
}

function remove(key: KeychainAccount) {
  const existing = find(key)
  if (!existing) return
  try {
    const status = keychain.symbols.SecKeychainItemDelete(existing.item)
    if (status !== 0)
      throw new CodedError("keychainAccess", "Unable to delete token from Keychain", status)
  } finally {
    core.symbols.CFRelease(existing.item)
  }
}

export const credentials = createKeychainAccess({ revision, read, write, remove })
