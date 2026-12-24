# Rationale — src/commands.ts

## [1] before: `const hbMatch = /^--heartbeat\s+(\S+)$/i.exec(trimmed);`

Heartbeat mode (--heartbeat off|lite|full|<positive integer N>).
Resolve mode WORDS first (they win over integer parsing), then attempt a
positive-integer parse. Reject 0, negative, fractional, and non-numeric with
a clear message (NOT clamped, unlike --level); warn but ACCEPT values > 1000.

## [2] before: `const active = yield* persistence.load();`

Re-read the active soul to determine its effective level: heartbeat
content only loads at Level 3, so a cadence set below Level 3 persists
but cannot fire until the soul is loaded at Level 3.

## [3] before: `const settingMsg =`

Path-aware, honest timing: off disables; a sub-Level-3 cadence already
got its needs-L3 notice just above (so no next-turn claim here); an
active Level-3 cadence re-anchors and takes effect on the next turn.
