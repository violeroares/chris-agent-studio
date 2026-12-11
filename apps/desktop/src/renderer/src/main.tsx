import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyTheme } from './theme';
import './styles.css';
import './projected.css';
import './tools.css';

// Apply the default (light) theme before the first paint; the persisted
// preference arrives through the bridge and re-applies in App.
applyTheme('light');

const container = document.getElementById('root');
if (container === null) {
  throw new Error('root element not found');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
