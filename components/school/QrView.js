// A QR code drawn with plain views (no native module needed).
import React, { useMemo } from 'react';
import { View } from 'react-native';
import qrcode from 'qrcode-generator';

export function QrView({ value, size = 200 }) {
  const rows = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    // Each row as runs of the same colour, so there are few views.
    return Array.from({ length: n }, (_, r) => {
      const runs = [];
      for (let x = 0; x < n; x += 1) {
        const dark = qr.isDark(r, x);
        const last = runs[runs.length - 1];
        if (last && last.dark === dark) last.n += 1; else runs.push({ dark, n: 1 });
      }
      return runs;
    });
  }, [value]);
  const cell = Math.max(Math.floor(size / rows.length), 2); // whole pixels: no gaps between squares
  return (
    <View accessibilityLabel="QR code" accessible style={{ backgroundColor: '#fff' }}>
      {rows.map((runs, r) => (
        <View key={r} style={{ flexDirection: 'row' }}>
          {runs.map((run, i) => <View key={i} style={{ width: run.n * cell, height: cell, backgroundColor: run.dark ? '#000' : '#fff' }} />)}
        </View>
      ))}
    </View>
  );
}
