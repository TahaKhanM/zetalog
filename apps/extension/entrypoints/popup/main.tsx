// The wordmark uses Archivo's variable width axis.
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/spline-sans/400.css';
import '@fontsource/spline-sans/500.css';
import '@fontsource/spline-sans/600.css';
import '@fontsource/azeret-mono/400.css';
import '@fontsource/azeret-mono/500.css';
import '@fontsource/azeret-mono/700.css';
import './style.css';

import { palette, typography } from '@zetalog/shared';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { applyInitialTheme } from '../../components/ThemeToggle.js';
import { App } from './App.js';

const root = document.documentElement.style;
root.setProperty('--zl-maroon', palette.maroon);
root.setProperty('--zl-red', palette.red);
root.setProperty('--zl-cream', palette.cream);
root.setProperty('--zl-navy', palette.navy);
root.setProperty('--zl-steel-blue', palette.steelBlue);
root.setProperty(
  '--zl-font-display',
  `'${typography.display.family} Variable', '${typography.display.family}', sans-serif`,
);
root.setProperty('--zl-font-body', `'${typography.body.family}', sans-serif`);
root.setProperty('--zl-font-mono', `'${typography.numeric.family}', monospace`);

async function renderPopup(): Promise<void> {
  await applyInitialTheme();
  const container = document.getElementById('root');
  if (container === null) throw new Error('popup root element missing');
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void renderPopup();
