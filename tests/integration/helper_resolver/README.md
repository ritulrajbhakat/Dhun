# Rust helper <-> Python resolver integration test

Real processes, real HTTP over loopback: the **real `dhun-local-helper` binary** talks to the **unmodified
`resolver-service/app.py`** (copied byte-for-byte, hash recorded, wrapped only by a pass-through traffic recorder).

## Establishes
* the exact request the helper sends (fields, `Authorization: Bearer`, `Host`, canonical URL, `provider_video_id`)
* the resolver's identity check (match accepted, mismatch rejected, traversal rejected) and bearer-key / Host-header enforcement
* the helper fetching the resolver's loopback URL, ingesting the MP3, running analysis (BPM/key/duration) and creating one cache entry
  whose bytes equal the generated file
* resolver 502 / 422, undecodable audio, wrong key, non-YouTube URL and six malformed/hostile response shapes all end in `failed`
  with **no** cache entry and no partial files

## Does NOT establish
YouTube access, yt-dlp compatibility, real FFmpeg conversion, Windows behaviour, or deployment readiness. The generated MP3
(`support/make_audio.py`, 16 s, 120 BPM, LAME-encoded) replaces **only** the download step via the `support/yt_dlp` shim.
Malformed-response cases use `support/fault_resolver.py`, a labelled stub (the real resolver cannot emit those).

## Run
```
cargo build --manifest-path src-tauri/Cargo.toml --bin dhun-local-helper
pip install pytest httpx fastapi uvicorn          # plus `lame` on PATH
tests/integration/helper_resolver/run.sh           # prints commands + exit codes; also runs the provider-id sabotage check
```
`DHUN_HELPER_BIN` overrides the binary path. Evidence (logs, recorded traffic, junit) lands in `_artifacts/`.

## Known defect tracked here (strict xfail)
`test_failed_acquisitions_do_not_queue_placeholder_catalogue_metadata`: the intake worker calls Stage 6 unconditionally, so failed
acquisitions queue placeholder metadata once per retry. When fixed, the strict xfail will start failing - remove the marker then.
