# NativeWind Setup for Expo (React Native + Web)

1. Install NativeWind:
   ```
   npm install nativewind
   ```

2. Install peer dependencies:
   ```
   npm install react-native-svg
   ```

3. Configure Babel:
   - Edit `babel.config.js` and add `"nativewind/babel"` to the plugins array.

   Example:
   ```js
   // ...existing code...
   module.exports = function(api) {
     // ...existing code...
     return {
       presets: [
         // ...existing code...
       ],
       plugins: [
         // ...existing code...
         "nativewind/babel",
       ],
     };
   };
   // ...existing code...
   ```

4. (Optional) For TypeScript, add NativeWind types:
   ```
   npm install --save-dev @types/nativewind
   ```

5. Use NativeWind classes in your components:
   ```jsx
   import { View, Text } from "react-native";

   export default function App() {
     return (
       <View className="flex-1 items-center justify-center bg-white">
         <Text className="text-lg font-bold text-blue-500">Hello, NativeWind!</Text>
       </View>
     );
   }
   ```