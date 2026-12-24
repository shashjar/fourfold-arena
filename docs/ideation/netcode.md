# Netcode notes (peer-to-peer, host = lobby creator)

Reference notes from the design phase. Items under "Unverified" must be checked against the real library before relying on them.

## Verdict
Sound for 2–8 trusted players, with five changes to the first sketch:

1. **One PeerJS connection per client, not two.** Each `peer.connect()` builds its own `RTCPeerConnection`, doubling ICE work and failure odds. Add the unreliable channel to the first connection instead. PeerJS's `reliable:false` is believed to set only `ordered:false`, leaving retransmits on.
2. **Add TURN where possible.** With 10–15% of pairs failing without a relay, a 7-client lobby fully connects well under half the time.
3. **Resolve hits against the victim's own history at the attacker's view time, with a host timeout.**
4. **Tick the host from a Web Worker when its tab is hidden**, and hand off hosting if it stays hidden.
5. **Binary state, JSON events; claim-first room IDs with an app prefix.**

## 1. Architecture and hit split
Attackers detect geometry, victims resolve their own defensive state, the host keeps score. Failure modes:

- **Latency:** confirmation takes RTT(attacker↔host) + RTT(victim↔host), 100–250 ms. Play impact effects and remove the projectile at once; show confirmed damage on the result event.
- **Disagreement:** the attacker sees the victim 150–250 ms late and the claim arrives later still, so resolving at "current time" hands defenders a free window and hits players the attacker saw blocking. Put `tView` in the claim (the origin timestamp of the victim sample being rendered); the victim keeps 500 ms of defensive-state and position history and resolves at `clamp(tView, now-400, now)` with ~80 ms parry grace.
- **Duplicates:** effect id `(casterId, castSeq, subIndex)`, claim key `(effectId, victimId, hitIndex)`. Only the effect's owner claims (host for bots); dedupe and cap hits per effect.
- **Silent or stale victim:** after 300 ms the host applies the hit unblocked; claims carry the victim's `spawnEpoch` so hits from a previous life are dropped.
- **Slow area hazards** (ground waves, zones) should be victim-detected.

Also put the resolved spawn transform and seed in each cast event, use closed-form trajectories so float differences cannot accumulate, and send the event at wind-up start with the release time stamped; a 60 m/s projectile otherwise pops 9 m at 150 ms age.

## 2. PeerJS
`peerjs` 1.5.5. `new Peer(id?, {host, port, path, secure, config, debug})` defaults to `0.peerjs.com:443`; `peer.connect(id, {label, metadata, serialization, reliable})`.

```ts
const conn = peer.connect(hostId, { reliable: true, serialization: 'raw' });
conn.on('open', () => {               // both ends
  const u = conn.peerConnection.createDataChannel('state',
    { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 });
  u.binaryType = 'arraybuffer';
});
```

- **Serialization:** `binary` (BinaryPack, default, chunks at 16,300 bytes), `binary-utf8`, `json`, `raw`. Use `raw` with your own codec; skip state sends when `u.bufferedAmount > 8192`.
- **ICE:** a custom `config` replaces the default, so list STUN yourself. Treat the public cloud as signalling only.
- **Broker:** no SLA. Open data channels survive a broker outage; only joins fail. Call `peer.reconnect()` on `disconnected`.
- **IDs** share one namespace across all apps, so prefix them (`ffa1-${room}`). `unavailable-id` means the ID is taken; `peer-unavailable` means the target is absent, fires on `peer`, and may arrive only after ~5 s. So claim first: if `new Peer(roomId)` opens you host; on `unavailable-id` join with a random ID. The broker becomes an atomic lock and quick play stops waiting per empty room.
- **Liveness:** `close` is unreliable on some browsers. Use heartbeats: 2 s silence warns, 6 s drops.

```ts
interface Transport {
  host(room: string): Promise<void>;   // rejects 'room-taken'
  join(room: string): Promise<void>;   // rejects 'no-host'
  send(to: number | 'all', ch: 'rel' | 'unrel', data: ArrayBuffer | string): void;
  on(ev: 'msg' | 'join' | 'leave', cb: Function): void;
}
```

Implement it for PeerJS, BroadcastChannel (multi-tab tests), and an in-memory loopback with seeded latency/jitter/loss (unit tests).

## 3. NAT traversal
Published figures disagree: 10–22% of sessions need a relay, mostly symmetric NAT and CGNAT. A host behind one breaks most of the lobby. A hosted TURN service with short-lived credentials is the real fix; until then list several public STUN servers and surface a clear "could not connect — try a different network or host" message.

## 4. Clock sync and interpolation
- **Sync:** NTP-style with `performance.now()`: `offset = hostNow + rtt/2 - t1`. Send 10 pings at 100 ms on join and keep the lowest-RTT sample; then 1 Hz into a 16-sample window. Step if error exceeds 100 ms, otherwise slew at ≤1%.
- **Buffer:** stamp each state with its origin host time and interpolate on that, which removes host-bundling jitter. Send at 30 Hz. Delay = `clamp(2×interval + 2×jitter, 80, 250)` ms. Correct by ±5% time dilation.
- **Limits:** extrapolate at most 120 ms, then hold. Snap when a teleport counter changes or the gap exceeds ~5 m.

## 5. Bandwidth
A binary player state is ~20–24 bytes: id u8, flags/anim/status, time u16, x/y/z u16 (1.2 cm steps), velocity 3×i8, yaw u16, pitch i8. A 7-player snapshot is ~150 bytes plus packet overhead. At 30 Hz the host uploads ~50 kB/s to 7 clients; each client uploads ~3.5 kB/s. JSON snapshots would be ~1.2 kB each and cross the SCTP fragmentation point, where one lost fragment loses the message. Use `DataView` for state, JSON for events.

## 6. Host migration
1. The host sends a reliable 1 Hz checkpoint: roster with `joinOrder`, scores, phase and clock, constructs, bots, `epoch`.
2. On `pagehide` it broadcasts `host-leaving` and calls `peer.destroy()`, freeing the ID.
3. On host loss each client waits `rank × 1.5 s`, then tries `new Peer('ffa1-' + room)`. Success means it hosts from the checkpoint at `epoch+1`; `unavailable-id` means connect as a client.
4. A crashed host's ID can linger, so after 10 s fall back to `ffa1-${room}-b`; joiners probe both.

The share link stays valid; migration needs the broker up.

## 7. Browser realities
- **Hidden tabs:** rAF stops and main-thread timers fall to 1 Hz. Tick from a Worker `setInterval` posting to the main thread.
- Hand off hosting after ~10 s hidden; never elect a mobile host.
- **Pointer lock:** needs a gesture, Esc always exits. Show "click to resume", zero inputs, keep simulating.
- **Interop:** `binaryType='arraybuffer'`; keep messages under 16 KiB.

## 8. Late join
The joiner sends `hello{proto, build, name}`; the host rejects mismatched protocol versions. It then sends `welcome` on the reliable channel: `you`, `epoch`, `hostTime`, `seed`, rules, phase, players (team, score, `spawnEpoch`, `joinOrder`), constructs with explicit transforms and hp, live effects to replay, and `eventSeq`. Ordering guarantees nothing is missed. The joiner runs the clock burst, sends `ready`, and is spawned. Split the welcome above 12 kB.

## 9. Anti-griefing (public rooms)
Per client on the host: speed clamp, a 10 events/s token bucket, rejection of non-finite or oversized messages, host kick. Joiners skip rooms that fail the handshake within 3 s, since well-known IDs can be squatted.

## 10. Test plan
1. Node: unit tests for codecs, interpolation and clock filter, then a soak of host plus 7 simulated clients over loopback, scripting duplicate-claim, victim-timeout and migration cases.
2. Playwright, several pages in one BrowserContext over BroadcastChannel: lobby, late join, kick, host leave.
3. Real WebRTC: pages plus the real broker or a local PeerServer with `iceServers: []`. Host candidates connect on one machine.

Not testable locally: NAT and TURN behaviour, public-broker limits, cross-browser and mobile interop, real tab throttling.

## Unverified
- `reliable:false` gives only `ordered:false` (check `conn.dataChannel.maxRetransmits`); the raw serializer name (`raw` vs `none`; a wrong name may silently fall back to BinaryPack); `peer-unavailable` timing.
- The cloud broker's stale-ID timeout and rate limits.
- Worker timers escaping the 1 Hz hidden-tab floor in current browsers.
- Headless Chromium may need `--allow-loopback-in-peer-connection` in a loopback-only container.
