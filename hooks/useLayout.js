// Live layout information. Unlike Dimensions.get() at module load, this
// updates on rotation, split screen, foldables and browser resizing.
import { useWindowDimensions } from 'react-native';

export const BREAKPOINTS = { medium: 600, expanded: 900, large: 1200 };

export function useLayout() {
  const { width, height, fontScale } = useWindowDimensions();
  const size = width >= BREAKPOINTS.expanded ? 'expanded' : width >= BREAKPOINTS.medium ? 'medium' : 'compact';
  return {
    width,
    height,
    fontScale,
    size,
    isCompact: size === 'compact',
    isMedium: size === 'medium',
    isExpanded: size === 'expanded',
    isLandscape: width > height,
    // Large text: switch side-by-side rows to stacked layouts.
    isLargeText: fontScale >= 1.3,
    // Columns for a card grid that keeps cards at least `minCard` wide.
    columns: (minCard = 320, max = 3) => Math.max(1, Math.min(max, Math.floor(width / minCard))),
    // Readable content width for forms / text on big screens.
    contentMaxWidth: size === 'compact' ? undefined : size === 'medium' ? 720 : 1100,
  };
}

export default useLayout;
