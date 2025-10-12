import { Platform } from 'react-native';

let Marker;
if (Platform.OS === 'web') {
  // Web placeholder: renders nothing
  Marker = () => null;
} else {
  // Native version
  const { Marker: NativeMarker } = require('react-native-maps');
  Marker = NativeMarker;
}

export default Marker;