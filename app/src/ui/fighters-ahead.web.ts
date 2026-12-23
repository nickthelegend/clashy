// The fighters are 2.3 MB of pictures. A browser that starts on them at Go shows an empty arena for the first seconds of a
// round on a slow phone, so they're fetched while the player is still choosing: once per visit, after the screen's own
// pictures, at low priority.
import { Asset } from 'expo-asset';
import { useEffect } from 'react';
import { ARENA } from './arena-stage';
import { POSES, SPRITES } from './sprite';

let asked = false;
export function useFightersAhead() {
  useEffect(() => {
    if (asked) return;
    const h = setTimeout(() => {
      asked = true;
      for (const src of [innerWidth < 600 ? ARENA.phone.src : ARENA.wide.src, ...[...POSES.bo, ...POSES.laser].map((n) => SPRITES[n])]) {
        const i = new window.Image(); i.fetchPriority = 'low'; i.src = Asset.fromModule(src).uri;
      }
    }, 900);
    return () => clearTimeout(h);
  }, []);
}
