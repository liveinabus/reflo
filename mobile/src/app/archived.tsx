import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHouseWorkspace } from '../HouseWorkspace';
import { LocationItemEditor } from '../LocationItemEditor';
import type { LocationItem, LocationItemDetails } from '../locationItems';
import { formatCriterion, housesList } from '../locationLists';

export default function ArchivedHousesScreen() {
  const { project, loadFailed, retry, save } = useHouseWorkspace();
  const [editor, setEditor] = useState<LocationItem>();
  const archived = project?.items.filter((item) => item.archived);

  async function saveArchivedHouse(details: LocationItemDetails, archiveState?: boolean) {
    if (!editor) return;
    await save({ longitude: editor.longitude, latitude: editor.latitude }, details, editor, archiveState);
    setEditor(undefined);
  }

  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      {project ? (
        <FlatList
          data={archived}
          keyExtractor={({ id }) => String(id)}
          contentContainerStyle={styles.content}
          ListEmptyComponent={<Text style={styles.details}>No archived houses.</Text>}
          renderItem={({ item }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${item.name}`} style={styles.row} onPress={() => setEditor(item)}>
              <Text style={styles.name}>{item.name} <Text accessible={false}>✎</Text></Text>
              {housesList.criteria.map((criterion) => (
                <Text key={criterion.key} style={styles.details}>
                  {formatCriterion(criterion, item.criteria[criterion.key])}
                </Text>
              ))}
            </Pressable>
          )}
        />
      ) : loadFailed ? (
        <Pressable accessibilityRole="button" onPress={retry} style={styles.content}>
          <Text style={styles.details}>Could not open saved locations. Tap to retry.</Text>
        </Pressable>
      ) : <ActivityIndicator accessibilityLabel="Loading saved locations" color="#1b543e" />}
      {editor ? (
        <LocationItemEditor list={housesList} item={editor} onClose={() => setEditor(undefined)} onSave={saveArchivedHouse} />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 24 },
  row: { minHeight: 48, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#c3cec6' },
  name: { color: '#17392d', fontSize: 17, fontWeight: '700' },
  details: { color: '#475951', fontSize: 15 },
});
