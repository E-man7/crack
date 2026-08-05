import { Platform } from 'react-native';

export default Platform.OS === 'web'
  ? require('./LocationPicker.web').default
  : require('./LocationPicker.native').default;

export type { Coord } from './LocationPicker.native';