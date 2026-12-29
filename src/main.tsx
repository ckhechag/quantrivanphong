import { createRoot } from 'react-dom/client';
import { initDesktopBridge } from './services/desktopBridge';
import App from './App.tsx';
import './index.css';

initDesktopBridge();

createRoot(document.getElementById('root')!).render(<App />);
