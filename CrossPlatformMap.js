import { Platform } from 'react-native';

let MapComponent;
if (Platform.OS === 'web') {
  // Use a web-compatible map, e.g., react-leaflet
  MapComponent = require('./WebMap').default;
} else {
  // Use react-native-maps for native
  MapComponent = require('react-native-maps').default;
}

export default MapComponent;
