import type { SessionEntry } from "@oh-my-pi/pi-coding-agent";
import { Deferred, Effect, Option, Schema as S } from "effect";
import type { Path } from "effect/Path";

import { FileSystemError, type SoulLoadError } from "./errors";
import { heartbeatMessage, type HiddenMessage } from "./heartbeat-notice";
import { SoulSpecLoader, type LoadedSoul } from "./loader";
import { ActiveSoulPersistence } from "./persistence";
import { buildSystemPrompt } from "./system-prompt";
import type { HeartbeatMode } from "./types";

/** The soul of a session, as it was when it was activated. */
export interface SessionSoul extends LoadedSoul {
  readonly level: number;
  readonly heartbeatMode: HeartbeatMode;
  /** The text that the model reads, in the system prompt or in a message. */
  readonly prompt: string;
}

type SoulError = FileSystemError | SoulLoadError;
type SoulEffect<A> = Effect.Effect<
  A,
  SoulError,
  ActiveSoulPersistence | SoulSpecLoader | Path
>;

/** The part of OMP's session manager that shows what the model has read. */
export interface SessionHistory {
  /** The entries from the first one to the newest. */
  getBranch(): readonly SessionEntry[];
}

export interface Turn {
  /** False for a turn that ends with an error. OMP then repeats the call. */
  readonly isAnswer: boolean;
  /** Whether the same run surely has another turn after this one. */
  readonly runGoesOn: boolean;
  /** The blocks of the system prompt that the model has now. */
  readonly systemPrompt: readonly string[];
}

/** The soul of one OMP session, and what the model knows about it. */
export interface SoulSession {
  /** The soul, or none. It begins as the saved default, which all callers read together once. */
  readonly current: SoulEffect<SessionSoul | undefined>;
  /** Loads a soul, and makes it the soul of the session and the saved default. */
  activate(name: string, level: number): SoulEffect<SessionSoul>;
  /** Leaves the session without a soul, and future sessions without a default. */
  readonly deactivate: SoulEffect<void>;
  /** Sets the heartbeat mode of the soul, also in the saved default. Fails without a soul. */
  setHeartbeatMode(mode: HeartbeatMode): SoulEffect<SessionSoul>;
  /** Returns the last block of the system prompt and the message that goes with the prompt. */
  startPrompt(
    history: SessionHistory
  ): SoulEffect<{ head?: string; message?: HiddenMessage }>;
  /** Counts the turn. Returns the message for the next call of the run. */
  endTurn(
    turn: Turn,
    history: SessionHistory
  ): Effect.Effect<HiddenMessage | undefined>;
  /** Restarts the heartbeats. Returns the message for the call that OMP is about to repeat. */
  compact(history: SessionHistory): Effect.Effect<HiddenMessage | undefined>;
  /** Begins a new conversation with the same soul. */
  clear(): void;
  /** Begins a new conversation, whose soul is the saved default again. */
  startConversation(): void;
}

interface Conversation {
  /** The soul text in the system prompt, if there is one. */
  head: {
    readonly prompt?: string;
    /** Whether the next prompt pins the current soul instead, unless a turn ends first. */
    isFree: boolean;
  };
  /** The turns since the activation turn or the last compaction. */
  turns: number;
  /** OMP can drop the result of a prompt, so an offered heartbeat counts as read when a turn ends. */
  beat: "none" | "due" | "offered";
  /** Whether the model has not answered the last prompt yet. */
  awaitsAnswer: boolean;
  /** The soul text of the message that OMP holds for the next call of the run. */
  queued?: { readonly prompt?: string };
}

// NOTE: the next turn is the activation turn, which counts 0.
const NEW_SCHEDULE = { turns: -1, beat: "none" } as const;
const COMPACTED_SCHEDULE = { turns: 0, beat: "none" } as const;

/** A conversation without a turn. Until its first prompt, OMP can still have the old `head`. */
const newConversation = (head?: Conversation["head"]): Conversation => ({
  ...NEW_SCHEDULE,
  head: { ...head, isFree: true },
  awaitsAnswer: false,
});

const FULL_RAMP: readonly number[] = [6, 18, 36];

function isBeat(mode: HeartbeatMode, turns: number): boolean {
  if (turns < 1) return false;
  switch (mode) {
    case "off":
      return false;
    case "lite":
      return turns % 6 === 0;
    case "full":
      return FULL_RAMP.includes(turns) || turns % 108 === 0;
    default:
      return turns % mode === 0;
  }
}

// NOTE: the soul text stays outside of the tag, because OMP can cut a long text between two tags.
const soulMessage = ({ key, level, prompt }: SessionSoul): HiddenMessage => ({
  customType: "soulspec",
  content: `<system-notice>\nThe active soul has changed. The persona below replaces any persona given earlier, also the one in the system prompt.\n</system-notice>\n\n${prompt}`,
  display: false,
  details: { soul: key, level, prompt },
});

const NO_SOUL_MESSAGE: HiddenMessage = {
  customType: "soulspec-clear",
  content:
    "<system-notice>\nNo soul is active any more. Drop the earlier persona, also the one in the system prompt.\n</system-notice>",
  display: false,
};

const isSoulDetails = S.is(S.Struct({ prompt: S.String }));

/** The index of the first entry that OMP still sends to the model word for word. */
function firstReadableIndex(branch: readonly SessionEntry[]): number {
  const start =
    branch.findLastIndex(({ type }) => type === "reset_boundary") + 1;
  const compactionAt = branch.findLastIndex(
    ({ type }) => type === "compaction"
  );
  const compaction = branch[compactionAt];
  if (compactionAt < start || compaction.type !== "compaction") return start;

  const { firstKeptEntryId, providerReplayThroughEntryId, preserveData } =
    compaction;
  // NOTE: the compaction of OpenAI replaces the kept entries too.
  if (!preserveData?.openaiRemoteCompaction) {
    const keptAt = branch.findIndex(({ id }) => id === firstKeptEntryId);
    if (keptAt >= 0) return keptAt;
  }
  const replacedAt = branch.findIndex(
    ({ id }) => id === providerReplayThroughEntryId
  );
  return replacedAt < 0 ? compactionAt : replacedAt + 1;
}

/** Whether `prompt` is the soul text that the model read last. Undefined stands for no soul. */
function isLastRead(
  prompt: string | undefined,
  head: Conversation["head"],
  branch: readonly SessionEntry[]
): boolean {
  const first = firstReadableIndex(branch);
  for (let index = branch.length - 1; index >= first; index--) {
    const entry = branch[index];
    if (entry.type !== "custom_message") continue;
    if (entry.customType === "soulspec-clear") return !prompt;
    if (entry.customType !== "soulspec") continue;
    const { details, shakeRewriteAt } = entry;
    return (
      !shakeRewriteAt && isSoulDetails(details) && details.prompt === prompt
    );
  }
  return head.prompt === prompt;
}

/** The message that tells the model about a changed soul, if it last read another one. */
function changeMessage(
  { head, queued }: Conversation,
  soul: SessionSoul | undefined,
  history: SessionHistory
): HiddenMessage | undefined {
  const isKnown = queued
    ? queued.prompt === soul?.prompt
    : isLastRead(soul?.prompt, head, history.getBranch());
  if (isKnown) return undefined;
  return soul ? soulMessage(soul) : NO_SOUL_MESSAGE;
}

/** The heartbeat that waits for a message, if there is one. It becomes `next`. */
function takeBeat(
  conversation: Conversation,
  soul: SessionSoul | undefined,
  next: "none" | "offered"
): HiddenMessage | undefined {
  const heartbeatContent = soul?.manifest.heartbeatContent;
  if (conversation.beat === "none" || !heartbeatContent) return undefined;
  conversation.beat = next;
  return heartbeatMessage(heartbeatContent);
}

const loadSoul = (name: string, level: number, heartbeatMode: HeartbeatMode) =>
  SoulSpecLoader.use((loader) => loader.load(name, level)).pipe(
    Effect.map((soul): SessionSoul => ({
      ...soul,
      level,
      heartbeatMode,
      prompt: buildSystemPrompt(soul.manifest, level),
    }))
  );

const loadSavedSoul: SoulEffect<SessionSoul | undefined> = Effect.gen(
  function* () {
    const persistence = yield* ActiveSoulPersistence;
    const saved = yield* persistence.load();
    if (Option.isNone(saved)) return undefined;
    const { soul, level, heartbeatMode } = saved.value;
    return yield* loadSoul(soul, level, heartbeatMode);
  }
);

/** Makes the state of one session. Each extension instance needs its own. */
export function makeSoulSession(): SoulSession {
  type SoulRead = Deferred.Deferred<SessionSoul | undefined, SoulError>;

  /** Gives the soul. Unset until somebody needs it, and again after a failed read. */
  let soulRead: SoulRead | undefined;
  let conversation = newConversation();

  const current: SoulSession["current"] = Effect.suspend(() => {
    if (soulRead) return Deferred.await(soulRead);
    const read: SoulRead = Deferred.makeUnsafe();
    soulRead = read;
    return loadSavedSoul.pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          if (soulRead === read) soulRead = undefined;
        })
      ),
      Deferred.into(read),
      Effect.andThen(Deferred.await(read))
    );
  });

  /** Changes the soul, also for the callers that still wait for the saved default. */
  const change = (soul: SessionSoul | undefined) => {
    const pending = soulRead;
    soulRead = Deferred.makeUnsafe();
    Deferred.doneUnsafe(soulRead, Effect.succeed(soul));
    Object.assign(conversation, NEW_SCHEDULE);
    if (pending) Deferred.doneUnsafe(pending, Effect.succeed(soul));
  };

  const saveAndChange = (soul: SessionSoul) =>
    ActiveSoulPersistence.use((persistence) =>
      persistence.save(soul.key, soul.level, soul.heartbeatMode)
    ).pipe(
      Effect.map(() => {
        change(soul);
        return soul;
      })
    );

  /** Finds a message with the soul. Without a successful read there is none, and this reads no file. */
  const withKnownSoul = (
    use: (soul: SessionSoul | undefined) => HiddenMessage | undefined
  ): Effect.Effect<HiddenMessage | undefined> =>
    Effect.suspend(() =>
      soulRead
        ? Deferred.await(soulRead).pipe(
            Effect.map(use),
            Effect.orElseSucceed(() => undefined)
          )
        : Effect.succeed(undefined)
    );

  return {
    current,
    activate: (name, level) =>
      Effect.flatMap(loadSoul(name, level, "lite"), saveAndChange),
    deactivate: ActiveSoulPersistence.use((persistence) =>
      persistence.clear()
    ).pipe(Effect.map(() => change(undefined))),
    setHeartbeatMode: (heartbeatMode) =>
      Effect.flatMap(current, (soul) =>
        soul
          ? saveAndChange({ ...soul, heartbeatMode })
          : Effect.fail(
              new FileSystemError({
                message: "Failed to update heartbeat mode",
              })
            )
      ),

    startPrompt(history) {
      const target = conversation;
      return Effect.map(current, (soul) => {
        target.awaitsAnswer = true;
        if (target.head.isFree)
          target.head = { prompt: soul?.prompt, isFree: false };
        return {
          head: target.head.prompt,
          message:
            changeMessage(target, soul, history) ??
            takeBeat(target, soul, "offered"),
        };
      });
    },

    endTurn: ({ isAnswer, runGoesOn, systemPrompt }, history) =>
      Effect.suspend(() => {
        const target = conversation;
        const turns = ++target.turns;
        target.queued = undefined;
        const head = target.head.prompt;
        const hasHead =
          head && systemPrompt.some((block) => block.includes(head));
        target.head = { prompt: hasHead ? head : undefined, isFree: false };
        if (isAnswer) target.awaitsAnswer = false;
        if (target.beat === "offered") target.beat = "none";
        return withKnownSoul((soul) => {
          if (soul && isBeat(soul.heartbeatMode, turns)) target.beat = "due";
          if (!runGoesOn) return undefined;
          const change = changeMessage(target, soul, history);
          if (!change) return takeBeat(target, soul, "none");
          target.queued = { prompt: soul?.prompt };
          return change;
        });
      }),

    compact: (history) =>
      Effect.suspend(() => {
        const target = conversation;
        target.head.isFree = true;
        Object.assign(target, COMPACTED_SCHEDULE);
        return withKnownSoul((soul) => {
          if (!target.awaitsAnswer) return undefined;
          const branch = history.getBranch();
          const compactionAt = branch.findLastIndex(
            ({ type }) => type === "compaction"
          );
          // NOTE: a message that was not in the history before still goes with the prompt.
          const hadRead = isLastRead(
            soul?.prompt,
            target.head,
            branch.slice(0, compactionAt)
          );
          return hadRead ? changeMessage(target, soul, history) : undefined;
        });
      }),

    clear() {
      conversation = newConversation(conversation.head);
    },

    startConversation() {
      soulRead = undefined;
      conversation = newConversation(conversation.head);
    },
  };
}
