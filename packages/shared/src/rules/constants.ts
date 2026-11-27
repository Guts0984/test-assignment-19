/** Rule values fixed by the assignment. Each is the default of an env variable. */
export const RULES = Object.freeze({
  deleteWindowHours: 48,
  pushGroupWindowMs: 5_000,
  muteShortHours: 8,
  syncMaxAgeDays: 30,
  syncMaxChanges: 50_000,
  readReceiptMaxMembers: 50,
  groupMaxMembers: 10_000,
  fileMaxBytes: 20 * 1024 * 1024,
  messagesPerWindow: 20,
  messageWindowSeconds: 10,
} as const);
