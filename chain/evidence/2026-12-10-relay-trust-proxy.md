# Hosted relay: per-IP limits key on the real client (Dec 10, 2026)

**Before.** The hosted relay ran without `CLASHY_TRUST_PROXY` (`docker exec clashy-relay-1 printenv CLASHY_TRUST_PROXY`
printed nothing). Behind Coolify's Traefik, `clientIp()` (`chain/scripts/relay-guard.ts`) then returns the socket
peer, which is Traefik's container address for every request, so the 900-a-minute market-read limit, the new-wallet cap
and the per-IP rent share were one bucket for all players (judge 3, round 3, H2).

**Change.** `CLASHY_TRUST_PROXY: "1"` added to the relay in the live `/opt/hk/clashy/compose.vps.yml` (backup
`compose.vps.yml.pre-trustproxy`) and in `deploy/compose.vps.yml`. Only the relay was recreated, from the image it
already ran (`sha256:14701f14…`), with `docker compose -f compose.vps.yml up -d --no-deps --no-build relay` at about
05:00 UTC. `/health` answered 200 right after. Traefik (v3.7, no `forwardedHeaders` trust configured) drops any
client-sent `X-Forwarded-For` and sets the address it sees, and the relay reads the last hop, so a client can't pick
its own key.

**Check.** The market-read limiter counts any `GET /mkt…` path, so `GET /mkt-ipcheck` costs one read and answers a
small 404 (no upstream call).

```text
# 1,000 requests from the Mac through Traefik, 32 at a time, inside one minute
$ seq 1 1000 | xargs -P 32 -I{} curl -s -o /dev/null -w '%{http_code}\n' https://clashy-relay.201-18-198-162.sslip.io/mkt-ipcheck | sort | uniq -c
 899 404
 101 429          # the 900th read of this address in the minute and on (one read was spent a moment before)

# right after, the same URL from the Mac, then from the VPS's own public address through Traefik
$ curl -s -w ' %{http_code}\n' https://clashy-relay.201-18-198-162.sslip.io/mkt-ipcheck
{"error":"slow down: too many market reads","logs":[]} 429
$ ssh <vps> "curl -s -w ' %{http_code}\n' https://clashy-relay.201-18-198-162.sslip.io/mkt-ipcheck"
{"error":"not found"} 404
```

The Mac's address was limited while another address went through: the limits are per client again. (Earlier the
same 950-request burst from the VPS's address was limited after 900 while the Mac went through.) Before the change
both callers would have shared Traefik's address. The relay's `/health` doesn't yet report `trustProxy` or a count of
distinct addresses; that is a to-do in `chain/scripts/sponsor.ts`.

**What the hosted backend runs.** On the same day every service file in the running images was hashed and compared
with git: the 65 `chain/scripts/*.ts` files, the IDL and the social server's 5 `src/` files all match commit `2cede5a`
byte for byte (`6ecf589` on the nickthelegend mirror, same tree). So the hosted relay has `2cede5a`'s resend loop.
