// The live price line across the arena's sky, in a browser. Phones draw it on the GPU: chart-line.native.tsx.
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';

/** `d` is the line as an SVG path; it starts at x = `from` and ends at (x, y), where the dot sits. */
export type LineProps = { w: number; h: number; d: string; from: number; x: number; y: number; color: string };
export function ChartLine({ w, h, d, from, x, y, color }: LineProps) {
  return (
    <Svg width={w} height={h}>
      <Defs><LinearGradient id="tape" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={color} stopOpacity={0.2} /><Stop offset="1" stopColor={color} stopOpacity={0} /></LinearGradient></Defs>
      <Path d={`${d}L${x},${h}L${from},${h}Z`} fill="url(#tape)" />
      <Path d={d} stroke={color} strokeWidth={4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={x} cy={y} r={8} fill={color} stroke="#000" strokeWidth={3} />
    </Svg>
  );
}
