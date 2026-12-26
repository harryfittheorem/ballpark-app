# Clubhouse release verification, 24 December 2026 (2:06 PM IST release)

Build `f3593751-aea9-41e9-885b-9a941fe86495`, successful 08:36:58 UTC, us-central1. Published commit `4bb72ef2` contains the Suite json read and the no-dispatch-on-read change. Checked about 08:38–08:50 UTC with temporary synthetic sessions (Plano-only owner, HQ), all revoked. Requests came from the workspace, not India. No load test or outreach.

|Check|Before (01:00 IST)|Now|n now|Status|
|---|---|---|---:|---|
|Signed-in pages and CRM APIs|18/18 200|27/27 200|27|Pass|
|Suite API, full response, median|3432 ms (n=2)|2283 ms (2064–2726)|3|Faster; no end-to-end target set|
|Suite snapshot median / p95|1241 / 1489 ms|656 / 983 ms|4|Over 300 ms|
|Contacts snapshot median|266 ms|257 ms|4|Under 500 ms|
|Sales snapshot median|308 ms|240 ms|5|Under 400 ms|
|Cold first response|7486, 8243 ms|1455, 1588 ms|2|Under 3000 ms|
|MCP `list_features`, median / max|384 / 622 ms|425 / 556 ms|4|Under 600 / 3000 ms|
|Hashed files, cookie held|private|12/12 public immutable|12|Pass; private without the host cookie|
|HQ monitoring|storage-unavailable|storage healthy; alert delivery untested|1|Storage pass|

Limits:
- Hourly rows cover the whole 08:00 UTC hour, including up to 37 minutes of the earlier release. The two cold samples are inferred to be from this build: it logged two boots (1002 and 954 ms) and there are two samples.
- MCP: the four timed calls returned 200; feature content was confirmed on a separate fifth call.
- Real browser vitals now arrive: LCP n=3 (CRM 4180 ms; owner median 2792, max 4160), TTFB n=4 (CRM 961; owner median 869, max 1689). Visitor location and cache state unknown.
- Owner-area database time had p95 5349 ms (n=3, summed over overlapping queries). Cause not investigated.
- The earlier 00:59 IST Suite reads ran on a build whose reads could dispatch due workflow runs. For Plano, 19:27–19:33 UTC shows no suite records created or updated, no outbox rows and no Google send attempts.
- Not verified: India browser speed, warm/cold usable time, streamed Ask answers.

## Closure

The owner asked to close this verification on 24 December 2026 with India browser speed, warm/cold usable time and streamed Ask answer time **unverified**. These are not passes. The Suite snapshot target (300 ms) was also not met.
