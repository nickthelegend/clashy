import { Linking, Pressable } from 'react-native';
import { Txt } from './kit';
import { C } from './tokens';

/** CoinGecko attribution, wherever its data shows. `source` names GeckoTerminal when the keyless proxy served pools. */
export function GeckoCredit({ source = 'CoinGecko' }: { source?: 'CoinGecko' | 'GeckoTerminal by CoinGecko' }) {
  const terminal = source === 'GeckoTerminal by CoinGecko';
  return <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(terminal ? 'https://www.geckoterminal.com/solana/pools' : 'https://www.coingecko.com/en/api')} hitSlop={6}>
    <Txt v="small" color={C.brandSoft}>{terminal ? 'Data: GeckoTerminal by CoinGecko' : 'Data: CoinGecko'}</Txt>
  </Pressable>;
}
