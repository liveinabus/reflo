import {
  Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, FormControlLabel,
  FormLabel, Radio, RadioGroup, Slider, Stack, Typography,
} from '@mui/material';
import { useState } from 'react';
import type { House } from './api';

export const visitStatuses = [
  { id: 'shortlisted', label: 'Shortlisted' },
  { id: 'to-visit', label: 'To visit' },
  { id: 'visited', label: 'Visited' },
  { id: 'ruled-out', label: 'Ruled out' },
] as const;
const visitChoices = [{ id: 'all', label: 'All' }, { id: 'unset', label: 'Unset' }, ...visitStatuses] as const;
const minimumScore = 0;
const maximumScore = 10;

type VisitFilter = (typeof visitChoices)[number]['id'];
export type HouseFilters = { visitStatus: VisitFilter; minimumAccessScore: number | null; includeUnknownAccess: boolean };

export const initialFilters: HouseFilters = { visitStatus: 'all', minimumAccessScore: null, includeUnknownAccess: true };

export function houseVisitStatus(house: House) {
  return visitStatuses.find(({ id }) => id === house.criteria.visitStatus);
}

export function matchesHouseFilters(house: House, { visitStatus, minimumAccessScore, includeUnknownAccess }: HouseFilters) {
  if (visitStatus !== 'all' && (houseVisitStatus(house)?.id ?? 'unset') !== visitStatus) return false;
  if (minimumAccessScore === null) return true;
  const score = house.criteria.accessScore;
  return typeof score === 'number' ? score >= minimumAccessScore : includeUnknownAccess;
}

export function HouseFilterDialog({ filters, close, apply }: {
  filters: HouseFilters; close: () => void; apply: (next: HouseFilters) => void;
}) {
  const [visitStatus, setVisitStatus] = useState(filters.visitStatus);
  const [roadEnabled, setRoadEnabled] = useState(filters.minimumAccessScore !== null);
  const [score, setScore] = useState(filters.minimumAccessScore ?? minimumScore);
  const [includeUnknown, setIncludeUnknown] = useState(filters.includeUnknownAccess);
  const next = {
    visitStatus,
    minimumAccessScore: roadEnabled ? score : null,
    includeUnknownAccess: !roadEnabled || includeUnknown,
  };
  const changed = next.visitStatus !== filters.visitStatus || next.minimumAccessScore !== filters.minimumAccessScore
    || next.includeUnknownAccess !== filters.includeUnknownAccess;

  return (
    <Dialog open onClose={close} aria-labelledby="house-filter-title" fullWidth maxWidth="xs">
      <DialogTitle id="house-filter-title">Filter houses</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <FormControl>
            <FormLabel id="filter-visit-status">Visit status</FormLabel>
            <RadioGroup row aria-labelledby="filter-visit-status" value={visitStatus}
              onChange={(_, value) => setVisitStatus(value as VisitFilter)}>
              {visitChoices.map(({ id, label }) => <FormControlLabel key={id} value={id} control={<Radio />} label={label} />)}
            </RadioGroup>
          </FormControl>
          <FormControl>
            <FormControlLabel label="Filter by access-road score" control={
              <Checkbox checked={roadEnabled} onChange={(_, checked) => setRoadEnabled(checked)} />
            } />
            <Typography id="filter-minimum-score">Minimum Access road score · {score}/10</Typography>
            <Slider aria-labelledby="filter-minimum-score" value={score} min={minimumScore} max={maximumScore}
              onChange={(_, value) => {
                if (typeof value !== 'number') return;
                setScore(value);
                setRoadEnabled(true);
              }} />
            {roadEnabled && <FormControlLabel label="Include unknown scores" control={
              <Checkbox checked={includeUnknown} onChange={(_, checked) => setIncludeUnknown(checked)} />
            } />}
          </FormControl>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        <Button variant="contained" disabled={!changed} onClick={() => apply(next)}>Apply</Button>
      </DialogActions>
    </Dialog>
  );
}
