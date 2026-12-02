import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function SettingsScreen() {
  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.heading}>Offline maps</Text>
        <Text style={styles.body}>Offline basemap downloads are currently unavailable.</Text>
        <Text style={styles.body}>Saved house records stay on this device and can still be opened and edited offline.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 24, gap: 12 },
  heading: { color: '#17392d', fontSize: 24, fontWeight: '800' },
  body: { color: '#475951', fontSize: 16, lineHeight: 24 },
});
