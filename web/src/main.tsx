import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AppShell } from './AppShell';
import { initializeSession, SessionProvider } from './session';

const initial = await initializeSession();
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <SessionProvider initial={initial}><AppShell /></SessionProvider>
  </BrowserRouter>,
);
