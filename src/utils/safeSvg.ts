/**
 * Turns SVG markup (e.g. the QR code returned by the helper, or restored from
 * localStorage) into an <img>-safe data URI. Browsers never execute scripts or
 * event handlers inside SVG loaded through <img>, so this removes the XSS sink that
 * `dangerouslySetInnerHTML` created. Returns '' for anything that is not an <svg> document.
 */
export function svgToSafeDataUri(svg: string | null | undefined): string {
  const trimmed = (svg ?? '').trim();
  if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(trimmed) || trimmed.length > 200_000) return '';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
}
