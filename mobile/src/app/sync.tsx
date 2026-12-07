import { Redirect } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHouseWorkspace } from '../HouseWorkspace';
import { syncUrl } from '../houseSync';

export default function SyncScreen() {
  const { project, loadFailed, retry, syncing, syncMessage, conflicts, sync } = useHouseWorkspace();
  if (!syncUrl) return <Redirect href="/" />;

  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        {loadFailed ? (
          <>
            <Text style={styles.message}>Could not open saved locations.</Text>
            <Pressable accessibilityRole="button" onPress={retry} style={styles.button}>
              <Text style={styles.buttonText}>Retry</Text>
            </Pressable>
          </>
        ) : project ? (
          <Pressable accessibilityRole="button" accessibilityState={{ busy: syncing, disabled: syncing }}
            disabled={syncing} onPress={sync} style={[styles.button, syncing && styles.disabled]}>
            <Text style={styles.buttonText}>Sync now</Text>
          </Pressable>
        ) : <ActivityIndicator accessibilityLabel="Loading saved locations" color="#1b543e" />}
        <View>
          {syncing ? <Text style={styles.message} accessibilityLiveRegion="polite">Syncing…</Text> : null}
          {syncMessage ? <Text style={styles.message} accessibilityLiveRegion="polite">{syncMessage}</Text> : null}
          {conflicts > 0 ? (
            <Text style={styles.message} accessibilityLiveRegion="polite">
              { `Sync conflicts: ${conflicts}. Local edits are kept. See the server version in the browser.` }
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 24, gap: 16 },
  button: { minHeight: 48, alignSelf: 'flex-start', justifyContent: 'center', backgroundColor: '#1b543e', borderRadius: 12, padding: 14 },
  disabled: { backgroundColor: '#52665c' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  message: { color: '#475951', fontSize: 16, lineHeight: 24 },
});
