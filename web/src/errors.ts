/** Typed errors, so that a program or an agent can branch on `code`. */
export type ErrorCode = 'timeout' | 'exited' | 'not-found' | 'io' | 'invalid' | 'unsupported' | 'restored' | 'agent-unavailable' | 'busy';
export class SandboxError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) { super(message); this.name = 'SandboxError'; this.code = code; }
}
