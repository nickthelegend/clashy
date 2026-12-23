// Animations run on the phone's UI thread, and code there may only call functions marked 'worklet'. A browser has one thread
// and forgives a mistake; Android closes the app. The React Compiler can make the mistake on its own: it lifts a small inner
// function (`list.map((s) => ({ ...s }))`) out of the animated code. So this compiles every animated file the way the Android
// build does and checks what the UI-thread code calls.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..'), req = createRequire(join(APP, 'package.json'));
const babel = req('@babel/core') as { transformSync(code: string, o: object): { code: string } };
const PRESET = createRequire(req.resolve('expo/package.json')).resolve('babel-preset-expo');
const compile = (code: string, file: string) => babel.transformSync(code, {
  filename: file, cwd: APP, babelrc: false, configFile: false, presets: [PRESET],
  caller: { name: 'metro', bundler: 'metro', platform: 'android', engine: 'hermes', isDev: false, isServer: false, supportsReactCompiler: true, projectRoot: APP },
}).code;

/** Functions a compiled file declares that are not marked 'worklet'. */
function plainOf(out: string): Set<string> {
  const plain = new Set<string>();
  for (const m of out.matchAll(/(?:^|[;}\s])function (\w+)\(/g)) plain.add(m[1]!);
  for (const m of out.matchAll(/(?:var|let|const) (\w+)=(?:async )?(?:function\b(?! \w*Factory\()|\([^()]*\)=>|\w+=>)/g)) plain.add(m[1]!);
  for (const m of out.matchAll(/(\w+)\.__workletHash=/g)) plain.delete(m[1]!);           // the compiler wraps a worklet in a factory
  return plain;
}
const cache = new Map<string, Set<string>>();
/** Is `name`, as this source imports it from our own code, a function that is not a worklet? */
function importedPlain(src: string, file: string, name: string): boolean {
  for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'([^']+)'/g)) {
    const real = m[1]!.split(',').map((x) => x.trim().split(/\s+as\s+/)).find((x) => (x[1] ?? x[0]) === name)?.[0]; if (!real) continue;
    const base = m[2]!.startsWith('@/') ? join(APP, 'src', m[2]!.slice(2)) : m[2]!.startsWith('.') ? join(dirname(file), m[2]!) : null; if (!base) return false;
    const at = [base + '.ts', base + '.tsx', join(base, 'index.ts'), join(base, 'index.tsx')].find((f) => existsSync(f)); if (!at) return false;
    if (!cache.has(at)) cache.set(at, plainOf(compile(readFileSync(at, 'utf8'), at)));
    return cache.get(at)!.has(real);
  }
  return false;
}
/** Calls from UI-thread code to functions that aren't worklets, as "worklet -> function". */
export function wrongCalls(out: string, src = '', file = ''): string[] {
  const plain = plainOf(out), bad: string[] = [];
  for (const m of out.matchAll(/_init_data=\{code:"\(function (\w+)\(.*?const\[([^\]]*)\]=this\.__closure;(.*?)\}\)",location:/gs)) {
    for (const name of m[2]!.split(',')) if (new RegExp(`(?<![\\w.$])${name}\\(|\\.(?:map|filter|forEach|some|every|find|findIndex|flatMap|reduce|sort)\\(${name}\\b`).test(m[3]!) && (plain.has(name) || importedPlain(src, file, name))) bad.push(`${m[1]} -> ${name}`);
  }
  return bad;
}
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []);
const ANIMATED = /'worklet'|useAnimated(?:Style|Props|Reaction|ScrollHandler)|useDerivedValue|useFrameCallback|scheduleOnUI|runOnUI|\bGesture\./;

test('the check sees the fault that closed the Android app', () => {
  const src = (inner: string) => `import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
export function useIt(list) { const out = useSharedValue([]); useFrameCallback(() => { 'worklet'; out.set(list.get().map(${inner})); }); return out; }`;
  const at = join(APP, 'src/fight/parts.tsx');
  assert.equal(wrongCalls(compile(src('(s) => ({ ...s })'), at)).length, 1);
  const far = `import { fmtUsd } from '@/ui/tokens';\n${src('(s) => fmtUsd(s + out.get().length)')}`;     // a plain function from another file
  assert.equal(wrongCalls(compile(far, at), far, at).length, 1);
});
test('animated code never calls a function that lives on the other thread', () => {
  const found: string[] = []; let n = 0;
  for (const f of files(join(APP, 'src'))) { const code = readFileSync(f, 'utf8'); if (!ANIMATED.test(code)) continue; n++; for (const b of wrongCalls(compile(code, f), code, f)) found.push(`${f.slice(APP.length + 1)}: ${b}`); }
  assert.ok(n > 15, `only ${n} animated files found`);
  assert.deepEqual(found, []);
});
