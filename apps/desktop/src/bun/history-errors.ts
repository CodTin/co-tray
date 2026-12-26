export class HistoryCleanupCancelled extends Error {
  constructor() {
    super("History cleanup was cancelled")
  }
}
