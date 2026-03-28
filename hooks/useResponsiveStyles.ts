import { Platform, useWindowDimensions } from 'react-native';
import { scale, verticalScale, moderateScale } from 'react-native-size-matters';

/**
 * Hook for responsive styling across all platforms
 * Provides scaling functions and device detection
 */
export function useResponsiveStyles() {
  const { width, height } = useWindowDimensions();

  // Device classification
  const isMobile = width < 600;
  const isTablet = width >= 600 && width < 1024;
  const isLargeScreen = width >= 1024;

  // Platform detection
  const isIOS = Platform.OS === 'ios';
  const isAndroid = Platform.OS === 'android';
  const isWeb = Platform.OS === 'web';

  /**
   * Get responsive value based on screen size
   * @param mobile - Value for mobile screens (< 600px)
   * @param tablet - Value for tablets (600-1024px)
   * @param desktop - Value for large screens (>= 1024px)
   */
  const rValue = (mobile: any, tablet?: any, desktop?: any) => {
    if (isLargeScreen) return desktop ?? tablet ?? mobile;
    if (isTablet) return tablet ?? mobile;
    return mobile;
  };

  /**
   * Get platform-specific value
   * @param iosValue - Value for iOS
   * @param androidValue - Value for Android
   * @param webValue - Value for Web
   */
  const platformValue = (iosValue: any, androidValue?: any, webValue?: any) => {
    if (isWeb) return webValue ?? androidValue ?? iosValue;
    if (isAndroid) return androidValue ?? iosValue;
    return iosValue;
  };

  return {
    // Dimensions
    width,
    height,

    // Device detection
    isMobile,
    isTablet,
    isLargeScreen,

    // Platform detection
    isIOS,
    isAndroid,
    isWeb,

    // Scaling functions from size-matters
    scale,
    verticalScale,
    moderateScale,

    // Responsive value selection
    rValue,
    platformValue,
  };
}
