export class AccountOperationCancelled extends Error {
  constructor() {
    super("Account operation cancelled")
  }
}
