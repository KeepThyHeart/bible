/**
 * The four plain-word text sizes offered in Preferences and the Bible's Aa panel.
 * Each one is a value of the existing whole-app Text scale (`globalFontScale`),
 * so choosing one resizes Bible text and every study tool together.
 */
export type TextSizeId = 'small' | 'normal' | 'large' | 'xlarge';

export const TEXT_SIZE_PRESETS: ReadonlyArray<{ id: TextSizeId; scale: number; labelKey: string }> = [
  { id: 'small', scale: 0.9, labelKey: 'textSize.small' },
  { id: 'normal', scale: 1.0, labelKey: 'textSize.normal' },
  { id: 'large', scale: 1.2, labelKey: 'textSize.large' },
  { id: 'xlarge', scale: 1.4, labelKey: 'textSize.extraLarge' },
];

/** Which preset matches `scale` (to the nearest percent), or null for a custom value. Never rewrites it. */
export function presetForScale(scale: number): TextSizeId | null {
  const pct = Math.round(scale * 100);
  return TEXT_SIZE_PRESETS.find(p => Math.round(p.scale * 100) === pct)?.id ?? null;
}

export function scaleForPreset(id: TextSizeId): number {
  return TEXT_SIZE_PRESETS.find(p => p.id === id)!.scale;
}
