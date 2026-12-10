import { Alert, Box, Button, FormControl, InputLabel, MenuItem, Paper, Select, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, type Api, type House } from './api';
import { HousesMap, type Selection } from './HousesMap';
import { useSession } from './session';

const labels: Record<string, string> = {
  shortlisted: 'Shortlisted', 'to-visit': 'To visit', visited: 'Visited', 'ruled-out': 'Ruled out',
};

function HouseCard({ house, selected, select, api }: {
  house: House; selected: boolean; select: () => void; api: Api;
}) {
  const [notes, setNotes] = useState(house.notes);
  const [revision, setRevision] = useState(house.revision);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const status = String(house.criteria.visitStatus ?? '');
  const score = house.criteria.accessScore;

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const updated = await api.saveNote(house.syncId, notes, revision);
      setRevision(updated.revision);
      setMessage('Saved.');
    } catch (error) {
      setMessage(error instanceof ApiError && error.status === 409
        ? 'This house changed. Copy your note before refreshing.'
        : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Paper component="article" variant="outlined" id={`house-${house.syncId}`} sx={{
      p: 2, minWidth: 0, overflowWrap: 'anywhere',
      borderColor: selected ? 'primary.main' : undefined,
      outline: selected ? '1px solid' : undefined,
      outlineColor: selected ? 'primary.main' : undefined,
    }}>
      <Typography component="h2" variant="h6">
        {house.archived ? house.name : (
          <Button aria-pressed={selected} onClick={select} sx={{ font: 'inherit', textAlign: 'left', px: .5 }}>
            {house.name}
          </Button>
        )}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {house.latitude}, {house.longitude} · {labels[status] ?? 'Unset'} · Access road {score == null ? 'unknown' : `${score}/10`}
      </Typography>
      {house.listingUrl && <Typography variant="body2" sx={{ mt: 1 }}>{house.listingUrl}</Typography>}
      <Stack component="form" onSubmit={save} spacing={1.5} sx={{ mt: 2, alignItems: 'flex-start' }}>
        <TextField fullWidth multiline minRows={3} label="Notes" value={notes} onChange={event => setNotes(event.target.value)} />
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <Button variant="contained" type="submit" disabled={saving}>Save note</Button>
          {message && <Typography role="status" variant="body2">{message}</Typography>}
        </Stack>
      </Stack>
    </Paper>
  );
}

export function Houses() {
  const { account, api, signedIn } = useSession();
  if (!signedIn) return <><Typography variant="h4" component="h1">Houses</Typography><Typography>Sign in to see your saved houses.</Typography></>;
  if (!account || !api) return null;
  if (account.workspaceAccess !== 'active') {
    return <><Typography variant="h4" component="h1">Houses</Typography><Alert severity="info" sx={{ mt: 2 }}>
      Workspace access is {account.workspaceAccess === 'revoked' ? 'revoked' : 'pending'}. <Link to="/account">View your account</Link>.
    </Alert></>;
  }
  return <WorkspaceHouses api={api} />;
}

function WorkspaceHouses({ api }: { api: Api }) {
  const [records, setRecords] = useState<House[]>([]);
  const [archived, setArchived] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadedVersion, setLoadedVersion] = useState(-1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const visible = useMemo(() => records.filter(house => Boolean(house.archived) === archived), [records, archived]);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.houses(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setRecords(result);
      setLoadedVersion(refresh);
      setSelection(current => result.some(house => house.syncId === current?.id && !house.archived) ? current : null);
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 403) {
        setRecords([]);
        setSelection(null);
      }
      setError(failure instanceof ApiError && failure.status === 403 ? 'Workspace access is unavailable.' : 'Could not load houses. Try Refresh.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, refresh]);

  function selectPin(id: string) {
    setSelection({ id, center: false });
    const card = list.current?.querySelector(`#house-${CSS.escape(id)}`);
    card?.querySelector<HTMLButtonElement>('h2 button')?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: 'nearest' });
  }

  const showMap = !archived && visible.length > 0;
  return (
    <Stack spacing={2.5}>
      <Typography variant="h4" component="h1">Houses</Typography>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
        <FormControl size="small" sx={{ minWidth: 165 }}>
          <InputLabel id="house-view-label">House view</InputLabel>
          <Select labelId="house-view-label" label="House view" value={archived ? 'archived' : 'active'}
            onChange={event => {
              setArchived(event.target.value === 'archived');
              setSelection(null);
              setRecords([]);
              setLoading(true);
              setRefresh(value => value + 1);
            }}>
            <MenuItem value="active">Active houses</MenuItem>
            <MenuItem value="archived">Archived houses</MenuItem>
          </Select>
        </FormControl>
        <Button variant="outlined" onClick={() => setRefresh(value => value + 1)}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {loading && <Typography role="status">Loading houses…</Typography>}
      {!loading && !error && !visible.length && <Typography>No {archived ? 'archived' : 'active'} houses.</Typography>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: showMap ? 'minmax(0, 3fr) minmax(0, 2fr)' : '1fr' }, gap: 2, alignItems: 'start' }}>
        {showMap && <HousesMap houses={visible} selection={selection} select={selectPin} />}
        <Stack ref={list} spacing={2}>
          {visible.map(house => <HouseCard key={`${loadedVersion}:${house.syncId}`} api={api} house={house}
            selected={selection?.id === house.syncId} select={() => setSelection({ id: house.syncId, center: true })} />)}
        </Stack>
      </Box>
    </Stack>
  );
}
