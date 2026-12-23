// The level LASER is at on this device, for the Play tab's tile: read again each time the tab comes back into view.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { loadFight } from './save';

export function useFightLevel() {
  const [level, setLevel] = useState(1);
  useFocusEffect(useCallback(() => { let on = true; void loadFight().then((s) => { if (on) setLevel(s.level); }); return () => { on = false; }; }, []));
  return level;
}
