import { Camera, Layer, LayerAnnotation, Map, Marker, type CameraRef, type LngLat } from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import { Link } from 'expo-router';
import { type SQLiteDatabase } from 'expo-sqlite';
import { Fragment, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LocationItemEditor } from '../LocationItemEditor';
import { MinimumScoreSlider } from '../MinimumScoreSlider';
import { listLocationItems, openLocationDatabase, saveLocationItem, type LocationItem, type LocationItemDetails } from '../locationItems';
import { accessRoadCriterion, formatCriterion, getChoiceOption, housesList, visitStatusCriterion, type LocationList } from '../locationLists';
import { acquireLocationFix, isLowConfidence } from '../locationFix';
import { countHouseConflicts, syncHouses, syncUrl } from '../houseSync';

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
type HouseFilters = { visitStatus: string; minimumAccessScore: number | null; includeUnknownAccess: boolean };
type FilterDraft = Omit<HouseFilters, 'minimumAccessScore'> & { roadEnabled: boolean; minimumAccessScore: number };
const initialFilters: HouseFilters = { visitStatus: 'all', minimumAccessScore: null, includeUnknownAccess: true };

function Reflo({ db, list, items: savedItems }: Project) {
  const [items, setItems] = useState(savedItems);
  const [filters, setFilters] = useState(initialFilters);
  const [draftFilter, setDraftFilter] = useState<FilterDraft | null>(null);
  const draftMinimum = draftFilter?.roadEnabled ? draftFilter.minimumAccessScore : null;
  const draftIncludesUnknown = !draftFilter?.roadEnabled || draftFilter.includeUnknownAccess;
  const filterActive = filters.visitStatus !== 'all' || filters.minimumAccessScore !== null;
  const filterChanged = draftFilter !== null && (
    draftFilter.visitStatus !== filters.visitStatus ||
    draftMinimum !== filters.minimumAccessScore ||
    draftIncludesUnknown !== filters.includeUnknownAccess
  );
  const dismissFilter = () => setDraftFilter(null);
  const visibleItems = !filterActive ? items : items.filter((item) => {
    const option = getChoiceOption(visitStatusCriterion, item.criteria[visitStatusCriterion.key]);
    if (filters.visitStatus !== 'all' && (option?.id ?? 'unset') !== filters.visitStatus) return false;
    if (filters.minimumAccessScore === null) return true;
    const score = item.criteria[accessRoadCriterion.key];
    return typeof score === 'number' ? score >= filters.minimumAccessScore : filters.includeUnknownAccess;
  });
  const [editor, setEditor] = useState<Editor | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [conflicts, setConflicts] = useState(0);
  const syncPending = useRef(false);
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
    if (syncPending.current) return;
    setAdding(false);
    setEditor({ coordinate });
  }

  function editItem(item: LocationItem) {
    if (syncPending.current) return;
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

  useEffect(() => {
    if (!syncUrl) return;
    let active = true;
    void countHouseConflicts(db).then((count) => {
      if (active) setConflicts(count);
    }).catch(() => {
      if (active) setSyncMessage('Could not read sync status.');
    });
    return () => { active = false; };
  }, [db]);

  async function sync() {
    if (!syncUrl || editor || syncPending.current) return;
    syncPending.current = true;
    setSyncing(true);
    setSyncMessage('');
    try {
      await syncHouses(db, syncUrl);
      setItems(await listLocationItems(db, list.id));
      const count = await countHouseConflicts(db);
      setConflicts(count);
      setSyncMessage(count ? '' : 'Sync complete.');
    } catch {
      const count = await countHouseConflicts(db).catch(() => undefined);
      if (count !== undefined) setConflicts(count);
      setSyncMessage('Sync failed. Saved edits are still on this device. Try Sync again.');
    } finally {
      syncPending.current = false;
      setSyncing(false);
    }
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
          {syncUrl ? (
            <Pressable accessibilityRole="button" disabled={syncing} style={styles.settingsButton} onPress={sync}>
              <Text style={styles.actionText}>{syncing ? 'Syncing…' : 'Sync'}</Text>
            </Pressable>
          ) : null}
          <Link href="/settings" asChild>
            <Pressable accessibilityRole="button" style={styles.settingsButton}>
              <Text style={styles.actionText}>Settings</Text>
            </Pressable>
          </Link>
        </View>
      </View>
      {syncUrl && (syncMessage || conflicts > 0) ? (
        <Text accessibilityLiveRegion="polite" style={styles.syncMessage}>
          {conflicts > 0 ? `Sync conflicts: ${conflicts}. Local edits are kept. See the server version in the browser. ` : ''}
          {syncMessage}
        </Text>
      ) : null}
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
          {/* Rebuild the saved markers together when an applied filter changes. */}
          <Fragment key={`${filters.visitStatus}:${filters.minimumAccessScore}:${filters.includeUnknownAccess}`}>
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
          </Fragment>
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
          <Pressable accessibilityRole="button" accessibilityLabel={adding ? 'Cancel pin placement' : 'Drop a pin'}
            style={[styles.roundButton, styles.addButton]} onPress={() => setAdding(!adding)}>
            <Text accessible={false} style={styles.addIcon}>{adding ? '×' : '+'}</Text>
          </Pressable>
        </View>
        <View pointerEvents="box-none" style={styles.mapTools}>
          <Pressable accessibilityRole="button" accessibilityLabel="Filter"
            accessibilityState={{ selected: filterActive }}
            style={[styles.roundButton, filterActive && styles.selectedFilter]}
            onPress={() => setDraftFilter({
              ...filters,
              roadEnabled: filters.minimumAccessScore !== null,
              minimumAccessScore: filters.minimumAccessScore ?? accessRoadCriterion.min,
            })}>
            <View accessible={false} style={styles.filterIcon}>
              {[20, 14, 8].map((width) => (
                <View key={width} style={[styles.filterBar, { width }, filterActive && styles.activeFilterBar]} />
              ))}
            </View>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="My location"
            accessibilityState={{ disabled: locating, busy: locating }} disabled={locating}
            style={styles.roundButton} onPress={findMyLocation}>
            {locating ? <ActivityIndicator size="small" color="#164c8d" /> : (
              <Image accessible={false} source={require('../../assets/my-location.png')} style={styles.locationIcon} />
            )}
          </Pressable>
        </View>
      </View>
      <View style={styles.listPanel}>
        <FlatList
          style={styles.itemList}
          data={visibleItems}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={<Text style={styles.secondary}>{filterActive
            ? 'No houses match the current filters. Adjust or clear them to see more houses.'
            : `Drop a pin or press and hold on the map to save a ${list.itemLabel}.`}</Text>}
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
      {draftFilter !== null ? (
        <Modal transparent animationType="slide" onRequestClose={dismissFilter}>
          <SafeAreaView style={styles.sheetOverlay}>
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss filter"
              onPress={dismissFilter} style={StyleSheet.absoluteFill} />
            <View style={styles.sheet} accessibilityViewIsModal>
              <View style={styles.sheetHeader}>
                <Text accessibilityRole="header" style={styles.sheetTitle}>Filter</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close filter"
                  style={styles.sheetClose} onPress={dismissFilter}>
                  <Text style={styles.sheetCloseIcon}>×</Text>
                </Pressable>
              </View>
              <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.filterOptions}>
                <Text accessibilityRole="header" style={styles.actionText}>{visitStatusCriterion.label}</Text>
                <View style={styles.statusChoices}>
                  {visitStatusFilters.map(({ id, label }) => (
                    <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked: draftFilter.visitStatus === id }}
                      style={[styles.filterButton, draftFilter.visitStatus === id && styles.selectedFilter]}
                      onPress={() => setDraftFilter({ ...draftFilter, visitStatus: id })}>
                      <Text style={[styles.actionText, draftFilter.visitStatus === id && styles.selectedFilterText]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text accessibilityRole="header" style={styles.actionText}>{accessRoadCriterion.label}</Text>
                <Pressable accessibilityRole="checkbox" accessibilityLabel="Filter by access-road score"
                  accessibilityState={{ checked: draftFilter.roadEnabled }} style={styles.checkRow}
                  onPress={() => setDraftFilter({ ...draftFilter, roadEnabled: !draftFilter.roadEnabled })}>
                  <View style={[styles.checkbox, draftFilter.roadEnabled && styles.selectedFilter]}>
                    {draftFilter.roadEnabled ? <Text style={styles.selectedFilterText}>✓</Text> : null}
                  </View>
                  <Text style={[styles.actionText, styles.checkLabel]}>Filter by access-road score</Text>
                </Pressable>
                <MinimumScoreSlider criterion={accessRoadCriterion} value={draftFilter.minimumAccessScore}
                  onChange={(minimumAccessScore) => setDraftFilter({ ...draftFilter, minimumAccessScore, roadEnabled: true })} />
                {draftFilter.roadEnabled ? (
                  <View style={styles.unknownAccess}>
                    <Text style={styles.actionText}>Include unknown scores</Text>
                    <Switch accessibilityLabel="Include unknown scores" value={draftFilter.includeUnknownAccess}
                      onValueChange={(includeUnknownAccess) => setDraftFilter({ ...draftFilter, includeUnknownAccess })} />
                  </View>
                ) : null}
              </ScrollView>
              <View style={styles.sheetFooter}>
                <Pressable accessibilityRole="button" disabled={!filterChanged}
                  accessibilityState={{ disabled: !filterChanged }}
                  style={[styles.primary, styles.applyButton, !filterChanged && styles.disabledApply]}
                  onPress={() => {
                    setFilters({
                      visitStatus: draftFilter.visitStatus,
                      minimumAccessScore: draftMinimum,
                      includeUnknownAccess: draftIncludesUnknown,
                    });
                    dismissFilter();
                  }}>
                  <Text style={styles.primaryText}>Apply</Text>
                </Pressable>
              </View>
            </View>
          </SafeAreaView>
        </Modal>
      ) : null}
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
  syncMessage: { color: '#23493b', paddingHorizontal: 20, paddingBottom: 8 },
  mapPanel: { flex: 3, backgroundColor: '#dce5dc' },
  // Clip Android's native marker views before they can draw over adjacent panels.
  mapViewport: { overflow: 'hidden' },
  notice: { position: 'absolute', top: 44, alignSelf: 'center', padding: 10, backgroundColor: '#fff', borderRadius: 8 },
  mapActions: { position: 'absolute', left: 14, right: 126, bottom: 40, alignItems: 'flex-start', gap: 6 },
  mapTools: { position: 'absolute', right: 14, bottom: 40, flexDirection: 'row', gap: 8 },
  roundButton: {
    width: 48, height: 48, borderRadius: 24,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', elevation: 2,
  },
  addButton: { backgroundColor: '#1b543e' },
  addIcon: { color: '#fff', fontSize: 28, lineHeight: 32, includeFontPadding: false },
  filterIcon: { alignItems: 'center', gap: 3 },
  filterBar: { height: 2, borderRadius: 1, backgroundColor: '#23493b' },
  activeFilterBar: { backgroundColor: '#fff' },
  locationIcon: { width: 24, height: 24, tintColor: '#23493b' },
  locationNotice: { maxWidth: 260, padding: 10, borderRadius: 8, backgroundColor: '#fff' },
  settings: { alignSelf: 'flex-start', paddingVertical: 10 },
  hint: { padding: 9, borderRadius: 8, color: '#17392d', backgroundColor: '#fff' },
  primary: { backgroundColor: '#1b543e', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16 },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  marker: { width: 27, height: 27, borderRadius: 14, borderWidth: 3, borderColor: '#fff', backgroundColor: '#1b543e', alignItems: 'center', justifyContent: 'center' },
  markerDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#fff' },
  sheetOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { height: '50%', minHeight: 0, backgroundColor: '#f8f7f2', borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  sheetHeader: { paddingHorizontal: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sheetTitle: { color: '#17392d', fontSize: 24, fontWeight: '700' },
  sheetClose: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  sheetCloseIcon: { color: '#23493b', fontSize: 24 },
  sheetScroll: { flex: 1 },
  sheetFooter: { paddingHorizontal: 20, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#c3cec6' },
  applyButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  disabledApply: { backgroundColor: '#52665c' },
  filterOptions: { gap: 8, paddingHorizontal: 20, paddingBottom: 8 },
  statusChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  checkRow: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 },
  checkbox: { width: 22, height: 22, borderWidth: 1, borderColor: '#23493b', borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  checkLabel: { flexShrink: 1 },
  unknownAccess: { flexDirection: 'row', minHeight: 48, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  filterButton: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, borderRadius: 10, backgroundColor: '#e5ede5' },
  selectedFilter: { backgroundColor: '#1b543e' },
  selectedFilterText: { color: '#fff' },
  listPanel: { flex: 1, flexBasis: 64, minHeight: 0, paddingHorizontal: 20, paddingTop: 8 },
  itemList: { flex: 1 },
  secondary: { color: '#475951', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderBottomColor: '#d8e0d8', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 6 },
  rowText: { flex: 1, gap: 2 },
  itemName: { color: '#17392d', fontSize: 17, fontWeight: '700' },
  chevron: { color: '#1b543e', fontSize: 26 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
});
