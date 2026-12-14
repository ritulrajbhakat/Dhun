import { describe, expect, it } from 'vitest';
import { svgToSafeDataUri } from './safeSvg';

describe('svgToSafeDataUri', () => {
  it('accepts a normal QR svg', () => {
    const uri = svgToSafeDataUri('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(uri.split(',')[1])).toContain('<rect/>');
  });
  it('accepts an xml-prolog svg', () => {
    expect(svgToSafeDataUri('<?xml version="1.0"?>\n<svg></svg>')).not.toBe('');
  });
  it.each([
    '<img src=x onerror=alert(1)>',
    '<div><svg></svg></div>',
    'javascript:alert(1)',
    '',
    '   ',
  ])('rejects non-svg input %j', (bad) => {
    expect(svgToSafeDataUri(bad)).toBe('');
  });
  it('handles null/undefined and oversized input', () => {
    expect(svgToSafeDataUri(null)).toBe('');
    expect(svgToSafeDataUri(undefined)).toBe('');
    expect(svgToSafeDataUri('<svg>' + 'a'.repeat(200_001) + '</svg>')).toBe('');
  });
});
