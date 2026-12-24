# Rationale — tests/events.test.ts

## [1] before: `type Handler = (event: unknown, ctx: unknown) => Promise<void> | void;`

The scheduler state (currentIdentity / count / nextTurnAt) lives in a closure
created inside registerHeartbeatReminderHandler and is reachable only through
the pi.on("turn_end", ...) callback — there is no exported pure unit. So we
drive the REAL handler: a fake `pi` records handlers and captures sendMessage,
and a fake `runtime` scripts runPromise's final result shape per turn. This
exercises the true closure/bug site.

Model under test (ADR-0001): every cadence is measured from the Activation
anchor, not session start. Each turn the handler reads the Active Soul
identity (soul + updatedAt); when it changes, the count resets to 0 (the
activation turn does NOT fire) and the schedule restarts. Nothing counts while
inactive, so a scheduled turn reached while inactive can no longer wedge the
session (issue #1 is structurally impossible, not merely patched).

The handler also consults a MODULE-LEVEL singleton (`_heartbeatCoordinator`)
that is not exported and cannot be reset from outside. We therefore reset the
module registry and re-import the handler for each test to get a fresh
coordinator. This is the sanctioned "module loading boundary" exception to the
static-import rule (the source intentionally exposes no reset seam).

## [2] before: `const mod = await import("../src/events");`

Test-case exception to the static-import rule (ts-no-dynamic-import): we need
a FRESH module instance per test to reset the module-level
_heartbeatCoordinator singleton, for which the source intentionally exposes
no reset seam. The specifier is a literal; the type comes from the static
`import type` above.

## [3] before: `const soul: SoulState = { soul: "zen", updatedAt: 100, level: 3, mode:`

No soul for turns 1–6 (browse), then a Level-3 lite soul activates at turn 7. The activation turn (7) is count 0 and does NOT fire; the first lite
beat lands 6 turns later at turn 13. (Session-absolute code fired at 12.)

## [4] before: `const soul: SoulState = { soul: "zen", updatedAt: 100, level: 3, mode:`

Activate at turn 10 — long after turn 6. In the session-absolute model a
turn 6 reached while inactive froze the schedule for the whole session;
here nothing counts until activation, so it fires 6 turns after → turn 16.

## [5] before: `const soul: SoulState = { soul: "zen", updatedAt: 100, level: 3, mode:`

full is a ramp-then-plateau (ADR-0001): the mala factors [6, 3, 2, 3] are
cumulative POSITIONS (prefix products) 6, 18, 36, 108 — NOT repeating gaps
— then a steady +108 pulse. Active from turn 1 (count 0 at turn 1, no
fire) → counts 6, 18, 36, 108, 216 → turns 7, 19, 37, 109, 217. The former
cyclic turns 10, 12, 15, 20… are gone.

## [6] before: `const x: SoulState = { soul: "zen", updatedAt: 100, level: 3, mode: "l`

Soul X (updatedAt 100) active from turn 1 → first beat at turn 7. At turn 8
the identity changes (bumped updatedAt = 200, as a level/heartbeat change
would do) → count resets to 0 at turn 8 (no fire) → next beat 6 turns later
at turn 14.

## [7] before: `const soul: SoulState = { soul: "zen", updatedAt: 100, level: 3, mode:`

Custom N=4, active from turn 1: turn 1 is the activation anchor (count 0,
no fire), then a beat every 4 → counts 4, 8, 12 → turns 5, 9, 13. A custom
integer degenerates to a single-gap list [N] that clamps immediately and
repeats forever, exactly like `lite`'s [6] with N substituted.

## [8] before: `const { firedAt, totalSends } = await driveSiblings(8);`

Two closures (jiti moduleCache:false) see the same active soul and reach
the same activation-anchored beat at turn 7. The coordinator lets exactly
one send through; keyed on identity+count, not a session-absolute turn.
