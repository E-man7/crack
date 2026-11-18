// Type entry point only. Metro resolves RoutePreviewMap.native.tsx on
// iOS/Android and RoutePreviewMap.web.tsx on web before this file.
export { default } from './RoutePreviewMap.native';
export type { PreviewStop, RoutePreviewMapProps } from './RoutePreviewMap.types';
