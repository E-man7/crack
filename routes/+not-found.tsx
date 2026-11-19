// Any address that is not a page: point back to the app.
// (Reset-password links are handled by routes/reset-password.tsx.)
import { Text, View } from 'react-native';
import { Link } from 'expo-router';
import Screen from '../components/layout/Screen';

export default function NotFound() {
  return (
    <Screen background="#FFFFFF">
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12 }}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: '#1F2937' }}>Page not found</Text>
        <Text style={{ fontSize: 15, color: '#6B7280', textAlign: 'center' }}>
          This address does not exist in L-Track.
        </Text>
        <Link href="/" replace style={{ marginTop: 8, fontSize: 16, fontWeight: '600', color: '#037f8c' }}>
          Go to L-Track
        </Link>
      </View>
    </Screen>
  );
}
