import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { LocationItem, LocationItemDetails } from './locationItems';
import { getChoiceOption, parseIntegerCriterion, type LocationList } from './locationLists';

type Props = {
  list: LocationList;
  item?: LocationItem;
  onClose: () => void;
  onSave: (details: LocationItemDetails, archived?: boolean) => Promise<void>;
};

export function LocationItemEditor({ list, item, onClose, onSave }: Props) {
  const [name, setName] = useState(item?.name ?? '');
  const [url, setUrl] = useState(item?.listingUrl ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const nameLabel = `${list.itemLabel[0].toUpperCase()}${list.itemLabel.slice(1)} name`;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);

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
    <Modal animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.screen}>
        <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.header}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back" disabled={saving} onPress={close} style={styles.back}>
              <Text accessible={false} style={styles.arrow}>←</Text>
            </Pressable>
            <Text accessibilityRole="header" style={styles.title}>{item ? 'Edit' : 'New'} {list.itemLabel}</Text>
          </View>
          <ScrollView style={styles.body} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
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
        </KeyboardAvoidingView>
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
