import { Linking, Pressable, View } from 'react-native';
import { Txt } from './kit';

/** CoinGecko attribution, wherever its data shows. `source` names GeckoTerminal when the keyless proxy served pools. */
export function GeckoCredit({ source = 'CoinGecko' }: { source?: 'CoinGecko' | 'GeckoTerminal by CoinGecko' }) {
  const terminal = source === 'GeckoTerminal by CoinGecko';
  return <Pressable accessibilityRole="link" accessibilityLabel={terminal ? 'Data: GeckoTerminal by CoinGecko' : 'Data: CoinGecko'} onPress={() => void Linking.openURL(terminal ? 'https://www.geckoterminal.com/solana/pools' : 'https://www.coingecko.com/en/api')} hitSlop={6}
    style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: pressed ? '#1D2A1F' : 'rgba(140,198,63,0.10)' })}>
    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#8CC63F' }} />
    <Txt v="small" color="#C5E79A" style={{ fontSize: 12 }}>{terminal ? 'Data · GeckoTerminal by CoinGecko' : 'Data · CoinGecko'}</Txt>
  </Pressable>;
}
