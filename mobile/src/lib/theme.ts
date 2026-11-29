import type { ColorSchemeName } from 'react-native';
import type { Pace } from './usage';

/** DM Sans, loaded in the root layout. Custom fonts pick a weight by family, not `fontWeight`. */
export const fonts = {
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  semibold: 'DMSans_600SemiBold',
} as const;

/** The same fonts by PostScript name, for SwiftUI views (`@expo/ui`). */
export const swiftUIFonts = {
  regular: 'DMSans-Regular',
  medium: 'DMSans-Medium',
} as const;

/** iOS system colours, light and dark. */
export function palette(scheme: ColorSchemeName | null) {
  const dark = scheme === 'dark';
  return {
    dark,
    background: dark ? '#000000' : '#FFFFFF',
    groupedBackground: dark ? '#000000' : '#F2F2F7',
    text: dark ? '#F5F5F7' : '#0B0B0C',
    secondary: dark ? 'rgba(235,235,245,0.6)' : 'rgba(60,60,67,0.62)',
    tertiary: dark ? 'rgba(235,235,245,0.3)' : 'rgba(60,60,67,0.32)',
    hairline: dark ? 'rgba(84,84,88,0.55)' : 'rgba(60,60,67,0.14)',
    track: dark ? 'rgba(120,120,128,0.26)' : 'rgba(120,120,128,0.14)',
    tick: dark ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.55)',
    /** Ahead of pace, the one warning colour (the Mac app's "brand colours" rule). */
    warning: '#FF9500',
  };
}

export type Palette = ReturnType<typeof palette>;

/** Percent text colour: normal, or orange once a window is ahead of pace. */
export function paceColor(pace: Pace, colors: Palette): string {
  return pace === 'ahead' ? colors.warning : colors.text;
}
