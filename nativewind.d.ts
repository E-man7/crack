// nativewind.d.ts
import "nativewind";

// Extend React Native types to include className
declare module "react-native" {
  interface ViewProps {
    className?: string;
  }
  interface TextProps {
    className?: string;
  }
  interface ImageProps {
    className?: string;
  }
  // Add other components as needed
}