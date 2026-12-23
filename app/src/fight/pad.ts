// Which button every finger is on. Android reports each extra finger to the view the first one touched, so two thumbs on two
// buttons look like two on the first. The controls therefore take all the fingers and sort them out by where they are.
export type Box = { x: number; y: number; w: number; h: number };
export type Finger = { id: string | number; x: number; y: number };
export type Grip = { id: string | number; d: 1 | -1 };

export const inside = (f: Finger, b: Box, slack = 0) => f.x >= b.x - slack && f.x <= b.x + b.w + slack && f.y >= b.y - slack && f.y <= b.y + b.h + slack;

/** The sides held after this event, oldest first: the last one counts. A finger takes hold by landing on the pad and keeps it,
 *  even if the thumb slips off the edge, until it lifts. Sliding across to the other button is a new grip. */
export function grips(was: Grip[], fingers: Finger[], pad: Box): Grip[] {
  const at = (f: Finger): 1 | -1 => (f.x < pad.x + pad.w / 2 ? 1 : -1);
  const out = was.filter((g) => fingers.some((f) => f.id === g.id && at(f) === g.d));
  for (const f of fingers) if (!out.some((g) => g.id === f.id) && (was.some((g) => g.id === f.id) || inside(f, pad, 6))) out.push({ id: f.id, d: at(f) });
  return out;
}
