// Higgsfield clay loops (assets/video, same files as the landing). Muted, looping, on a dark surface so the black
// background disappears. Shows the webp poster under reduce-motion and until the first frame is ready. On Android they are
// animated pictures, not videos.
import type React from 'react';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { CLIPS, type ClayName } from './clay-clips';

export type { ClayName };

// explicit size: on web the <video> otherwise keeps its intrinsic 960 px size despite inset 0
const FILL = { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' } as const;

/**
 * `blend` screens the loop onto the surface under it, so its black background vanishes on any dark card (not only on
 * pure black) instead of showing as a black square.
 */
export function ClayLoop({ still, ...p }: LoopProps & { /** The still only: a slide that isn't on screen. */ still?: boolean }) {
  return still || Platform.OS === 'android' ? <Pictured {...p} still={still} /> : <PlayingLoop {...p} />;
}

/** The clip as a picture: always on Android, where it moves by itself (see clay-clips.android.ts), and the still elsewhere. */
function Pictured({ name, size, width, height, cover, blend, style, still }: LoopProps & { still?: boolean }) {
  const [reduce, setReduce] = useState(false);
  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {}); }, []);
  const [clip, poster] = CLIPS[name], fit = cover ? 'cover' : 'contain';
  return (
    <View style={[{ width: width ?? size, height: height ?? size, backgroundColor: '#000', overflow: 'hidden' }, blend ? { mixBlendMode: 'screen' } : null, style]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={still || reduce ? poster : clip} placeholder={poster} placeholderContentFit={fit} style={FILL} contentFit={fit} />
    </View>
  );
}

type LoopProps = { name: ClayName; size?: number; width?: number | `${number}%`; height?: number; loop?: boolean; cover?: boolean; blend?: boolean; style?: StyleProp<ViewStyle> };
function PlayingLoop({ name, size, width, height, loop = true, cover, blend, style }: LoopProps) {
  const [video, poster] = CLIPS[name];
  const [reduce, setReduce] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {}); }, []);
  const el = useRef<React.ComponentRef<typeof View>>(null);
  const player = useVideoPlayer(video, (p) => { p.loop = loop; p.muted = true; });
  useEffect(() => {
    if (reduce) { player.pause(); return; }
    // expo-video's web player drops the promise from <video>.play(), so a loop that unmounts while starting (a swiped
    // onboarding page) throws an unhandled AbortError. On web, start the element ourselves and let that case go.
    const v = Platform.OS === 'web' ? (el.current as unknown as HTMLElement | null)?.querySelector?.('video') : null;
    if (v) v.play().catch(() => {}); else player.play();
    // web: ready once the player can play. iOS: the poster stays until onFirstFrameRender below.
    if (Platform.OS !== 'web') return;
    const sub = player.addListener('statusChange', ({ status }) => { if (status === 'readyToPlay') setReady(true); });
    return () => sub.remove();
  }, [player, reduce]);
  const box = { width: width ?? size, height: height ?? size };
  // react-native-web drops mixBlendMode from styles, so on web it is set on the DOM node
  useEffect(() => {
    if (Platform.OS !== 'web' || !blend) return;
    // react-native-web gives positioned views z-index 0, which makes each one its own stacking context: blending inside
    // a transparent wrapper would blend with nothing. Blend the outermost wrapper that holds only this loop instead.
    let node = el.current as unknown as HTMLElement | null;
    for (let i = 0; i < 3 && node?.parentElement && node.parentElement.childElementCount === 1 && getComputedStyle(node.parentElement).backgroundColor === 'rgba(0, 0, 0, 0)'; i++) node = node.parentElement;
    if (node?.style) node.style.mixBlendMode = 'screen';
  }, [blend]);
  return (
    <View ref={el} style={[box, { backgroundColor: '#000', overflow: 'hidden' }, blend ? { mixBlendMode: 'screen' } : null, style]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {!reduce ? <VideoView player={player} style={FILL} contentFit={cover ? 'cover' : 'contain'} nativeControls={false} onFirstFrameRender={() => setReady(true)} /> : null}
      {reduce || !ready ? <Image source={poster} style={FILL} contentFit={cover ? 'cover' : 'contain'} /> : null}
    </View>
  );
}
