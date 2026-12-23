// A tile that turns over, drawn as a squash across its middle. The ready-made 3D flips start exactly edge-on (90° with perspective):
// a shape with no size, which closed the app on Android ("RenderThread, null pointer" in the system's own drawing code).
import { Easing, Keyframe } from 'react-native-reanimated';

const out = Easing.out(Easing.quad);
/** Turns round its upright middle, like a card. */
export const turnOver = (delay = 0, ms = 340) => new Keyframe({
  0: { opacity: 0, transform: [{ scaleX: 0.1 }] },
  15: { opacity: 1, transform: [{ scaleX: 0.35 }], easing: out },
  65: { opacity: 1, transform: [{ scaleX: 1.06 }], easing: out },
  100: { opacity: 1, transform: [{ scaleX: 1 }], easing: out },
}).duration(ms).delay(delay);
/** Turns over head first, like a switch. */
export const turnUp = (delay = 0, ms = 320) => new Keyframe({
  0: { opacity: 0, transform: [{ scaleY: 0.1 }] },
  15: { opacity: 1, transform: [{ scaleY: 0.35 }], easing: out },
  65: { opacity: 1, transform: [{ scaleY: 1.06 }], easing: out },
  100: { opacity: 1, transform: [{ scaleY: 1 }], easing: out },
}).duration(ms).delay(delay);
