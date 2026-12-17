/** Parse and format the price-check interval. */

export const SCAN_INTERVAL_MIN_MS = 60_000;
export const SCAN_INTERVAL_MAX_MS = 7 * 86_400_000;
export const SCAN_INTERVAL_DEFAULT_MS = 86_400_000;

/** Clamp a millisecond interval to the allowed range. */
export function clampScanInterval(ms) {
  if (ms == null || ms === '') return null;
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(SCAN_INTERVAL_MAX_MS, Math.max(SCAN_INTERVAL_MIN_MS, Math.floor(value)));
}

/** Stored value when set, otherwise the env / process default. */
export function resolveScanInterval(storedMs, fallbackMs = SCAN_INTERVAL_DEFAULT_MS) {
  const stored = clampScanInterval(storedMs);
  if (stored != null) return stored;
  return clampScanInterval(fallbackMs) || SCAN_INTERVAL_DEFAULT_MS;
}

/**
 * Parse a duration such as `6h`, `30m`, `1d`, `12 hours`, or a bare hour count.
 * Returns null when the text is not a duration.
 */
export function parseDuration(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw) return null;
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2] || 'h';
  let ms;
  if (unit.startsWith('m')) ms = amount * 60_000;
  else if (unit.startsWith('d')) ms = amount * 86_400_000;
  else ms = amount * 3_600_000;
  return clampScanInterval(ms);
}

/** Human-readable duration for replies. */
export function formatDuration(ms) {
  const value = clampScanInterval(ms);
  if (value == null) return 'unknown';
  if (value % 86_400_000 === 0) {
    const days = value / 86_400_000;
    return days === 1 ? '1 day' : `${days} days`;
  }
  if (value % 3_600_000 === 0) {
    const hours = value / 3_600_000;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  const minutes = Math.round(value / 60_000);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
