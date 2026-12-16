// MIT · Copyright (c) 2026 Nivesh Gajengi
// Gives the app's OkHttp client (used by fetch, so by @solana/web3.js) an HTTP/2 ping and connect/read timeouts.
// Why: Android 15 firewalls an app a few seconds after it leaves the foreground, and opening the wallet (Mobile Wallet
// Adapter) is enough. A connection cut that way stays "ESTABLISHED" on the phone with its send queue piling up, and
// OkHttp kept multiplexing every new devnet RPC request onto it, so round receipts failed with "failed to get recent
// blockhash" until the app was restarted. With a ping, OkHttp notices the dead connection within ~10 s, drops it and
// the next request opens a fresh one.
const { withMainApplication } = require('expo/config-plugins');

const IMPORTS = ['com.facebook.react.modules.network.OkHttpClientProvider', 'java.util.concurrent.TimeUnit'];
const MARK = '// clashy: okhttp liveness';
const SETUP = `    ${MARK}
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder(applicationContext)
        .pingInterval(5, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()
    }
`;

module.exports = function withOkHttpLiveness(config) {
  return withMainApplication(config, (cfg) => {
    if (cfg.modResults.language !== 'kt') throw new Error('with-okhttp-liveness: expected a Kotlin MainApplication.');
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;
    for (const imp of IMPORTS) {
      if (!src.includes(`import ${imp}\n`)) src = src.replace(/^(package .+\n)/m, `$1\nimport ${imp}\n`);
    }
    const anchor = '    loadReactNative(this)\n';
    if (!src.includes(anchor)) throw new Error('with-okhttp-liveness: loadReactNative(this) not found in MainApplication.kt.');
    src = src.replace(anchor, SETUP + anchor);
    cfg.modResults.contents = src;
    return cfg;
  });
};
