import FilterList from '@mui/icons-material/FilterList';
import {
  Alert, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Paper,
  Stack, TextField, Typography,
} from '@mui/material';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, type Api, type House, type HousePlacement, type HouseEdit, type PinLocation } from './api';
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
      <IconButton aria-label={`Edit ${house.name}`} onClick={details} sx={{ width: 48, height: 48 }}>
        <span aria-hidden="true">✎</span>
      </IconButton>
    </Paper>
  );
}

function HouseDetails({ house, placement, api, close, onSaved }: {
  api: Api; close: () => void; onSaved: (updated: House) => void;
} & ({ house: House; placement?: never } | { house?: never; placement: HousePlacement })) {
  const [name, setName] = useState(house?.name ?? '');
  const [listingUrl, setListingUrl] = useState(house?.listingUrl ?? '');
  const [visitStatus, setVisitStatus] = useState<string>(house ? houseVisitStatus(house)?.id ?? '' : '');
  const [score, setScore] = useState(String(house?.criteria.accessScore ?? ''));
  const [server, setServer] = useState<House>();
  const [notes, setNotes] = useState(house?.notes ?? '');
  const [revision, setRevision] = useState(house?.revision ?? 0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [moving, setMoving] = useState(false);
  const [proposed, setProposed] = useState<PinLocation>();
  const moveMarker = useMemo(() => house ? [{ ...house, ...proposed }] : [], [house, proposed]);
  const pending = useRef(false);
  const submittedCreate = useRef<Omit<HouseEdit, 'revision'>>(undefined);
  const [retryingCreate, setRetryingCreate] = useState(false);

  function cancelMove() {
    setProposed(undefined);
    setMoving(false);
    setMessage('');
  }

  async function confirmMove() {
    if (!house || !proposed || pending.current) return;
    pending.current = true;
    setSaving(true);
    setMessage('');
    try {
      const updated = await api.moveHouse(house.syncId, proposed, revision);
      setRevision(updated.revision);
      onSaved(updated);
      cancelMove();
      setMessage('Pin moved.');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.server) {
        setServer(error.server);
        setMoving(false);
        setMessage('This house changed on the server. Your draft is still here.');
      } else {
        setMessage(error instanceof ApiError ? error.message : 'Could not move the pin. Try again.');
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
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
    pending.current = true;
    setSaving(true);
    try {
      const details = { name: name.trim(), listingUrl: link || null, notes, visitStatus: visitStatus || null, accessScore };
      if (placement) submittedCreate.current ??= details;
      const updated = placement
        ? await api.createHouse(placement, submittedCreate.current ?? details)
        : await api.saveHouse(house.syncId, { ...details, revision });
      setRevision(updated.revision);
      onSaved(updated);
      setMessage('Saved.');
    } catch (error) {
      if (placement && !retryingCreate && error instanceof ApiError &&
          error.status === 400 && error.code === 'house_validation') {
        submittedCreate.current = undefined;
        setMessage(error.message);
      } else if (error instanceof ApiError && error.status === 409 && error.server) {
        setServer(error.server);
        setMessage('This house changed on the server. Your draft is still in the fields above.');
      } else {
        if (placement) setRetryingCreate(true);
        setMessage(placement ? 'Could not confirm the save. Retry to save the same pin.' : 'Could not save. Try again.');
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  if (moving) {
    return (
      <Dialog open onClose={saving ? undefined : cancelMove} aria-labelledby="move-pin-title" fullWidth maxWidth="sm">
        <DialogTitle id="move-pin-title">Move pin</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            <HousesMap houses={moveMarker} selection={null} placing={!saving} select={() => {}} place={setProposed} />
            <Typography role="status">{proposed
              ? `Proposed position · ${proposed.latitude.toFixed(5)}, ${proposed.longitude.toFixed(5)}`
              : 'Click the map to choose a new position.'}</Typography>
            {message && <Alert severity="error">{message}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={cancelMove} disabled={saving}>Cancel move</Button>
          <Button variant="contained" onClick={confirmMove} disabled={!proposed || saving}>Confirm move</Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={saving ? undefined : close} aria-labelledby="house-details-title" fullWidth maxWidth="sm">
      <DialogTitle id="house-details-title">{house?.name ?? 'New house'}</DialogTitle>
      <form onSubmit={save}>
        <DialogContent>
          <Stack spacing={2}>
            {house && !house.archived && <Button sx={{ alignSelf: 'flex-start' }}
              disabled={saving || Boolean(server)} onClick={() => { setMessage(''); setMoving(true); }}>Move pin</Button>}
            {proposed && server && <Typography>
              Proposed position · {proposed.latitude.toFixed(5)}, {proposed.longitude.toFixed(5)}
            </Typography>}
            {placement && <Typography variant="body2">{placement.latitude.toFixed(5)}, {placement.longitude.toFixed(5)}</Typography>}
            <TextField disabled={saving || retryingCreate} label="House name" value={name} onChange={event => setName(event.target.value)} />
            <TextField disabled={saving || retryingCreate} label="Listing URL (optional)" value={listingUrl} onChange={event => setListingUrl(event.target.value)} />
            <TextField disabled={saving || retryingCreate} id="house-visit-status" select label="Visit status" value={visitStatus}
              onChange={event => setVisitStatus(event.target.value)}>
              <MenuItem value="">Unset</MenuItem>
              {visitStatuses.map(({ id, label }) => <MenuItem key={id} value={id}>{label}</MenuItem>)}
            </TextField>
            <TextField disabled={saving || retryingCreate} label="Access road" value={score} onChange={event => setScore(event.target.value)}
              slotProps={{ htmlInput: { inputMode: 'numeric' } }} helperText="0 means no access road. Leave blank if unknown." />
            <TextField disabled={saving || retryingCreate} fullWidth multiline minRows={3} label="Notes" value={notes} onChange={event => setNotes(event.target.value)} />
            {message && <Typography role="status" variant="body2">{message}</Typography>}
            {server && (
              <Paper component="section" variant="outlined" aria-labelledby="server-version-title" sx={{ p: 2, overflowWrap: 'anywhere' }}>
                <Typography id="server-version-title" component="h3" variant="subtitle1">Server version</Typography>
                <Typography>House name: {server.name}</Typography>
                <Typography>Pin location: {server.latitude.toFixed(5)}, {server.longitude.toFixed(5)}</Typography>
                <Typography>Listing URL: {server.listingUrl ?? 'None'}</Typography>
                <Typography>Visit status: {houseVisitStatus(server)?.label ?? 'Unset'}</Typography>
                <Typography>Access road: {server.criteria.accessScore ?? 'Unknown'}</Typography>
                <Typography sx={{ whiteSpace: 'pre-wrap' }}>Notes: {server.notes || 'None'}</Typography>
              </Paper>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={saving}>{placement ? 'Cancel' : 'Close'}</Button>
          <Button variant="contained" type="submit" disabled={saving || Boolean(server)}>{placement && retryingCreate ? 'Retry save' : 'Save'}</Button>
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
  const [placing, setPlacing] = useState(false);
  const [placement, setPlacement] = useState<HousePlacement>();
  const [creationMessage, setCreationMessage] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [filters, setFilters] = useState(initialFilters);
  const [filterOpen, setFilterOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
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
      if (!controller.signal.aborted) {
        setLoaded(true);
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, [api, refresh]);

  function selectPin(id: string) {
    setSelection({ id, center: false });
    const row = list.current?.querySelector(`#house-${CSS.escape(id)}`);
    row?.querySelector<HTMLButtonElement>('[aria-pressed]')?.focus({ preventScroll: true });
    const scroller = list.current;
    if (row && scroller) {
      const rowBounds = row.getBoundingClientRect();
      const listBounds = scroller.getBoundingClientRect();
      if (rowBounds.top < listBounds.top) scroller.scrollTop += rowBounds.top - listBounds.top;
      else if (rowBounds.bottom > listBounds.bottom) scroller.scrollTop += rowBounds.bottom - listBounds.bottom;
    }
  }

  function applyFilters(next: HouseFilters) {
    setFilters(next);
    setFilterOpen(false);
    if (!visible.some(house => house.syncId === selection?.id && matchesHouseFilters(house, next))) {
      setSelection(null);
    }
  }

  function placePin(point: PinLocation) {
    setPlacement({ longitude: point.longitude, latitude: point.latitude, syncId: crypto.randomUUID().replaceAll('-', '') });
    setPlacing(false);
  }

  function created(house: House) {
    setRecords(current => [house, ...current.filter(row => row.syncId !== house.syncId)]);
    setPlacement(undefined);
    const matches = matchesHouseFilters(house, filters);
    if (matches) setSelection({ id: house.syncId, center: false });
    setCreationMessage(matches ? 'House saved.' : 'House saved. The current filters hide it.');
  }
  return (
    <Stack spacing={archived ? 2.5 : 1.5} sx={archived ? undefined : {
      flex: 1, minHeight: 0, '& > :not([data-house-list])': { flexShrink: 0 },
    }}>
      {archived && <Typography variant="h4" component="h1">{title}</Typography>}
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        <Button component={Link} to={archived ? '/' : '/archived'}>
          {archived ? 'Back to Houses' : 'Archived houses'}
        </Button>
        {!archived && <Button variant={filterActive ? 'contained' : 'outlined'} aria-haspopup="dialog" startIcon={<FilterList />}
          onClick={() => setFilterOpen(true)}>Filter</Button>}
        {!archived && <Button variant="contained" startIcon={<span aria-hidden="true">{placing ? '×' : '+'}</span>} disabled={loading} onClick={() => {
          setPlacing(!placing);
          setCreationMessage('');
        }}>{placing ? 'Cancel placement' : 'Drop a pin'}</Button>}
        <Button variant="outlined" onClick={() => setRefresh(value => value + 1)}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {loading && <Typography role="status">Loading houses…</Typography>}
      {placing && <Typography role="status">Choose a point on the map.</Typography>}
      {creationMessage && <Alert severity="success">{creationMessage}</Alert>}
      {!archived && loaded && <HousesMap houses={visible} selection={selection} select={selectPin} placing={placing} place={placePin} />}
      {!loading && !error && !visible.length && <Typography>
        {filterActive ? 'No houses match the current filters.' : `No ${archived ? 'archived' : 'active'} houses.`}
      </Typography>}
      <Stack ref={list} component="section" aria-label={title} tabIndex={archived ? undefined : 0} data-house-list spacing={1}
        sx={archived ? undefined : { flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehaviorY: 'contain', '& > *': { flexShrink: 0 } }}>
        {visible.map(house => <HouseRow key={house.syncId} house={house} selected={selection?.id === house.syncId}
          select={() => setSelection({ id: house.syncId, center: true })} details={() => setEditing(house.syncId)} />)}
      </Stack>
      {filterOpen && <HouseFilterDialog filters={filters} close={() => setFilterOpen(false)} apply={applyFilters} />}
      {placement && <HouseDetails placement={placement} api={api} close={() => setPlacement(undefined)} onSaved={created} />}
      {editedHouse && <HouseDetails key={editedHouse.syncId} house={editedHouse} api={api} close={() => setEditing(null)}
        onSaved={updated => setRecords(current => current.map(house => house.syncId === updated.syncId ? updated : house))} />}
    </Stack>
  );
}
