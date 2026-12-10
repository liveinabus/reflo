import { Alert, Box, FormControl, FormControlLabel, FormLabel, Paper, Radio, RadioGroup, Stack, Typography } from '@mui/material';
import { useSession } from './session';

export type ThemePreference = 'light' | 'dark' | 'system';

export function Account({ preference, changeTheme }: {
  preference: ThemePreference; changeTheme: (value: ThemePreference) => void;
}) {
  const { account, signedIn } = useSession();
  const access = account?.workspaceAccess === 'active' ? 'Access granted'
    : account?.workspaceAccess === 'revoked' ? 'Access revoked' : 'Awaiting workspace access';
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 620 }}>
      <Typography variant="h4" component="h1">Account</Typography>
      {!signedIn && <Alert severity="info">Sign in to view your account.</Alert>}
      {account && (
        <Paper variant="outlined" sx={{ p: 2.5 }}>
          <Typography variant="h6" component="h2">{account.name || account.username}</Typography>
          <Box component="dl" sx={{ m: 0, '& dt': { mt: 1.5, fontWeight: 600 }, '& dd': { m: 0, overflowWrap: 'anywhere' } }}>
            <dt>Username</dt><dd>{account.username}</dd>
            {account.email && <><dt>Email</dt><dd>{account.email}</dd></>}
            <dt>Email verification</dt><dd>{account.emailVerified ? 'Verified' : 'Unverified'}</dd>
            <dt>Workspace</dt><dd>{access}</dd>
          </Box>
        </Paper>
      )}
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <FormControl>
          <FormLabel id="theme-label">Theme</FormLabel>
          <RadioGroup row aria-labelledby="theme-label" value={preference}
            onChange={(_, value) => changeTheme(value as ThemePreference)}>
            <FormControlLabel value="light" control={<Radio />} label="Light" />
            <FormControlLabel value="dark" control={<Radio />} label="Dark" />
            <FormControlLabel value="system" control={<Radio />} label="System" />
          </RadioGroup>
        </FormControl>
      </Paper>
    </Stack>
  );
}
