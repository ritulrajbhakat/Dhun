# DHUN security notes

## Trust boundaries
| Surface | Who can reach it | Protection |
|---|---|---|
| Local Helper (`:47821`, binds `0.0.0.0`) | Same machine + LAN | App-level LAN/loopback IP gate, Host-header allowlist (DNS rebinding), **exact-origin CORS**, hashed host/guest tokens |
| Resolver (`127.0.0.1:8000`) | Any local process; web pages via DNS rebinding | YouTube-only URL allowlist, Host-header allowlist, optional `DHUN_RESOLVER_API_KEY` bearer key |
| Firestore `catalogue` | Anyone holding the public Web API key (anonymous auth) | Rules limit damage only; see below |

## Firestore: what rules can and cannot do
Anonymous sign-in is open to anyone with the Web API key, which ships to every helper install. Therefore:
* Client writes are capped at `analysis_version <= 50`; **51-100 is reserved for the Admin SDK** so poisoned docs can always be corrected. Do not raise the cap.
* `source_urls` accepts only canonical YouTube references.
* Rules cannot rate-limit. **Do before launch:** enable and *enforce* Firebase App Check; set budget and quota alerts; keep a script that re-asserts curated records with the Admin SDK at version 51+.
* Clients persist cloud analysis into local SQLite. Add plausibility checks (BPM range, beat-grid sanity versus local analysis) before trusting remote data.

## Operational checklist
- [ ] Enforce App Check on Firestore
- [ ] Budget alerts on the Firebase project
- [ ] Set `DHUN_RESOLVER_API_KEY` (helper must send it as `Authorization: Bearer ...`; not wired up yet)
- [ ] Code-sign the Windows installer (`release.yml` publishes on `v*` tags, only after CI passes, but does **not** sign yet)
- [ ] Run the real Rust helper against the real Python resolver end to end (only mocked resolvers are tested today)
- [ ] Decide whether the trusted loopback branch should be pinned to the resolver's exact origin/port/path (today it accepts any loopback port named in the resolver's response; a test relies on cross-port)

## Resolver limits
| Env var | Default | Purpose |
|---|---|---|
| `DHUN_RESOLVER_API_KEY` | unset | If set, `/resolve` requires `Authorization: Bearer <key>` |
| `DHUN_RESOLVER_MAX_CONCURRENT` | 2 | Max simultaneous downloads across all videos |
| `DHUN_RESOLVER_QUEUE_WAIT_SECONDS` | 120 | How long a request waits for a slot before HTTP 503 |
| `DHUN_RESOLVER_MAX_SECONDS` | 1200 | Reject videos longer than this (and live streams) |

## Known engine behaviour worth a product decision
When a track has **no** timing profile at all, the transition planner still schedules long (32-beat) blends; only an explicitly poor
beat grid or an exceeded exposure cap (default 180 s) forces a safe quick cut. Consider requiring evidence for long blends.
