import { LngLatBounds, Map as LibreMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { House, PinLocation } from './api';

setWorkerUrl(workerUrl);

export function createHousesMap(container: HTMLElement, records: House[], selectHouse: (id: string) => void, onError: () => void, placePin: (point: PinLocation) => void) {
  const bounds = new LngLatBounds();
  for (const { longitude, latitude } of records) bounds.extend([longitude, latitude]);

  const map = new LibreMap({
    container,
    style: import.meta.env.VITE_REFLO_MAP_STYLE_URL?.trim() || 'https://tiles.openfreemap.org/styles/liberty',
    ...(bounds.isEmpty() ? { center: [5.1214, 52.0907] as [number, number], zoom: 12 } : { bounds }),
    fitBoundsOptions: { padding: 48, maxZoom: 15 },
    scrollZoom: false,
  });
  map.on('error', onError);
  map.on('click', ({ lngLat }) => placePin({ longitude: lngLat.wrap().lng, latitude: lngLat.lat }));
  map.on('webglcontextlost', onError);
  map.addControl(new NavigationControl({ showCompass: false }));

  const markers = new Map<string, Marker>();
  return {
    update(next: House[]) {
      const currentIds = new Set(next.map(({ syncId }) => syncId));
      for (const [id, marker] of markers) {
        if (currentIds.has(id)) continue;
        marker.remove();
        markers.delete(id);
      }
      for (const { syncId, longitude, latitude, name } of next) {
        let marker = markers.get(syncId);
        if (!marker) {
          const pin = document.createElement('button');
          pin.type = 'button';
          pin.className = 'house-pin';
          pin.addEventListener('click', event => { event.stopPropagation(); selectHouse(syncId); });
          marker = new Marker({ element: pin }).setLngLat([longitude, latitude]).addTo(map);
          markers.set(syncId, marker);
        } else {
          marker.setLngLat([longitude, latitude]);
        }
        marker.getElement().setAttribute('aria-label', `Select ${name} from map`);
      }
    },
    select(id?: string, center?: boolean) {
      for (const [markerId, marker] of markers) {
        marker.getElement().setAttribute('aria-pressed', String(markerId === id));
      }
      const marker = id ? markers.get(id) : undefined;
      if (center && marker) map.jumpTo({ center: marker.getLngLat(), zoom: map.getZoom() });
    },
    remove() {
      for (const marker of markers.values()) marker.remove();
      map.remove();
    },
  };
}
