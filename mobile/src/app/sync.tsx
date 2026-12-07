import { Redirect } from 'expo-router';
import { AuthRequest, exchangeCodeAsync, fetchDiscoveryAsync } from 'expo-auth-session';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHouseWorkspace } from '../HouseWorkspace';
import { syncUrl } from '../houseSync';
import { oidcIssuer, oidcRedirect, useLocalSession } from '../LocalSession';

function AccountControls() {
  const { accept, session, signOut, token } = useLocalSession();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function signIn() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const discovery = await fetchDiscoveryAsync(oidcIssuer);
      const request = new AuthRequest({
        clientId: 'reflo-android', redirectUri: oidcRedirect, scopes: ['openid'], usePKCE: true,
        extraParams: { prompt: 'login' },
      });
      const result = await request.promptAsync(discovery);
      if (result.type !== 'success') {
        if (result.type === 'error') setMessage('Could not sign in. Try again.');
        return;
      }
      if (!request.codeVerifier) throw new Error('Missing PKCE verifier');
      const response = await exchangeCodeAsync({
        clientId: 'reflo-android', code: result.params.code, redirectUri: oidcRedirect,
        extraParams: { code_verifier: request.codeVerifier },
      }, discovery);
      await accept(response.accessToken, Date.now() + (response.expiresIn ?? 0) * 1000);
    } catch {
      setMessage('Could not sign in to a local workspace. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.account}>
      <Text style={styles.message}>{token ? 'Signed in to your local workspace.'
        : session ? 'Session expired. Your edits are saved here. Sign in to resume sync.'
          : 'Sign in to sync houses in your private workspace. Device houses stay local.'}</Text>
      {token ? (
        <Pressable accessibilityRole="button" onPress={() => void signOut().catch(() => setMessage('Could not sign out.'))}
          style={styles.button}>
          <Text style={styles.buttonText}>Sign out</Text>
        </Pressable>
      ) : (
        <Pressable accessibilityRole="button" disabled={busy} onPress={signIn} style={styles.button}>
          <Text style={styles.buttonText}>{busy ? 'Signing in…' : 'Sign in'}</Text>
        </Pressable>
      )}
      {message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null}
    </View>
  );
}

export default function SyncScreen() {
  const { project, loadFailed, retry, syncing, syncMessage, conflicts, sync } = useHouseWorkspace();
  const { token } = useLocalSession();
  if (!syncUrl) return <Redirect href="/" />;

  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <AccountControls />
        {loadFailed ? (
          <>
            <Text style={styles.message}>Could not open saved locations.</Text>
            <Pressable accessibilityRole="button" onPress={retry} style={styles.button}>
              <Text style={styles.buttonText}>Retry</Text>
            </Pressable>
          </>
        ) : project && token ? (
          <Pressable accessibilityRole="button" accessibilityState={{ busy: syncing, disabled: syncing }}
            disabled={syncing} onPress={sync} style={[styles.button, syncing && styles.disabled]}>
            <Text style={styles.buttonText}>Sync now</Text>
          </Pressable>
        ) : !project ? <ActivityIndicator accessibilityLabel="Loading saved locations" color="#1b543e" /> : null}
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
  account: { gap: 12 },
  button: { minHeight: 48, alignSelf: 'flex-start', justifyContent: 'center', backgroundColor: '#1b543e', borderRadius: 12, padding: 14 },
  disabled: { backgroundColor: '#52665c' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  message: { color: '#475951', fontSize: 16, lineHeight: 24 },
});
