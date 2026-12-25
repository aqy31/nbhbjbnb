import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ProjectStoreProvider } from './state/projectStore';
import './styles/studio.css';

// Prevent iPad Safari double-tap zoom and unwanted browser pinch-gesture zoom
let lastTouchEnd = 0;
document.addEventListener(
  'touchend',
  (e) => {
    const now = Date.now();
    if (now - lastTouchEnd <= 320) {
      e.preventDefault();
    }
    lastTouchEnd = now;
  },
  { passive: false },
);
document.addEventListener(
  'gesturestart',
  (e) => {
    e.preventDefault();
  },
  { passive: false },
);
document.addEventListener(
  'gesturechange',
  (e) => {
    e.preventDefault();
  },
  { passive: false },
);

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('تعذر العثور على عنصر الجذر #root في الصفحة.');
}

createRoot(rootEl).render(
  <StrictMode>
    <ProjectStoreProvider>
      <App />
    </ProjectStoreProvider>
  </StrictMode>,
);
