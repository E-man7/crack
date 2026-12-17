// Finger / mouse signature pad (react-native-svg). The value is SVG path data ("M10 20 L12 22 …")
// in a 300×120 box, small enough to store as text and redraw anywhere.
import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useColors, radius } from '../../constants/theme';
import { type } from '../../constants/typography';

const W = 300;
const H = 120;

export function SignaturePad({ value, onChange, disabled }) {
  const c = useColors();
  const [size, setSize] = useState({ w: W, h: H });
  const [live, setLive] = useState('');
  const cur = useRef('');
  const scale = (x, y) => `${Math.round((x / size.w) * W)} ${Math.round((y / size.h) * H)}`;
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !disabled,
    onMoveShouldSetPanResponder: () => !disabled,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      const { locationX, locationY } = e.nativeEvent;
      cur.current = `M${scale(locationX, locationY)}`;
      setLive(cur.current);
    },
    onPanResponderMove: (e) => {
      const { locationX, locationY } = e.nativeEvent;
      cur.current += ` L${scale(locationX, locationY)}`;
      setLive(cur.current);
    },
    onPanResponderRelease: () => {
      if (cur.current.includes('L')) onChange(`${value ? `${value} ` : ''}${cur.current}`.slice(0, 19000));
      cur.current = '';
      setLive('');
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [disabled, value, size.w, size.h]);
  return (
    <View>
      <View onLayout={(e) => setSize({ w: e.nativeEvent.layout.width || W, h: e.nativeEvent.layout.height || H })}
        style={{ height: 140, borderWidth: 1, borderStyle: 'dashed', borderColor: c.border, borderRadius: radius.md, backgroundColor: '#fff' }}
        {...pan.panHandlers}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" pointerEvents="none">
          {!!value && <Path d={value} stroke="#0f172a" strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
          {!!live && <Path d={live} stroke="#0f172a" strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        </Svg>
        {!value && !live && (
          <Text pointerEvents="none" style={[type.caption, { position: 'absolute', bottom: 8, left: 10, color: '#94a3b8' }]}>Sign here with your finger</Text>
        )}
      </View>
      {!!value && !disabled && (
        <Pressable onPress={() => onChange('')} accessibilityRole="button" style={{ alignSelf: 'flex-end', padding: 6 }}>
          <Text style={[type.label, { color: c.primary }]}>Clear signature</Text>
        </Pressable>
      )}
    </View>
  );
}

export function SignatureView({ value, height = 80 }) {
  if (!value) return null;
  return (
    <View style={{ height, backgroundColor: '#fff', borderRadius: 8 }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
        <Path d={value} stroke="#0f172a" strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
