// Any address the app doesn't know: one line and one button.
import { router, type Href } from 'expo-router';
import { View } from 'react-native';
import { ClayLoop } from '@/ui/clay';
import { useLayout } from '@/ui/layout';
import { Big, BigBtn } from '@/ui/stage';
import { C, S } from '@/ui/tokens';

export default function NotFound() {
  const { desk } = useLayout();
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: S.gutter }}>
      <ClayLoop name="ko" size={desk ? 340 : 270} />
      <Big center>Wrong arena</Big>
      <View style={{ width: '100%', maxWidth: 320, marginTop: 24 }}><BigBtn title="Take me home" flex={false} onPress={() => router.replace('/' as Href)} /></View>
    </View>
  );
}
