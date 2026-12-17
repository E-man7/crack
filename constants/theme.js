// One colour palette for every role's screens (light + dark).
//
// Use `useColors()` in a component instead of hard-coding hex values, so
// screens look the same across parent, teacher, transport, director, admin
// and driver areas and dark mode works everywhere.
import { useTheme } from '../app/ThemeContext';

export const BRAND = '#037f8c';

export const palette = {
  light: {
    bg: '#F8F9FA',
    card: '#FFFFFF',
    cardAlt: '#F1F5F9',
    text: '#111827',
    muted: '#6B7280',
    border: '#E5E7EB',
    input: '#FFFFFF',
    primary: BRAND,
    primarySoft: 'rgba(3,127,140,0.10)',
    success: '#059669',
    successSoft: '#D1FAE5',
    warning: '#B45309',
    warningSoft: '#FEF3C7',
    danger: '#DC2626',
    dangerSoft: '#FEE2E2',
    info: '#2563EB',
    infoSoft: '#DBEAFE',
    skeleton: '#E5E7EB',
  },
  dark: {
    bg: '#181A20',
    card: '#23262F',
    cardAlt: '#2A2E38',
    text: '#F3F4F6',
    muted: '#9CA3AF',
    border: '#2F3340',
    input: '#1F222A',
    primary: '#49AAAE',
    primarySoft: 'rgba(73,170,174,0.16)',
    success: '#34D399',
    successSoft: 'rgba(52,211,153,0.15)',
    warning: '#FBBF24',
    warningSoft: 'rgba(251,191,36,0.15)',
    danger: '#F87171',
    dangerSoft: 'rgba(248,113,113,0.15)',
    info: '#60A5FA',
    infoSoft: 'rgba(96,165,250,0.15)',
    skeleton: '#2F3340',
  },
};

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

export function useColors() {
  const theme = useTheme();
  const dark = !!theme?.isDarkMode;
  return { ...(dark ? palette.dark : palette.light), dark };
}
