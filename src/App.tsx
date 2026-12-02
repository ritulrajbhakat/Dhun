import React, { useEffect } from 'react';
import { useDhunStore } from './store/useDhunStore';
import { PartySetupScreen } from './components/setup/PartySetupScreen';
import { CinematicPreparationScreen } from './components/setup/CinematicPreparationScreen';
import { StageDisplayScreen } from './components/stage/StageDisplayScreen';

export const App: React.FC = () => {
  const { currentScreen, refreshAll } = useDhunStore();

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  return (
    <div className="h-screen w-screen overflow-hidden bg-black select-none font-sans">
      {currentScreen === 'setup' && <PartySetupScreen />}
      {currentScreen === 'prep' && <CinematicPreparationScreen />}
      {currentScreen === 'live' && <StageDisplayScreen />}
    </div>
  );
};
