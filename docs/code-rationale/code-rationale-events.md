# Rationale — src/events.ts

## [1] before: `let currentIdentity: string | null = null;`

Activation-anchored scheduler state. `currentIdentity` is the Active Soul
identity we are anchored to (null = none active); `count` is turns since the
anchor (0 = the activation turn); `intervalIndex`/`nextTurnAt` walk the beats.

## [2] before: `if (mode === "off" || soul.level < 3) {`

The Level-3 + content gate. Disabled, below Level 3, or with no
heartbeat content, the Soul is present (it still anchors the schedule)
but has nothing to send.

## [3] before: `intervalIndex = Math.min(intervalIndex + 1, intervals.length - 1);`

Advance to the next beat, CLAMPING the index at the last gap so the final
entry repeats forever: `full` ramps (6, 12, 18, 72) then holds at +108;
`lite` (one entry) repeats its single gap. Runs whether or not we actually
send, keeping the cadence ticking.

## [4] before: `const beatKey = `${result.identity}#${count}`;`

Module-level dedup: if a sibling closure already serviced this exact
activation-anchored beat, skip the send. Keyed on identity + count (not a
session-absolute turn), and recorded only AFTER an actual send.

## [5] before: `pi.sendMessage({`

No deliverAs option: when the agent is idle (not streaming), this appends
immediately to agent.state.messages and persists to the session, rather
than queueing in _pendingNextTurnMessages to be flushed on the next user
message. Wrap in XML tags so the LLM can distinguish this as an automatic
system reminder rather than a direct user message.
