import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { ThemeProvider } from './lib/theme.tsx';

try {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      window.dispatchEvent(new CustomEvent('joy:sw-update', { detail: { updateSW } }));
    },
    onRegisterError() {
      // Ignore service worker registration failures in restricted environments
    },
  });
} catch {
  // Ignore service worker failures
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </ErrorBoundary>
);
