import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Fonts are bundled and served by SGAMMER itself — no request ever goes to a font CDN.
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';

import { handOffWalletReturn } from './lib/walletLink';

// A tab opened by a phone wallet app hands its answer to the tab the player came from and
// closes; only if it stays open does the app render here (lib/walletLink.ts).
void handOffWalletReturn().finally(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
});
