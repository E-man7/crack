// TEMPORARY visual check – removed after the screenshot.
import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import LiveBusMap from '../../components/transport/LiveBusMap';
import GeofenceMap from '../../components/transport/GeofenceMap';
export default function MapPreview() {
  const [sel, setSel] = useState<string | null>('t2');
  const stops = [
    { id: 's0', order_number: 0, latitude: -1.2864, longitude: 36.8172, radius: 150, is_school: true },
    { id: 's1', order_number: 1, latitude: -1.2950, longitude: 36.8100, radius: 120, is_school: false },
    { id: 's2', order_number: 2, latitude: -1.2990, longitude: 36.8250, radius: 120, is_school: false },
  ];
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Text style={{ fontWeight: '700' }}>Dashboard live map</Text>
      <View style={{ height: 360, borderRadius: 16, overflow: 'hidden' }}>
        <LiveBusMap
          buses={[
            { id: 't1', lat: -1.2921, lng: 36.8219, title: 'Westlands AM', subtitle: 'KDA 123A' },
            { id: 't2', lat: -1.3000, lng: 36.8000, title: 'Kilimani AM', subtitle: 'KCB 456B' },
          ]}
          selectedId={sel} onSelect={setSel}
        />
      </View>
      <Text style={{ fontWeight: '700' }}>Trip monitor</Text>
      <View style={{ height: 320, borderRadius: 12, overflow: 'hidden' }}>
        <LiveBusMap
          buses={[{ id: 'b', lat: -1.2950, lng: 36.8150, title: 'Kilimani AM', subtitle: 'KCB 456B', stale: false }]}
          points={[{ id: 'p', lat: -1.3010, lng: 36.8080, icon: 'home', color: '#059669', label: 'Your pickup' }]}
          busColor="#2563eb"
        />
      </View>
      <Text style={{ fontWeight: '700' }}>Geofence</Text>
      <GeofenceMap stops={stops} selectedId="s1" conflictIds={new Set()} height={320}
        bounds={[[36.805, -1.305], [36.83, -1.282]]} onSelectStop={() => {}} />
    </ScrollView>
  );
}
