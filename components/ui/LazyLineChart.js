// react-native-chart-kit's LineChart, loaded on first use.
// chart-kit pulls in all of lodash (~0.8 MB of source together), so on the web
// it is split into its own file and only downloaded when a chart is shown
// (teacher Dashboard, student Progress). Same props as LineChart.
import React, { Suspense, lazy } from 'react';
import { ActivityIndicator, View } from 'react-native';

const LineChartImpl = lazy(() =>
  import('react-native-chart-kit').then((m) => ({ default: m.LineChart }))
);

export default function LineChart(props) {
  const placeholder = (
    <View style={{ width: props.width, height: props.height || 220, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator />
    </View>
  );
  return (
    <Suspense fallback={placeholder}>
      <LineChartImpl {...props} />
    </Suspense>
  );
}
