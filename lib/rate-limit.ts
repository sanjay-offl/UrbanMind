interface RateWindow {
  count: number;
  resetAt: number;
}

const windows = new Map<string, RateWindow>();

/**
 * Process-local limiter for low-cost abuse protection. Production deployments
 * with multiple server instances should replace this with a shared store.
 */
export function checkRateLimit(
  request: Request,
  route: string,
  limit: number,
  windowMs: number,
  now = Date.now()
): boolean {
  const forwardedFor = request.headers.get('x-forwarded-for');
  const client =
    request.headers.get('x-real-ip') ??
    forwardedFor?.split(',')[0]?.trim() ??
    'unknown';
  const key = `${route}:${client}`;
  const current = windows.get(key);

  if (!current || current.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    if (windows.size > 5000) {
      for (const [entryKey, window] of windows) {
        if (window.resetAt <= now) windows.delete(entryKey);
      }
    }
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}
