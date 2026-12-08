import { Link } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { syncUrl } from '../houseSync';

function showOfflineMapStatus() {
  Alert.alert('Download offline map',
    'Offline basemap downloads are currently unavailable. Saved houses can still be opened and edited offline.',
    [{ text: 'OK' }], { cancelable: true });
}

export default function SettingsScreen() {
  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Link href="/archived" asChild>
          <Pressable accessibilityRole="button" style={styles.row}>
            <Text style={styles.label}>Archived houses</Text>
          </Pressable>
        </Link>
        <Pressable accessibilityRole="button" onPress={showOfflineMapStatus} style={styles.row}>
          <Text style={styles.label}>Download offline map</Text>
        </Pressable>
        {syncUrl ? (
          <Link href="/sync" asChild>
            <Pressable accessibilityRole="button" style={styles.row}>
              <Text style={styles.label}>Sync to cloud</Text>
            </Pressable>
          </Link>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: 24, paddingVertical: 12 },
  row: { minHeight: 48, justifyContent: 'center', paddingVertical: 12, borderBottomColor: '#c3cec6', borderBottomWidth: StyleSheet.hairlineWidth },
  label: { color: '#17392d', fontSize: 16, fontWeight: '600' },
});
