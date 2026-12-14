/** For best-effort calls whose failure is acceptable but should still be diagnosable. */
export function logIgnored(error: unknown): void {
  // eslint-disable-next-line no-console
  console.warn('[dhun] ignored error:', error);
}
