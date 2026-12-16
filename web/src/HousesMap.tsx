import { Alert, Box } from '@mui/material';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { House, PinLocation } from './api';
import type { createHousesMap } from './map-engine';
import './map.css';

export type Selection = { id: string; center: boolean };

export function HousesMap({ houses, selection, select, placing, place }: {
  houses: House[];
  selection: Selection | null;
  select: (id: string) => void;
  placing: boolean;
  place: (point: PinLocation) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<ReturnType<typeof createHousesMap> | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [failed, setFailed] = useState(false);
  const pinSelected = useEffectEvent((id: string) => select(id));
  const pinPlaced = useEffectEvent((point: PinLocation) => { if (placing) place(point); });
  const setupMap = useEffectEvent((create: typeof createHousesMap, element: HTMLDivElement, onError: () => void) => {
    const current = create(element, houses, id => pinSelected(id), onError, point => pinPlaced(point));
    map.current = current;
    current.update(houses);
    current.select(selection?.id, selection?.center);
  });

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let active = true;
    void import('./map-engine').then(({ createHousesMap }) => {
      if (!active) return;
      setupMap(createHousesMap, element, () => { if (active) setUnavailable(true); });
    }).catch(() => {
      if (active) {
        map.current?.remove();
        map.current = null;
        element.replaceChildren();
        setFailed(true);
        setUnavailable(true);
      }
    });
    return () => {
      active = false;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  const refreshMarkers = useEffectEvent(() => {
    map.current?.update(houses);
    map.current?.select(selection?.id, false);
  });
  useEffect(() => {
    refreshMarkers();
  }, [houses]);
  useEffect(() => {
    map.current?.select(selection?.id, selection?.center);
  }, [selection]);

  return (
    <Box component="section" aria-label="Saved houses map" className={placing ? "placing" : undefined} sx={{ minWidth: 0 }}>
      <div ref={container} className="house-map" hidden={failed} />
      {unavailable && <Alert severity="warning">Basemap unavailable. You can still use the houses list.</Alert>}
    </Box>
  );
}
