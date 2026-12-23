import { describe, expect, it } from '@jest/globals';
import { color } from './tokens';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe('colour contrast', () => {
  const backgrounds = ['midnight', 'sunken', 'surface', 'raised'] as const;
  const inks = ['text', 'textMuted', 'lime', 'live'] as const;

  it.each(backgrounds.flatMap((background) => inks.map((ink) => [ink, background] as const)))(
    '%s on %s meets WCAG AA for body text',
    (ink, background) => {
      expect(contrast(color[ink], color[background])).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('keeps labels on accent fills readable', () => {
    expect(contrast(color.midnight, color.lime)).toBeGreaterThanOrEqual(7);
    expect(contrast(color.midnight, color.live)).toBeGreaterThanOrEqual(4.5);
  });
});
