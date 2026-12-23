// The live price line on a phone, drawn on the GPU. react-native-svg paints a full-size picture on Android's main thread for
// every change, and this line changes 30 times a second. Must look the same as chart-line.tsx.
import { Canvas, Circle, LinearGradient, Path, vec } from '@shopify/react-native-skia';
import type { LineProps } from './chart-line';

export function ChartLine({ w, h, d, from, x, y, color }: LineProps) {
  return (
    <Canvas style={{ width: w, height: h }}>
      <Path path={`${d}L${x},${h}L${from},${h}Z`}><LinearGradient start={vec(0, 0)} end={vec(0, h)} colors={[`${color}33`, `${color}00`]} /></Path>
      <Path path={d} style="stroke" strokeWidth={4} strokeCap="round" strokeJoin="round" color={color} />
      <Circle cx={x} cy={y} r={9.5} color="#000" />
      <Circle cx={x} cy={y} r={6.5} color={color} />
    </Canvas>
  );
}
