import type { SessionEntry } from "@oh-my-pi/pi-coding-agent";
import { Deferred, Effect, Option, Schema as S } from "effect";
import type { Path } from "effect/Path";

import { FileSystemError } from "./errors";
import type { SoulLoadError } from "./errors";
import { heartbeatMessage } from "./heartbeat-notice";
import type { HiddenMessage } from "./heartbeat-notice";
import { SoulSpecLoader } from "./loader";
import type { LoadedSoul } from "./loader";
import { ActiveSoulPersistence } from "./persistence";
import { buildSystemPrompt } from "./system-prompt";
import { hasText } from "./types";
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
  readonly getBranch: () => readonly SessionEntry[];
}

/** What OMP tells about a turn that has just ended. */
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
  readonly activate: (name: string, level: number) => SoulEffect<SessionSoul>;
  /** Leaves the session without a soul, and future sessions without a default. */
  readonly deactivate: SoulEffect<void>;
  /** Sets the heartbeat mode of the soul, also in the saved default. Fails without a soul. */
  readonly setHeartbeatMode: (mode: HeartbeatMode) => SoulEffect<SessionSoul>;
  /** Returns the last block of the system prompt and the message that goes with the prompt. */
  readonly startPrompt: (
    history: SessionHistory
  ) => SoulEffect<{ head?: string; message?: HiddenMessage }>;
  /** Counts the turn. Returns the message for the next call of the run. */
  readonly endTurn: (
    turn: Turn,
    history: SessionHistory
  ) => Effect.Effect<HiddenMessage | undefined>;
  /** Restarts the heartbeats. Returns the message for the call that OMP is about to repeat. */
  readonly compact: (
    history: SessionHistory
  ) => Effect.Effect<HiddenMessage | undefined>;
  /** Begins a new conversation with the same soul. */
  readonly clear: () => void;
  /** Begins a new conversation, whose soul is the saved default again. */
  readonly startConversation: () => void;
}

type SoulRead = Deferred.Deferred<SessionSoul | undefined, SoulError>;

interface KnownSoul {
  readonly read?: SoulRead;
}

interface Conversation {
  head: { readonly prompt?: string; isFree: boolean };
  turns: number;
  beat: "none" | "due" | "offered";
  awaitsAnswer: boolean;
  queued?: { readonly prompt?: string };
}

const NEW_SCHEDULE = { turns: -1, beat: "none" } as const;
const COMPACTED_SCHEDULE = { turns: 0, beat: "none" } as const;

const newConversation = (head?: Conversation["head"]) =>
  ({
    ...NEW_SCHEDULE,
    head: { ...head, isFree: true },
    awaitsAnswer: false,
  }) satisfies Conversation;

const FULL_RAMP = new Set([6, 18, 36]);

const isBeat = (mode: HeartbeatMode, turns: number) => {
  if (turns < 1) {
    return false;
  }

  switch (mode) {
    case "off": {
      return false;
    }

    case "lite": {
      return turns % 6 === 0;
    }

    case "full": {
      return FULL_RAMP.has(turns) || turns % 108 === 0;
    }

    default: {
      return turns % mode === 0;
    }
  }
};

const SOUL_NOTICE = "soulspec";
const NO_SOUL_NOTICE = "soulspec-clear";

const NO_SOUL_MESSAGE: HiddenMessage = {
  customType: NO_SOUL_NOTICE,
  content:
    "<system-notice>\nNo soul is active any more. Drop the earlier persona, also the one in the system prompt.\n</system-notice>",
  display: false,
};

const soulMessage = (soul: SessionSoul | undefined) =>
  soul
    ? ({
        customType: SOUL_NOTICE,
        content: `<system-notice>\nThe active soul has changed. The persona below replaces any persona given earlier, also the one in the system prompt.\n</system-notice>\n\n${soul.prompt}`,
        display: false,
        details: { soul: soul.key, level: soul.level, prompt: soul.prompt },
      } satisfies HiddenMessage)
    : NO_SOUL_MESSAGE;

const isSoulDetails = S.is(S.Struct({ prompt: S.String }));

const lastCompactionIndex = (branch: readonly SessionEntry[]) =>
  branch.findLastIndex(({ type }) => type === "compaction");

const firstReadableIndex = (branch: readonly SessionEntry[]) => {
  const start =
    branch.findLastIndex(({ type }) => type === "reset_boundary") + 1;

  const compactionAt = lastCompactionIndex(branch);

  const compaction = branch[compactionAt];

  if (compactionAt < start || compaction.type !== "compaction") {
    return start;
  }

  const { firstKeptEntryId, providerReplayThroughEntryId, preserveData } =
    compaction;

  const hasReplacedEntries = Boolean(preserveData?.openaiRemoteCompaction);

  if (!hasReplacedEntries) {
    const keptAt = branch.findIndex(({ id }) => id === firstKeptEntryId);

    if (keptAt !== -1) {
      return keptAt;
    }
  }

  const replacedAt = branch.findIndex(
    ({ id }) => id === providerReplayThroughEntryId
  );

  return replacedAt === -1 ? compactionAt : replacedAt + 1;
};

const isLastRead = (
  prompt: string | undefined,
  head: Conversation["head"],
  branch: readonly SessionEntry[]
) => {
  const noticeAt = branch.findLastIndex(
    (entry) =>
      entry.type === "custom_message" &&
      (entry.customType === SOUL_NOTICE || entry.customType === NO_SOUL_NOTICE)
  );

  const notice = branch[noticeAt];

  if (
    noticeAt < firstReadableIndex(branch) ||
    notice.type !== "custom_message"
  ) {
    return head.prompt === prompt;
  }

  if (notice.customType === NO_SOUL_NOTICE) {
    return !hasText(prompt);
  }

  const { details, shakeRewriteAt = 0 } = notice;

  return (
    shakeRewriteAt === 0 && isSoulDetails(details) && details.prompt === prompt
  );
};

const changeMessage = (
  { head, queued }: Conversation,
  soul: SessionSoul | undefined,
  history: SessionHistory
) => {
  const isKnown = queued
    ? queued.prompt === soul?.prompt
    : isLastRead(soul?.prompt, head, history.getBranch());

  return isKnown ? undefined : soulMessage(soul);
};

const takeBeat = (
  conversation: Conversation,
  soul: SessionSoul | undefined,
  next: "none" | "offered"
) => {
  const heartbeatContent = soul?.manifest.heartbeatContent;

  const isTaken = conversation.beat !== "none" && hasText(heartbeatContent);

  if (isTaken) {
    conversation.beat = next;
  }

  return isTaken ? heartbeatMessage(heartbeatContent) : undefined;
};

const recordTurn = (
  conversation: Conversation,
  { isAnswer, systemPrompt }: Turn
) => {
  const { prompt } = conversation.head;

  const hasHead =
    hasText(prompt) && systemPrompt.some((block) => block.includes(prompt));

  conversation.turns += 1;
  delete conversation.queued;
  conversation.head = { prompt: hasHead ? prompt : undefined, isFree: false };

  if (isAnswer) {
    conversation.awaitsAnswer = false;
  }

  if (conversation.beat === "offered") {
    conversation.beat = "none";
  }
};

const messageAfterTurn = (
  conversation: Conversation,
  soul: SessionSoul | undefined,
  history: SessionHistory
) => {
  const changed = changeMessage(conversation, soul, history);

  if (changed) {
    conversation.queued = { prompt: soul?.prompt };
  }

  return changed ?? takeBeat(conversation, soul, "none");
};

const messageAfterCompaction = (
  conversation: Conversation,
  soul: SessionSoul | undefined,
  history: SessionHistory
) => {
  const branch = history.getBranch();
  const compactionAt = lastCompactionIndex(branch);

  const hadRead = isLastRead(
    soul?.prompt,
    conversation.head,
    branch.slice(0, compactionAt)
  );

  return hadRead ? changeMessage(conversation, soul, history) : undefined;
};

const toSessionSoul = (
  soul: LoadedSoul,
  level: number,
  heartbeatMode: HeartbeatMode
) =>
  ({
    ...soul,
    level,
    heartbeatMode,
    prompt: buildSystemPrompt(soul.manifest, level),
  }) satisfies SessionSoul;

const loadSavedSoul: SoulEffect<SessionSoul | undefined> = Effect.gen(
  function* readSavedSoul() {
    const persistence = yield* ActiveSoulPersistence;
    const loader = yield* SoulSpecLoader;
    const saved = yield* persistence.load();

    return Option.isNone(saved)
      ? undefined
      : toSessionSoul(
          yield* loader.loadSaved(
            saved.value.soul,
            saved.value.level,
            saved.value.origin
          ),
          saved.value.level,
          saved.value.heartbeatMode
        );
  }
);

/** Makes the state of one session. Each extension instance needs its own. */
export const makeSoulSession = () => {
  let known: KnownSoul = {};
  let conversation: Conversation = newConversation();

  const current: SoulSession["current"] = Effect.suspend(() => {
    if (known.read) {
      return Deferred.await(known.read);
    }

    const read: SoulRead = Deferred.makeUnsafe();
    known = { read };

    return loadSavedSoul.pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          if (known.read === read) {
            known = {};
          }
        })
      ),
      Deferred.into(read),
      Effect.andThen(Deferred.await(read))
    );
  });

  const change = (soul: SessionSoul | undefined) => {
    const pending = known.read;
    const read: SoulRead = Deferred.makeUnsafe();
    Deferred.doneUnsafe(read, Effect.succeed(soul));
    known = { read };
    Object.assign(conversation, NEW_SCHEDULE);

    if (pending) {
      Deferred.doneUnsafe(pending, Effect.succeed(soul));
    }
  };

  const saveAndChange = (soul: SessionSoul) =>
    ActiveSoulPersistence.use((persistence) =>
      persistence.save(soul.key, soul.level, soul.heartbeatMode, soul.path)
    ).pipe(
      Effect.map(() => {
        change(soul);

        return soul;
      })
    );

  const withKnownSoul = (
    use: (soul: SessionSoul | undefined) => HiddenMessage | undefined
  ) =>
    Effect.suspend(() =>
      known.read
        ? Deferred.await(known.read).pipe(
            Effect.map(use),
            Effect.option,
            Effect.map(Option.getOrUndefined)
          )
        : Effect.undefined
    );

  const session: SoulSession = {
    current,
    activate: (name, level) =>
      SoulSpecLoader.use((loader) => loader.load(name, level)).pipe(
        Effect.map((soul) => toSessionSoul(soul, level, "lite")),
        Effect.flatMap(saveAndChange)
      ),
    deactivate: Effect.gen(function* clearAndChange() {
      const persistence = yield* ActiveSoulPersistence;
      yield* persistence.clear();
      change(undefined);
    }),
    setHeartbeatMode: (heartbeatMode) =>
      current.pipe(
        Effect.flatMap((soul) =>
          soul
            ? saveAndChange({ ...soul, heartbeatMode })
            : Effect.fail(
                new FileSystemError({
                  message: "Failed to update heartbeat mode",
                })
              )
        )
      ),

    startPrompt: (history) => {
      const target = conversation;

      return current.pipe(
        Effect.map((soul) => {
          target.awaitsAnswer = true;

          if (target.head.isFree) {
            target.head = { prompt: soul?.prompt, isFree: false };
          }

          return {
            head: target.head.prompt,
            message:
              changeMessage(target, soul, history) ??
              takeBeat(target, soul, "offered"),
          };
        })
      );
    },

    endTurn: (turn, history) =>
      Effect.suspend(() => {
        const target = conversation;
        recordTurn(target, turn);
        const { turns } = target;

        return withKnownSoul((soul) => {
          if (soul && isBeat(soul.heartbeatMode, turns)) {
            target.beat = "due";
          }

          return turn.runGoesOn
            ? messageAfterTurn(target, soul, history)
            : undefined;
        });
      }),

    compact: (history) =>
      Effect.suspend(() => {
        const target = conversation;
        target.head.isFree = true;
        Object.assign(target, COMPACTED_SCHEDULE);

        return withKnownSoul((soul) =>
          target.awaitsAnswer
            ? messageAfterCompaction(target, soul, history)
            : undefined
        );
      }),

    clear: () => {
      conversation = newConversation(conversation.head);
    },

    startConversation: () => {
      known = {};
      conversation = newConversation(conversation.head);
    },
  };

  return session;
};
