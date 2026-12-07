import { StyleSheet, Text, View } from 'react-native';

export function HeaderIcon({ name }: { name: 'settings' | 'sync' }) {
  if (name === 'settings') {
    return <Text accessible={false} allowFontScaling={false} style={styles.gear}>⚙︎</Text>;
  }
  return (
    <View accessible={false} style={styles.sync}>
      <View style={styles.half}>
        <View style={styles.arc} /><View style={styles.arrow} />
      </View>
      <View style={[styles.half, styles.lower]}>
        <View style={styles.arc} /><View style={styles.arrow} />
      </View>
    </View>
  );
}

const ink = '#23493b';
const styles = StyleSheet.create({
  gear: { color: ink, fontSize: 26, lineHeight: 28, includeFontPadding: false },
  sync: { width: 24, height: 24, justifyContent: 'center' },
  half: { width: 24, height: 12, overflow: 'hidden' },
  lower: { transform: [{ rotate: '180deg' }] },
  arc: { position: 'absolute', top: 3, left: 3, width: 18, height: 18, borderWidth: 2, borderRadius: 9, borderColor: ink },
  arrow: { position: 'absolute', top: 4, right: 3, width: 7, height: 7, borderRightWidth: 2, borderBottomWidth: 2, borderColor: ink },
});
