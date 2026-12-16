import { Alert, AppBar, Box, Button, CircularProgress, Container, CssBaseline, IconButton, Menu, MenuItem, Stack, Toolbar, Typography, useMediaQuery } from '@mui/material';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import PersonOutline from '@mui/icons-material/PersonOutlineOutlined';
import { useMemo, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Account, type ThemePreference } from './Account';
import { Admin } from './Admin';
import { Houses } from './Houses';
import { useSession } from './session';

const themeKey = 'reflo.theme';

function readTheme(): ThemePreference {
  const value = localStorage.getItem(themeKey);
  return value === 'light' || value === 'dark' ? value : 'system';
}

function TopBar() {
  const { signedIn, account, signIn, signOut } = useSession();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const menuOpen = signedIn && Boolean(anchor);
  const closeMenu = () => setAnchor(null);
  return (
    <AppBar position="static" color="inherit" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}>
      <Toolbar sx={{ gap: { xs: 1, sm: 2 } }}>
        <Typography component={Link} to="/" variant="h6" sx={{
          color: 'text.primary', fontWeight: 800, textDecoration: 'none',
        }}>Reflo</Typography>
        {signedIn && <Button component={NavLink} to="/" end>Houses</Button>}
        <Box sx={{ flexGrow: 1 }} />
        {signedIn ? (
          <>
            <IconButton id="account-menu-button" aria-label="Account menu" aria-haspopup="menu" aria-expanded={menuOpen}
              aria-controls={menuOpen ? 'account-menu' : undefined} onClick={event => setAnchor(event.currentTarget)}>
              <PersonOutline />
            </IconButton>
            <Menu anchorEl={anchor} open={menuOpen} onClose={closeMenu}
              slotProps={{ list: { id: 'account-menu', 'aria-labelledby': 'account-menu-button' } }}>
              <MenuItem component={Link} to="/account" onClick={closeMenu}>Account</MenuItem>
              {account?.operator && <MenuItem component={Link} to="/admin" onClick={closeMenu}>Admin</MenuItem>}
              <MenuItem onClick={() => { closeMenu(); void signOut(); }}>Sign out</MenuItem>
            </Menu>
          </>
        ) : (
          <Stack direction="row" spacing={1}>
            <Button onClick={() => void signIn(true)}>Sign up</Button>
            <Button variant="contained" onClick={() => void signIn()}>Sign in</Button>
          </Stack>
        )}
      </Toolbar>
    </AppBar>
  );
}

export function AppShell() {
  const { loading, error, account } = useSession();
  const activeHouses = useLocation().pathname === '/' && account?.workspaceAccess === 'active';
  const [preference, setPreference] = useState(readTheme);
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const dark = preference === 'dark' || (preference === 'system' && systemDark);
  const theme = useMemo(() => createTheme({
    palette: {
      mode: dark ? 'dark' : 'light',
      primary: { main: dark ? '#9bd8b5' : '#1b543e' },
      background: { default: dark ? '#141b18' : '#f8f7f2', paper: dark ? '#1e2822' : '#fff' },
    },
    shape: { borderRadius: 10 },
    components: { MuiButton: { styleOverrides: { root: { textTransform: 'none' } } } },
  }), [dark]);

  function changeTheme(value: ThemePreference) {
    setPreference(value);
    localStorage.setItem(themeKey, value);
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      <Box sx={activeHouses ? { height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' } : undefined}>
        <TopBar />
        <Container component="main" maxWidth="lg" sx={{ py: { xs: 2, sm: 3 }, ...(activeHouses && { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }) }}>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          {loading ? <CircularProgress aria-label="Loading account" /> : (
            <Routes>
              <Route path="/" element={<Houses key="active" />} />
              <Route path="/archived" element={<Houses key="archived" archived />} />
              <Route path="/account" element={<Account preference={preference} changeTheme={changeTheme} />} />
              <Route path="/admin" element={<Admin />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
        </Container>
      </Box>
    </ThemeProvider>
  );
}
