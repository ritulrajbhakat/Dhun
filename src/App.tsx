import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useDhunStore } from './store/useDhunStore';
import { PartySetupScreen } from './components/setup/PartySetupScreen';
import { CinematicPreparationScreen } from './components/setup/CinematicPreparationScreen';
import { StageDisplayScreen } from './components/stage/StageDisplayScreen';

const LazyMixLabScreen = lazy(() => import('./components/mixlab/MixLabScreen'));

function hasMixLabQueryFlag(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hash === '#mix-lab' ||
    new URLSearchParams(window.location.search).get('mixlab') === '1'
  );
}

export const App: React.FC = () => {
  const { currentScreen, refreshAll } = useDhunStore();
  const [mixLabOpen, setMixLabOpen] = useState<boolean>(hasMixLabQueryFlag);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleOpenMixLab = () => setMixLabOpen(true);
  const handleExitMixLab = () => {
    setMixLabOpen(false);
    if (typeof window !== 'undefined' && window.location.hash === '#mix-lab') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-black select-none font-sans">
      {mixLabOpen ? (
        <Suspense
          fallback={
            <div className="h-screen w-screen flex items-center justify-center bg-[#07090F] text-cyan-300 text-sm font-mono">
              Loading Calibration Mix Lab...
            </div>
          }
        >
          <LazyMixLabScreen onExit={handleExitMixLab} />
        </Suspense>
      ) : (
        <>
          {currentScreen === 'setup' && <PartySetupScreen onOpenMixLab={handleOpenMixLab} />}
          {currentScreen === 'prep' && <CinematicPreparationScreen />}
          {currentScreen === 'live' && <StageDisplayScreen />}
        </>
      )}
    </div>
  );
};
