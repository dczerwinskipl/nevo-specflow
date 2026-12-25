export const McpQuestionTransportLimits = {
  requests: 256,
  interactions: 64,
  pendingQuestions: 4,
  concurrentRequests: 8,
  requestBytes: 64 * 1024,
  /**
   * A request with the content of an artifact (256 KiB, more once escaped), and the hook of a tool
   * call, which carries all its arguments.
   */
  contentRequestBytes: 1024 * 1024,
  receiveMs: 5000,
  deliveryMs: 5000,
  cleanupMs: 5000,
  setupMs: 10000,
  humanResponseMs: 30 * 60 * 1000,
} as const;
