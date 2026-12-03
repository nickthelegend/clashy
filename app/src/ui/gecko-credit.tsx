import { Linking, Pressable } from 'react-native';
import { Txt } from './kit';
import { C } from './tokens';

export function GeckoCredit() {
  return <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://www.coingecko.com/en/api/')} hitSlop={6}>
    <Txt v="small" color={C.brandSoft}>Data by CoinGecko API</Txt>
  </Pressable>;
}
