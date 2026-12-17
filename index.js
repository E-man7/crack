import { registerRootComponent } from 'expo';

import App from './App';
// Registers the driver's background location task before the app starts.
import './utils/driverTracking';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
