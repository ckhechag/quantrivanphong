import { createRoot } from 'react-dom/client';
import { initDesktopBridge } from './services/desktopBridge';
import { registerPwa } from './utils/registerPwa';
import App from './App.tsx';
import './index.css';

initDesktopBridge();
registerPwa();

createRoot(document.getElementById('root')!).render(<App />);
