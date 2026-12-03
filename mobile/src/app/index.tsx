import { Camera, Layer, LayerAnnotation, Map, Marker, type CameraRef, type LngLat } from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import { Link } from 'expo-router';
import { type SQLiteDatabase } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LocationItemEditor } from '../LocationItemEditor';
import { listLocationItems, openLocationDatabase, saveLocationItem, type LocationItem, type LocationItemDetails } from '../locationItems';
import { formatCriterion, getChoiceOption, housesList, visitStatusCriterion, type LocationList } from '../locationLists';
import { acquireLocationFix, isLowConfidence } from '../locationFix';

const mapStyleUrl = process.env.EXPO_PUBLIC_MAP_STYLE_URL?.trim()
  || 'https://tiles.openfreemap.org/styles/liberty';
const emptyMapStyle = {
  version: 8 as const,
  sources: {},
  layers: [{ id: 'background', type: 'background' as const, paint: { 'background-color': '#dce5dc' } }],
};
const defaultCenter: LngLat = [5.1214, 52.0907];

type Editor = { coordinate: LngLat; item?: LocationItem };
type Project = { db: SQLiteDatabase; items: LocationItem[]; list: LocationList };
const visitStatusFilters = [{ id: 'all', label: 'All' }, { id: 'unset', label: 'Unset' }, ...visitStatusCriterion.options];

function Reflo({ db, list, items: savedItems }: Project) {
  const [items, setItems] = useState(savedItems);
  const [visitStatusFilter, setVisitStatusFilter] = useState('all');
  const visibleItems = visitStatusFilter === 'all' ? items : items.filter((item) => {
    const option = getChoiceOption(visitStatusCriterion, item.criteria[visitStatusCriterion.key]);
    return (option?.id ?? 'unset') === visitStatusFilter;
  });
  const [editor, setEditor] = useState<Editor | null>(null);
  const [adding, setAdding] = useState(false);
  const [basemapUnavailable, setBasemapUnavailable] = useState(false);
  const [position, setPosition] = useState<LngLat | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [offerSettings, setOfferSettings] = useState(false);
  const locationPending = useRef(false);
  const camera = useRef<CameraRef>(null);
  const [initialView] = useState(() => {
    const item = savedItems[0];
    return item
      ? { center: [item.longitude, item.latitude] as LngLat, zoom: 15 }
      : { center: defaultCenter, zoom: 12 };
  });

  function addItem(coordinate: LngLat) {
    setAdding(false);
    setEditor({ coordinate });
  }

  function editItem(item: LocationItem) {
    const coordinate: LngLat = [item.longitude, item.latitude];
    setAdding(false);
    camera.current?.easeTo({ center: coordinate, zoom: 15, duration: 250 });
    setEditor({ coordinate, item });
  }

  async function save(details: LocationItemDetails) {
    if (!editor) return;
    const [longitude, latitude] = editor.coordinate;
    const item = await saveLocationItem(db, list, { longitude, latitude }, details, editor.item?.id);
    setItems((current) => editor.item
      ? current.map((existing) => existing.id === item.id ? item : existing)
      : [item, ...current]);
    setEditor(null);
  }

  async function findMyLocation() {
    if (locationPending.current) return;
    locationPending.current = true;
    setLocating(true);
    setPosition(null);
    setLocationMessage('');
    setOfferSettings(false);

    try {
      let permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await Location.requestForegroundPermissionsAsync();
      }
      if (!permission.granted) {
        setOfferSettings(!permission.canAskAgain);
        setLocationMessage(permission.canAskAgain
          ? 'Location permission denied. Tap My location to try again.'
          : 'Allow location access in app settings, then try again.');
        return;
      }
      if (!await Location.hasServicesEnabledAsync()) {
        setLocationMessage('Location services are off. Turn on Location in Android settings, then try again.');
        return;
      }

      const approximate = permission.android?.accuracy === 'coarse';
      const fix = await acquireLocationFix(approximate);
      if (!fix) {
        setLocationMessage('No fresh location found. Move to a clearer spot and tap My location to retry.');
        return;
      }

      const { coords } = fix;
      const lowConfidence = isLowConfidence(fix);
      const coordinate: LngLat = [coords.longitude, coords.latitude];
      setPosition(coordinate);
      setLocationMessage(approximate ? 'Approximate location' : lowConfidence ? 'Low-confidence location' : '');
      camera.current?.easeTo({ center: coordinate, zoom: approximate || lowConfidence ? 12 : 15, duration: 400 });
    } catch {
      setLocationMessage('Could not get a location. Try again when you have a clearer view of the sky.');
    } finally {
      locationPending.current = false;
      setLocating(false);
    }
  }

  return (
    <>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.brand}>Reflo</Text>
        <View style={styles.headerActions}>
          <Text accessibilityRole="header" style={styles.housesLabel}>{list.label}</Text>
          <Link href="/settings" asChild>
            <Pressable accessibilityRole="button" style={styles.settingsButton}>
              <Text style={styles.actionText}>Settings</Text>
            </Pressable>
          </Link>
        </View>
      </View>
      <View style={styles.mapPanel}>
        <Map
          style={[StyleSheet.absoluteFill, styles.mapViewport]}
          mapStyle={basemapUnavailable ? emptyMapStyle : mapStyleUrl}
          attribution
          androidView="texture"
          onDidFailLoadingMap={() => setBasemapUnavailable(true)}
          onLongPress={({ nativeEvent }) => addItem(nativeEvent.lngLat)}
          onPress={({ nativeEvent }) => {
            if (adding) addItem(nativeEvent.lngLat);
          }}
        >
          <Camera ref={camera} initialViewState={initialView} />
          {position ? (
            <LayerAnnotation id="current-location" lngLat={position}>
              <Layer id="current-location-halo" type="circle" paint={{
                'circle-radius': 16,
                'circle-color': '#255fc6',
                'circle-opacity': 1 / 3,
              }} />
              <Layer id="current-location-dot" type="circle" paint={{
                'circle-radius': 6,
                'circle-stroke-width': 2,
                'circle-stroke-color': '#fff',
                'circle-color': '#164c8d',
              }} />
            </LayerAnnotation>
          ) : null}
          {visibleItems.map((item) => (
            <Marker
              key={item.id}
              lngLat={[item.longitude, item.latitude]}
              accessibilityLabel={item.name}
              accessibilityRole="button"
              onPress={() => editItem(item)}
            >
              <View style={styles.marker}><View style={styles.markerDot} /></View>
            </Marker>
          ))}
        </Map>
        {basemapUnavailable ? (
          <Pressable accessibilityRole="button" style={styles.notice} onPress={() => setBasemapUnavailable(false)}>
            <Text style={styles.actionText}>Basemap unavailable · Retry</Text>
          </Pressable>
        ) : null}
        <View pointerEvents="box-none" style={styles.mapActions}>
          {locating || locationMessage ? (
            <View style={styles.locationNotice}>
              <Text accessibilityLiveRegion="polite" style={styles.actionText}>
                {locating ? 'Finding location…' : locationMessage}
              </Text>
              {offerSettings ? (
                <Pressable accessibilityRole="button" style={styles.settings} onPress={() => {
                  void Linking.openSettings().catch(() => {
                    setLocationMessage('Open Reflo’s app settings manually to allow location access.');
                  });
                }}>
                  <Text style={styles.actionText}>Open app settings</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {adding ? <Text style={styles.hint}>Tap the map to place a {list.itemLabel}.</Text> : null}
          <Pressable accessibilityRole="button" style={styles.primary} onPress={() => setAdding(!adding)}>
            <Text style={styles.primaryText}>{adding ? 'Cancel' : '+ Drop a pin'}</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="My location"
          accessibilityState={{ disabled: locating, busy: locating }} disabled={locating}
          style={styles.locationButton} onPress={findMyLocation}>
          {locating ? <ActivityIndicator size="small" color="#164c8d" /> : (
            <Image accessible={false} source={require('../../assets/my-location.png')} style={styles.locationIcon} />
          )}
        </Pressable>
      </View>
      <View style={styles.filters}>
        <Text style={styles.actionText}>{visitStatusCriterion.label}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterOptions}>
          {visitStatusFilters.map(({ id, label }) => (
            <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: visitStatusFilter === id }}
              style={[styles.filterButton, visitStatusFilter === id && styles.selectedFilter]}
              onPress={() => setVisitStatusFilter(id)}>
              <Text style={[styles.actionText, visitStatusFilter === id && styles.selectedFilterText]}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <View style={styles.listPanel}>
        <FlatList
          style={styles.itemList}
          data={visibleItems}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={<Text style={styles.secondary}>{visitStatusFilter === 'all'
            ? `Drop a pin or press and hold on the map to save a ${list.itemLabel}.`
            : 'No houses match this status. Choose All to see every saved house.'}</Text>}
          renderItem={({ item }) => (
            <Pressable accessibilityRole="button" style={styles.row} onPress={() => editItem(item)}>
              <View style={styles.rowText}>
                <Text style={styles.itemName}>{item.name}</Text>
                {list.criteria.map((definition) => (
                  <Text key={definition.key} style={styles.secondary}>
                    {formatCriterion(definition, item.criteria[definition.key])}
                  </Text>
                ))}
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          )}
        />
      </View>
      {editor ? <LocationItemEditor list={list} item={editor.item} onClose={() => setEditor(null)} onSave={save} /> : null}
    </>
  );
}

let projectPromise: Promise<Project> | undefined;
function loadProject() {
  projectPromise ??= (async () => {
    const db = await openLocationDatabase();
    try {
      return { db, list: housesList, items: await listLocationItems(db, housesList.id) };
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  })();
  return projectPromise;
}

export default function MapScreen() {
  const [project, setProject] = useState<Project>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    loadProject().then(
      (result) => { if (active) setProject(result); },
      () => {
        projectPromise = undefined;
        if (active) setLoadFailed(true);
      },
    );
    return () => { active = false; };
  }, [attempt]);

  return (
    <SafeAreaView style={styles.screen}>
      {project ? <Reflo {...project} /> : (
        <View style={styles.center}>
          {loadFailed ? (
            <>
              <Text style={styles.secondary}>Could not open saved locations.</Text>
              <Pressable accessibilityRole="button" style={styles.primary} onPress={() => {
                setLoadFailed(false);
                setAttempt(attempt + 1);
              }}>
                <Text style={styles.primaryText}>Retry</Text>
              </Pressable>
            </>
          ) : <ActivityIndicator accessibilityLabel="Loading saved locations" color="#1b543e" />}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8f7f2' },
  header: { paddingHorizontal: 20, paddingVertical: 8, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  headerActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14 },
  brand: { color: '#17392d', fontSize: 32, fontWeight: '800' },
  housesLabel: { color: '#17392d', fontSize: 18, fontWeight: '800' },
  settingsButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#e5ede5' },
  actionText: { color: '#23493b', fontWeight: '700' },
  mapPanel: { flex: 3, backgroundColor: '#dce5dc' },
  // Clip Android's native marker views before they can draw over adjacent panels.
  mapViewport: { overflow: 'hidden' },
  notice: { position: 'absolute', top: 44, alignSelf: 'center', padding: 10, backgroundColor: '#fff', borderRadius: 8 },
  mapActions: { position: 'absolute', left: 14, right: 76, bottom: 36, alignItems: 'flex-start', gap: 6 },
  locationButton: {
    position: 'absolute', right: 14, bottom: 36, width: 48, height: 48, borderRadius: 24,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', elevation: 2,
  },
  locationIcon: { width: 24, height: 24, tintColor: '#23493b' },
  locationNotice: { maxWidth: 260, padding: 10, borderRadius: 8, backgroundColor: '#fff' },
  settings: { alignSelf: 'flex-start', paddingVertical: 10 },
  hint: { padding: 9, borderRadius: 8, color: '#17392d', backgroundColor: '#fff' },
  primary: { backgroundColor: '#1b543e', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16 },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  marker: { width: 27, height: 27, borderRadius: 14, borderWidth: 3, borderColor: '#fff', backgroundColor: '#1b543e', alignItems: 'center', justifyContent: 'center' },
  markerDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#fff' },
  filters: { paddingHorizontal: 20, paddingTop: 8, gap: 4 },
  filterOptions: { gap: 8 },
  filterButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#e5ede5' },
  selectedFilter: { backgroundColor: '#1b543e' },
  selectedFilterText: { color: '#fff' },
  listPanel: { flex: 1, minHeight: 0, paddingHorizontal: 20, paddingTop: 8 },
  itemList: { flex: 1 },
  secondary: { color: '#475951', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderBottomColor: '#d8e0d8', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 6 },
  rowText: { flex: 1, gap: 2 },
  itemName: { color: '#17392d', fontSize: 17, fontWeight: '700' },
  chevron: { color: '#1b543e', fontSize: 26 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
});
