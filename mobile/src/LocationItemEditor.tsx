import { Camera, Map, Marker, type LngLat } from '@maplibre/maplibre-react-native';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { LocationItem, LocationItemDetails } from './locationItems';
import { emptyMapStyle, mapStyleUrl } from './mapStyle';
import { getChoiceOption, parseIntegerCriterion, type LocationList } from './locationLists';

type Props = {
  list: LocationList;
  item?: LocationItem;
  onClose: () => void;
  onMove?: (point: Pick<LocationItem, 'longitude' | 'latitude'>) => Promise<void>;
  onSave: (details: LocationItemDetails, archived?: boolean) => Promise<void>;
};

export function LocationItemEditor({ list, item, onClose, onSave, onMove }: Props) {
  const [name, setName] = useState(item?.name ?? '');
  const [url, setUrl] = useState(item?.listingUrl ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const nameLabel = `${list.itemLabel[0].toUpperCase()}${list.itemLabel.slice(1)} name`;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);
  const [moving, setMoving] = useState(false);
  const [proposed, setProposed] = useState<LngLat>();
  const [mapFailed, setMapFailed] = useState(false);
  const [moveError, setMoveError] = useState('');

  function cancelMove() {
    if (savePending.current) return;
    setMoving(false);
    setProposed(undefined);
    setMoveError('');
  }

  async function confirmMove() {
    if (!proposed || !onMove || savePending.current) return;
    savePending.current = true;
    setSaving(true);
    setMoveError('');
    try {
      await onMove({ longitude: proposed[0], latitude: proposed[1] });
      setMoving(false);
      setProposed(undefined);
    } catch {
      setMoveError('Could not move the pin. Try again.');
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }

  async function submit(archived?: boolean) {
    if (savePending.current) return;
    const trimmedName = name.trim();
    const listingUrl = url.trim();
    if (!trimmedName) {
      setError(`Enter a name for this ${list.itemLabel}.`);
      return;
    }
    if (listingUrl) {
      try {
        const parsed = new URL(listingUrl);
        if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
          throw new Error('Invalid listing URL');
        }
      } catch {
        setError('Enter a full listing URL beginning with https:// or http://.');
        return;
      }
    }
    const criteria = { ...item?.criteria };
    for (const definition of list.criteria) {
      if (item && archived !== undefined && !(definition.key in inputs)) continue;
      switch (definition.type) {
        case 'choice': {
          const value = inputFor(definition.key);
          if (value) criteria[definition.key] = getChoiceOption(definition, value)?.id ?? null;
          else delete criteria[definition.key];
          break;
        }
        case 'bounded-integer': {
          const value = parseIntegerCriterion(definition, inputFor(definition.key));
          if (value === undefined) {
            setError(`${definition.label} must be a whole number from ${definition.min} to ${definition.max}, or blank.`);
            return;
          }
          criteria[definition.key] = value;
          break;
        }
      }
    }

    savePending.current = true;
    setSaving(true);
    setError('');
    try {
      await onSave({
        name: trimmedName,
        listingUrl: listingUrl || null,
        notes,
        criteria,
      }, archived);
    } catch {
      setError(`Could not save this ${list.itemLabel}. Try again.`);
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }

  function close() {
    if (!savePending.current) onClose();
  }

  function inputFor(key: string) {
    return inputs[key] ?? item?.criteria[key]?.toString() ?? '';
  }

  return (
    <Modal animationType="slide" onRequestClose={moving ? cancelMove : close}>
      <SafeAreaView style={styles.screen}>
        {moving && item ? (
          <View style={styles.screen}>
            <View style={styles.header}>
              <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={cancelMove} disabled={saving} style={styles.back}>
                <Text accessible={false} style={styles.arrow}>←</Text>
              </Pressable>
              <Text accessibilityRole="header" style={styles.title}>Move pin</Text>
            </View>
            <Map style={styles.body} mapStyle={mapFailed ? emptyMapStyle : mapStyleUrl} attribution androidView="texture"
              onDidFailLoadingMap={() => setMapFailed(true)}
              onPress={({ nativeEvent }) => { if (!saving) setProposed(nativeEvent.lngLat); }}>
              <Camera initialViewState={{ center: [item.longitude, item.latitude], zoom: 15 }} />
              <Marker lngLat={[item.longitude, item.latitude]}><View style={styles.currentPin} /></Marker>
              {proposed && <Marker lngLat={proposed}><View style={[styles.currentPin, styles.proposedPin]} /></Marker>}
            </Map>
            <View style={styles.moveStatus}>
              <Text accessibilityLiveRegion="polite" style={styles.label}>
                {proposed ? `Proposed position · ${proposed[1].toFixed(5)}, ${proposed[0].toFixed(5)}` : 'Tap the map to choose a new position.'}
              </Text>
              {moveError ? <Text style={styles.error}>{moveError}</Text> : null}
            </View>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" onPress={cancelMove} disabled={saving} style={styles.archive}>
                <Text style={styles.label}>Cancel move</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={confirmMove} disabled={!proposed || saving}
                style={[styles.save, (!proposed || saving) && styles.disabled]}>
                <Text style={styles.saveText}>Confirm move</Text>
              </Pressable>
            </View>
          </View>
        ) : <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.header}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back" disabled={saving} onPress={close} style={styles.back}>
              <Text accessible={false} style={styles.arrow}>←</Text>
            </Pressable>
            <Text accessibilityRole="header" style={styles.title}>{item ? 'Edit' : 'New'} {list.itemLabel}</Text>
          </View>
          <ScrollView style={styles.body} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
            {item && !item.archived && onMove ? (
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => setMoving(true)} style={styles.moveButton}>
                <Text style={styles.label}>Move pin</Text>
              </Pressable>
            ) : null}
            <Text style={styles.label}>{nameLabel}</Text>
            <TextInput accessibilityLabel={nameLabel} style={styles.input} value={name} onChangeText={setName} editable={!saving} />
            <Text style={styles.label}>Listing URL (optional)</Text>
            <TextInput accessibilityLabel="Listing URL" style={styles.input} value={url} onChangeText={setUrl}
              keyboardType="url" autoCapitalize="none" autoCorrect={false} editable={!saving} />
            <Text style={styles.label}>Notes</Text>
            <TextInput accessibilityLabel="Notes" style={[styles.input, styles.notes]} value={notes}
              onChangeText={setNotes} multiline editable={!saving} />
            {list.criteria.map((definition) => {
              switch (definition.type) {
                case 'choice': {
                  const selectedId = getChoiceOption(definition, inputFor(definition.key))?.id ?? '';
                  return (
                    <View key={definition.key} style={styles.criterion}>
                      <Text style={styles.label}>{definition.label}</Text>
                      <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={definition.label}>
                        {[{ id: '', label: 'Unset' }, ...definition.options].map(({ id, label }) => (
                          <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked: selectedId === id }}
                            disabled={saving} style={[styles.choice, selectedId === id && styles.selectedChoice]}
                            onPress={() => setInputs((current) => ({ ...current, [definition.key]: id }))}>
                            <Text style={[styles.label, selectedId === id && styles.selectedText]}>{label}</Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  );
                }
                case 'bounded-integer':
                  return (
                    <View key={definition.key} style={styles.criterion}>
                      <Text style={styles.label}>{definition.label}</Text>
                      <Text style={styles.help}>
                        {definition.help ?? `${definition.min} to ${definition.max}. Leave blank if unknown.`}
                      </Text>
                      <TextInput accessibilityLabel={definition.label} style={styles.input}
                        value={inputFor(definition.key)} editable={!saving}
                        keyboardType={definition.min < 0 ? 'default' : 'number-pad'}
                        onChangeText={(text) => setInputs((current) => ({ ...current, [definition.key]: text }))} />
                    </View>
                  );
              }
            })}
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
          </ScrollView>
          <View style={styles.actions}>
            {item ? (
              <Pressable accessibilityRole="button" disabled={saving}
                onPress={() => submit(!item.archived)} style={styles.archive}>
                <Text style={styles.label}>{item.archived ? 'Restore' : 'Archive'}</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => submit()} style={styles.save}>
              <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save'}</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8f7f2' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  back: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  arrow: { color: '#17392d', fontSize: 28 },
  body: { flex: 1 },
  moveStatus: { paddingHorizontal: 24, paddingVertical: 8 },
  moveButton: { alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center' },
  currentPin: { width: 26, height: 26, borderRadius: 13, borderWidth: 3, borderColor: '#fff', backgroundColor: '#1b543e' },
  proposedPin: { backgroundColor: '#b94a20' },
  disabled: { opacity: 0.5 },
  form: { padding: 24, paddingBottom: 32, gap: 9 },
  title: { color: '#17392d', fontSize: 30, fontWeight: '700', flexShrink: 1 },
  label: { color: '#17392d', fontSize: 15, fontWeight: '600' },
  input: { backgroundColor: '#fff', borderColor: '#c3cec6', borderWidth: 1, borderRadius: 10, padding: 12, color: '#172c24', fontSize: 16, marginBottom: 9 },
  notes: { minHeight: 100, textAlignVertical: 'top' },
  help: { color: '#475951' },
  criterion: { gap: 9 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#e5ede5' },
  selectedChoice: { backgroundColor: '#1b543e' },
  selectedText: { color: '#fff' },
  error: { color: '#a12525' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 14, paddingHorizontal: 24, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#c3cec6' },
  archive: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14 },
  save: { backgroundColor: '#1b543e', borderRadius: 12, minHeight: 48, justifyContent: 'center', padding: 14 },
  saveText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
