import { Context, Effect, Layer, Option, Schema as S } from "effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";

import { FileSystemError } from "./errors";
import { expandHome, readJsonFile } from "./services/soul-fs";
import { ActiveSoulSchema } from "./types";
import type { ActiveSoul, HeartbeatMode } from "./types";

const ACTIVE_SOUL_PATH = "~/.pi/agent/.active-soul.json";

/** Keeps the default soul of future sessions in a file: `save`, `load` and `clear`. */
export class ActiveSoulPersistence extends Context.Service<ActiveSoulPersistence>()(
  "app/ActiveSoulPersistence",
  {
    make: Effect.gen(function* make() {
      const fs = yield* FileSystem;

      const save = (
        soul: string,
        level: number,
        heartbeatMode: HeartbeatMode,
        origin: string
      ) =>
        Effect.gen(function* writeActiveSoul() {
          const path = yield* Path;
          const filePath = yield* expandHome(ACTIVE_SOUL_PATH);

          yield* Effect.ignore(
            fs.makeDirectory(path.dirname(filePath), { recursive: true })
          );

          const updatedAt = Date.now();

          const data: ActiveSoul = {
            soul,
            origin,
            level,
            updatedAt,
            heartbeatMode,
          };

          yield* fs.writeFileString(filePath, JSON.stringify(data, null, 2));
        }).pipe(
          Effect.mapError(
            (cause) =>
              new FileSystemError({
                message: "Failed to save active soul",
                cause,
              })
          )
        );

      const load = () =>
        Effect.gen(function* readActiveSoul() {
          const filePath = yield* expandHome(ACTIVE_SOUL_PATH);

          const exists = yield* fs.exists(filePath);

          if (!exists) {
            return Option.none();
          }

          const parsed = yield* readJsonFile(fs, filePath);

          return S.decodeUnknownOption(ActiveSoulSchema)(parsed);
        }).pipe(
          Effect.mapError(
            (cause) =>
              new FileSystemError({
                message: "Failed to load active soul",
                cause,
              })
          )
        );

      const clear = () =>
        Effect.gen(function* removeActiveSoul() {
          const filePath = yield* expandHome(ACTIVE_SOUL_PATH);

          yield* fs.remove(filePath, { force: true });
        }).pipe(
          Effect.mapError(
            (cause) =>
              new FileSystemError({
                message: "Failed to clear active soul",
                cause,
              })
          )
        );

      return { save, load, clear } as const;
    }),
  }
) {
  static readonly layer = Layer.effect(this, this.make);
}
