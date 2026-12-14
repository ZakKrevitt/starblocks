export class GateError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'GateError';
  }
}

export class RateLimitedError extends GateError {
  constructor(
    message: string,
    public retryAfterMs: number | null = null,
  ) {
    super('RATE_LIMITED', message);
  }
}

/** Parse a Retry-After header (seconds or HTTP date) into milliseconds from now. */
export function retryAfterMs(header: string | null | undefined, now = Date.now()) {
  if (!header?.trim()) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

export function classifyHttp(status: number, mutation = false) {
  if (status === 429) {
    return new GateError('RATE_LIMITED', 'Provider quota or rate limit reached. Resolve before resuming.');
  }
  if (status === 401 || status === 403) {
    return new GateError('AUTH_REQUIRED', 'Provider rejected the credentials or account permissions.');
  }
  if (status >= 500) {
    return new GateError(
      mutation ? 'UNKNOWN_SUBMISSION' : 'RETRYABLE_PROVIDER',
      mutation
        ? 'Provider submission outcome is uncertain. Check your OpenRouter activity before retrying.'
        : 'Provider temporarily unavailable.',
    );
  }
  return new GateError('TERMINAL_PROVIDER', `Provider rejected the operation (HTTP ${status}).`);
}
