if (/Mac/.test(navigator.userAgent)) document.documentElement.classList.add("mac");
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './styles.css';
import { App } from './App.tsx';
import { initializeTheme } from './theme.ts';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmProvider } from '@/components/ConfirmProvider.tsx';

initializeTheme();

createRoot(document.getElementById('root')!).render(
  <TooltipProvider delayDuration={400}>
    <ReactFlowProvider>
      <ConfirmProvider>
        <App />
      </ConfirmProvider>
    </ReactFlowProvider>
  </TooltipProvider>,
);
