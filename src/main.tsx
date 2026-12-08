import React from 'react';
import ReactDOM from 'react-dom/client';
import { CssBaseline, ThemeProvider, createTheme } from '@mui/material';
import App from './App';
import { SURFACE } from './components/app/colours';
import { startAccount, wasSignedIn } from './services/account';
import { addressFromHash } from './game/addresses';
import { keepPrerendered } from './game/prerendered';
import './index.css';

// Old links keep the page after a # (/#/sql?topic=sql1-t1). Move them to the
// page's own address before the app reads it.
const moved = addressFromHash(window.location.hash);
if (moved) window.history.replaceState(null, '', moved);

// After a new deploy, a page left open asks for chunks that no longer exist.
// Reload once onto the new deploy; the time check stops a reload loop.
window.addEventListener('vite:preloadError', () => {
    if (!navigator.onLine) return;
    const key = 'aep:chunk-reload-at';
    try {
        if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 30_000) return;
        sessionStorage.setItem(key, String(Date.now()));
    } catch {
        return;
    }
    window.location.reload();
});

startAccount();

const theme = createTheme({
    palette: {
        mode: 'dark',
        primary: { main: '#2979ff' },
        secondary: { main: '#00e5ff' },
        background: { default: SURFACE.page, paper: SURFACE.paper },
        text: { primary: '#d7d2ce', secondary: '#b0bec5' },
    },
    typography: {
        fontFamily: '"Plus Jakarta Sans", "Inter", "Roboto", "Helvetica", "Arial", sans-serif',
        h1: { fontWeight: 700 },
        h2: { fontWeight: 600, fontSize: '2.5rem' },
        h3: { fontWeight: 600 },
        h4: { fontWeight: 600, fontSize: '1.75rem' },
        body1: { fontSize: '1.1rem', fontWeight: 400 },
    },
    components: {
        MuiButton: {
            styleOverrides: {
                root: { borderRadius: '8px', textTransform: 'none', fontWeight: 600 },
            },
        },
        MuiPaper: {
            styleOverrides: {
                root: { borderRadius: '12px', boxShadow: '0 4px 20px rgba(0,0,0,0.05)' },
            },
        },
    },
});

const root = document.getElementById('root')!;
// The page's own text, without the static top bar (the app draws its own). Not the
// front page's text for a learner who was signed in: their home is the dashboard.
const pageText = root.querySelector('.seo-page')?.outerHTML ?? '';
const memberHome = window.location.pathname === '/' && wasSignedIn();
keepPrerendered(window.location.pathname, moved || memberHome ? '' : pageText);

ReactDOM.createRoot(root).render(
    <React.StrictMode>
        <ThemeProvider theme={theme}>
            <CssBaseline />
            <App />
        </ThemeProvider>
    </React.StrictMode>,
);
