import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { HouseWorkspaceProvider } from '../HouseWorkspace';
import { LocalSessionProvider } from '../LocalSession';

export default function RootLayout() {
  return (
    <LocalSessionProvider>
      <HouseWorkspaceProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{
          contentStyle: { backgroundColor: '#f8f7f2' },
          headerStyle: { backgroundColor: '#f8f7f2' },
          headerTintColor: '#17392d',
        }}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          <Stack.Screen name="archived" options={{ title: 'Archived houses' }} />
          <Stack.Screen name="sync" options={{ title: 'Sync' }} />
        </Stack>
      </HouseWorkspaceProvider>
    </LocalSessionProvider>
  );
}
