import { Alert, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, type Api, type Tester } from './api';
import { useSession } from './session';

export function Admin() {
  const { account, api, signedIn } = useSession();
  if (!signedIn) return <Alert severity="info">Sign in to access Workspace admin.</Alert>;
  if (!account || !api) return null;
  if (!account.operator) return <Alert severity="error">Operator role required.</Alert>;
  return <WorkspaceAdmin api={api} />;
}

function WorkspaceAdmin({ api }: { api: Api }) {
  const [query, setQuery] = useState('');
  const [testers, setTesters] = useState<Tester[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const search = useRef<AbortController | null>(null);

  useEffect(() => () => search.current?.abort(), []);

  async function find(event: FormEvent) {
    event.preventDefault();
    search.current?.abort();
    const controller = new AbortController();
    search.current = controller;
    setTesters([]);
    setError('');
    setMessage('Searching…');
    try {
      const result = await api.findTesters(query.trim(), controller.signal);
      if (controller.signal.aborted) return;
      setTesters(result);
      setMessage(result.length ? '' : 'No matching tester.');
    } catch (failure) {
      if (controller.signal.aborted) return;
      setMessage('');
      setError(failure instanceof ApiError ? failure.message : 'Could not search testers.');
    }
  }

  async function change(tester: Tester) {
    const currentSearch = search.current;
    setPending(tester.id);
    setError('');
    setMessage('');
    try {
      const updated = await api.changeAccess(tester.id, tester.access !== true);
      if (currentSearch?.signal.aborted) return;
      setTesters(current => current.map(item => item.id === tester.id ? { ...item, access: updated.active } : item));
    } catch (failure) {
      if (!currentSearch?.signal.aborted) {
        setError(failure instanceof ApiError ? failure.message : 'Could not change access.');
      }
    } finally {
      setPending(null);
    }
  }

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 700 }}>
      <Typography variant="h4" component="h1">Workspace admin</Typography>
      <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} onSubmit={find}>
        <TextField size="small" label="Tester username or email" value={query} required
          onChange={event => setQuery(event.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
        <Button type="submit" variant="contained">Find tester</Button>
      </Stack>
      {message && <Typography role="status">{message}</Typography>}
      {error && <Alert severity="error">{error}</Alert>}
      {testers.map(tester => (
        <Paper key={tester.id} component="article" variant="outlined" sx={{ p: 2, overflowWrap: 'anywhere' }}>
          <Typography variant="h6" component="h2">{tester.username}</Typography>
          <Typography sx={{ my: 1 }}>
            {[tester.email, tester.verified ? 'Email verified' : 'Email unverified',
              tester.access === true ? 'Access granted' : tester.access === false ? 'Access revoked' : 'No workspace access'].filter(Boolean).join(' · ')}
          </Typography>
          <Button variant="outlined" disabled={pending !== null || (tester.access !== true && !tester.verified)}
            onClick={() => void change(tester)}>
            {tester.access === true ? 'Revoke access' : tester.access === false ? 'Restore access' : 'Grant access'}
          </Button>
        </Paper>
      ))}
    </Stack>
  );
}
