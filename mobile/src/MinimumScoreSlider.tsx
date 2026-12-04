import { useState } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import type { IntegerCriterion } from './locationLists';

type Props = {
  criterion: IntegerCriterion;
  value: number;
  onChange: (value: number) => void;
};

const thumbRadius = 10;

export function MinimumScoreSlider({ criterion: { min, max }, value, onChange }: Props) {
  const [width, setWidth] = useState(0);
  const trackWidth = Math.max(0, width - thumbRadius * 2);
  const progress = (value - min) / (max - min);
  const clamp = (score: number) => Math.min(max, Math.max(min, score));

  function updateFromTouch({ nativeEvent }: GestureResponderEvent) {
    if (!trackWidth) return;
    const fraction = (nativeEvent.locationX - thumbRadius) / trackWidth;
    const next = clamp(min + Math.round(fraction * (max - min)));
    if (next !== value) onChange(next);
  }

  return (
    <View>
      <Text accessible={false} style={styles.label}>Minimum score · {value}</Text>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Minimum score"
        accessibilityValue={{ min, max, now: value }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          const next = clamp(value + (actionName === 'increment' ? 1 : -1));
          if (next !== value) onChange(next);
        }}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={updateFromTouch}
        onResponderMove={updateFromTouch}
        style={styles.slider}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <View style={styles.track}>
            <View style={[styles.fill, { width: trackWidth * progress }]} />
          </View>
          <View style={[styles.thumb, { left: trackWidth * progress }]} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { color: '#475951', fontSize: 14 },
  slider: { height: 48 },
  track: { position: 'absolute', top: 22, left: thumbRadius, right: thumbRadius, height: 4, borderRadius: 2, backgroundColor: '#bbcbbf' },
  fill: { height: 4, borderRadius: 2, backgroundColor: '#1b543e' },
  thumb: { position: 'absolute', top: 14, width: thumbRadius * 2, height: thumbRadius * 2, borderRadius: thumbRadius, backgroundColor: '#1b543e' },
});
