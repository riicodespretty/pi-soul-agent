# Rationale — src/types.ts

## [1] before: `export const HeartbeatModeSchema = S.Union(`

Heartbeat mode widens to off | lite | full | positive-integer N (ADR-0001):
a custom N fires every N turns from activation. Mode words decode first; a
positive whole number decodes via the Int+positive branch (rejects 0,
negative, fractional). Persisted with the Active Soul so a custom N round-trips.
