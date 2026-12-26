import { expect, test, vi } from "vite-plus/test"

import { AccountOperationCancelled } from "../../../src/bun/account-errors"
import { createKeychainAccess } from "../../../src/bun/keychain-access"
import { CodedError } from "../../../src/errors"

test("a credential replaced during the permission prompt is discarded", async () => {
  let revision = "first"
  const read = vi
    .fn()
    .mockImplementationOnce(() => {
      revision = "second"
      return "previous"
    })
    .mockReturnValue("current")
  const access = createKeychainAccess({
    revision: () => revision,
    read,
    write: vi.fn(),
    remove: vi.fn(),
  })
  await expect(access.load()).rejects.toThrow(AccountOperationCancelled)
  await expect(access.load()).resolves.toBe("current")
  expect(read).toHaveBeenCalledTimes(2)
})

test("an unverifiable item invalidates the old value and temporary errors allow recovery", async () => {
  let revision: string | undefined = "before"
  const read = vi
    .fn()
    .mockReturnValueOnce("previous")
    .mockImplementationOnce(() => {
      throw new CodedError("keychainAccess", "Service unavailable", -25291)
    })
    .mockReturnValue("current")
  const access = createKeychainAccess({
    revision: () => revision,
    read,
    write: vi.fn(),
    remove: vi.fn(),
  })
  await expect(access.load()).resolves.toBe("previous")
  revision = undefined
  await expect(access.load()).rejects.toThrow("Service unavailable")
  expect(access.denied).toBe(false)
  revision = "before"
  await expect(access.load()).resolves.toBe("current")
})

test("denying an identity update invalidates the token and stops reads until retry", async () => {
  const read = vi.fn().mockReturnValue("original")
  const write = vi.fn().mockImplementation(() => {
    throw new CodedError("keychainSave", "Not allowed", -25293)
  })
  const access = createKeychainAccess({
    revision: () => "version",
    read,
    write,
    remove: vi.fn(),
  })
  await expect(access.load()).resolves.toBe("original")
  await access.saveIdentity("original")
  expect(write).not.toHaveBeenCalled()
  await expect(access.saveIdentity("changed")).rejects.toThrow("Not allowed")
  await expect(access.load()).rejects.toMatchObject({ code: "keychainAccess" })
  expect(read).toHaveBeenCalledTimes(2)
  access.retry()
  await expect(access.load()).resolves.toBe("original")
  expect(read).toHaveBeenCalledTimes(3)
})
