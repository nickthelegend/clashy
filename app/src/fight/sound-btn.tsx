// The one sound switch, as a button: on the fight and on every live round.
import { Sound as SoundIcon } from '@/ui/icons';
import { Press } from '@/ui/kit';
import { C } from '@/ui/tokens';
import { setMuted, useMuted } from './use-sfx';

export function SoundBtn() {
  const muted = useMuted();
  return <Press onPress={() => setMuted(!muted)} label={muted ? 'Sound on' : 'Sound off'} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center' }}><SoundIcon size={22} color={C.ink} off={muted} /></Press>;
}
