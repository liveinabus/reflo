import InfoOutlined from '@mui/icons-material/InfoOutlined';
import {
  Alert, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Paper,
  Stack, TextField, Typography,
} from '@mui/material';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, type Api, type House } from './api';
import { HouseFilterDialog, houseVisitStatus, initialFilters, matchesHouseFilters, visitStatuses, type HouseFilters } from './HouseFilters';
import { HousesMap, type Selection } from './HousesMap';
import { useSession } from './session';

function HouseRow({ house, selected, select, details }: {
  house: House; selected: boolean; select: () => void; details: () => void;
}) {
  const status = houseVisitStatus(house)?.label ?? 'Unset';
  const score = house.criteria.accessScore;
  const content = (
    <Stack component="span" spacing={.5} sx={{ alignItems: 'flex-start', overflowWrap: 'anywhere' }}>
      <Typography component="span" variant="h6">{house.name}</Typography>
      <Typography component="span" variant="body2" color="text.secondary">
        {house.latitude}, {house.longitude} · {status} · Access road {score == null ? 'unknown' : `${score}/10`}
      </Typography>
    </Stack>
  );

  return (
    <Paper component="article" variant="outlined" id={`house-${house.syncId}`} sx={{
      display: 'flex', alignItems: 'center', pr: 1, minWidth: 0,
      borderColor: selected ? 'primary.main' : undefined,
    }}>
      {house.archived
        ? <Stack sx={{ flex: 1, minWidth: 0, p: 2 }}>{content}</Stack>
        : <ButtonBase aria-label={`Center map on ${house.name}`} aria-pressed={selected} onClick={select}
            sx={{ flex: 1, minWidth: 0, p: 2, justifyContent: 'flex-start', textAlign: 'left' }}>
            {content}
          </ButtonBase>}
      <IconButton aria-label={`Details for ${house.name}`} onClick={details} sx={{ width: 48, height: 48 }}>
        <InfoOutlined />
      </IconButton>
    </Paper>
  );
}

function HouseDetails({ house, api, close, onSaved }: {
  house: House; api: Api; close: () => void; onSaved: (updated: House) => void;
}) {
  const [name, setName] = useState(house.name);
  const [listingUrl, setListingUrl] = useState(house.listingUrl ?? '');
  const [visitStatus, setVisitStatus] = useState<string>(houseVisitStatus(house)?.id ?? '');
  const [score, setScore] = useState(String(house.criteria.accessScore ?? ''));
  const [server, setServer] = useState<House>();
  const [notes, setNotes] = useState(house.notes);
  const [revision, setRevision] = useState(house.revision);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setMessage('Enter a name for this house.');
      return;
    }
    const link = listingUrl.trim();
    const url = link ? URL.parse(link) : null;
    if (link && (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname)) {
      setMessage('Enter a full listing URL beginning with https:// or http://.');
      return;
    }
    const text = score.trim();
    const accessScore = text ? Number(text) : null;
    if (accessScore !== null && (!/^-?\d+$/.test(text) || !Number.isInteger(accessScore) || accessScore < 0 || accessScore > 10)) {
      setMessage('Access road must be a whole number from 0 to 10, or blank.');
      return;
    }
    setSaving(true);
    try {
      const updated = await api.saveHouse(house.syncId, {
        name: name.trim(), listingUrl: link || null, notes, revision, visitStatus: visitStatus || null, accessScore,
      });
      setRevision(updated.revision);
      onSaved(updated);
      setMessage('Saved.');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.server) {
        setServer(error.server);
        setMessage('This house changed on the server. Your draft is still in the fields above.');
      } else {
        setMessage('Could not save. Try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : close} aria-labelledby="house-details-title" fullWidth maxWidth="sm">
      <DialogTitle id="house-details-title">{house.name}</DialogTitle>
      <form onSubmit={save}>
        <DialogContent>
          <Stack spacing={2}>
            <TextField label="House name" value={name} onChange={event => setName(event.target.value)} />
            <TextField label="Listing URL (optional)" value={listingUrl} onChange={event => setListingUrl(event.target.value)} />
            <TextField id="house-visit-status" select label="Visit status" value={visitStatus}
              onChange={event => setVisitStatus(event.target.value)}>
              <MenuItem value="">Unset</MenuItem>
              {visitStatuses.map(({ id, label }) => <MenuItem key={id} value={id}>{label}</MenuItem>)}
            </TextField>
            <TextField label="Access road" value={score} onChange={event => setScore(event.target.value)}
              slotProps={{ htmlInput: { inputMode: 'numeric' } }} helperText="0 means no access road. Leave blank if unknown." />
            <TextField fullWidth multiline minRows={3} label="Notes" value={notes} onChange={event => setNotes(event.target.value)} />
            {message && <Typography role="status" variant="body2">{message}</Typography>}
            {server && (
              <Paper component="section" variant="outlined" aria-labelledby="server-version-title" sx={{ p: 2, overflowWrap: 'anywhere' }}>
                <Typography id="server-version-title" component="h3" variant="subtitle1">Server version</Typography>
                <Typography>House name: {server.name}</Typography>
                <Typography>Listing URL: {server.listingUrl ?? 'None'}</Typography>
                <Typography>Visit status: {houseVisitStatus(server)?.label ?? 'Unset'}</Typography>
                <Typography>Access road: {server.criteria.accessScore ?? 'Unknown'}</Typography>
                <Typography sx={{ whiteSpace: 'pre-wrap' }}>Notes: {server.notes || 'None'}</Typography>
              </Paper>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={saving}>Close</Button>
          <Button variant="contained" type="submit" disabled={saving || Boolean(server)}>Save changes</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function Houses({ archived = false }: { archived?: boolean }) {
  const { account, api, signedIn } = useSession();
  const title = archived ? 'Archived houses' : 'Houses';
  if (!signedIn) return <><Typography variant="h4" component="h1">{title}</Typography><Typography>Sign in to see your saved houses.</Typography></>;
  if (!account || !api) return null;
  if (account.workspaceAccess !== 'active') {
    return <><Typography variant="h4" component="h1">{title}</Typography><Alert severity="info" sx={{ mt: 2 }}>
      Workspace access is {account.workspaceAccess === 'revoked' ? 'revoked' : 'pending'}. <Link to="/account">View your account</Link>.
    </Alert></>;
  }
  return <WorkspaceHouses api={api} archived={archived} title={title} />;
}

function WorkspaceHouses({ api, archived, title }: { api: Api; archived: boolean; title: string }) {
  const [records, setRecords] = useState<House[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [filters, setFilters] = useState(initialFilters);
  const [filterOpen, setFilterOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const visible = useMemo(() => records.filter(house => Boolean(house.archived) === archived
    && (archived || matchesHouseFilters(house, filters))), [records, archived, filters]);
  const list = useRef<HTMLDivElement>(null);
  const editedHouse = records.find(house => house.syncId === editing);
  const filterActive = filters.visitStatus !== 'all' || filters.minimumAccessScore !== null;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.houses(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setRecords(result);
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
    const row = list.current?.querySelector(`#house-${CSS.escape(id)}`);
    row?.querySelector<HTMLButtonElement>('[aria-pressed]')?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }

  function applyFilters(next: HouseFilters) {
    setFilters(next);
    setFilterOpen(false);
    if (!visible.some(house => house.syncId === selection?.id && matchesHouseFilters(house, next))) {
      setSelection(null);
    }
  }

  const showMap = !archived && records.some(house => !house.archived);
  return (
    <Stack spacing={2.5}>
      <Typography variant="h4" component="h1">{title}</Typography>
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        <Button component={Link} to={archived ? '/' : '/archived'}>
          {archived ? 'Back to Houses' : 'Archived houses'}
        </Button>
        {!archived && <Button variant={filterActive ? 'contained' : 'outlined'} aria-haspopup="dialog"
          onClick={() => setFilterOpen(true)}>Filter</Button>}
        <Button variant="outlined" onClick={() => setRefresh(value => value + 1)}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {loading && <Typography role="status">Loading houses…</Typography>}
      {showMap && <HousesMap houses={visible} selection={selection} select={selectPin} />}
      {!loading && !error && !visible.length && <Typography>
        {filterActive ? 'No houses match the current filters.' : `No ${archived ? 'archived' : 'active'} houses.`}
      </Typography>}
      <Stack ref={list} spacing={1}>
        {visible.map(house => <HouseRow key={house.syncId} house={house} selected={selection?.id === house.syncId}
          select={() => setSelection({ id: house.syncId, center: true })} details={() => setEditing(house.syncId)} />)}
      </Stack>
      {filterOpen && <HouseFilterDialog filters={filters} close={() => setFilterOpen(false)} apply={applyFilters} />}
      {editedHouse && <HouseDetails key={editedHouse.syncId} house={editedHouse} api={api} close={() => setEditing(null)}
        onSaved={updated => setRecords(current => current.map(house => house.syncId === updated.syncId ? updated : house))} />}
    </Stack>
  );
}
