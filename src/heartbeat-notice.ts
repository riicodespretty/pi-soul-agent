/** A message that the model reads and the user does not see. */
export interface HiddenMessage {
  readonly customType: string;
  readonly content: string;
  readonly display: false;
  readonly details?: unknown;
}

/** The hidden message with the heartbeat text of the active soul. */
export const heartbeatMessage = (heartbeatContent: string) =>
  ({
    customType: "soul-heartbeat-reminder",
    content: `<system-notice>\nSoul heartbeat grounding — active soul's HEARTBEAT.md:\n\n${heartbeatContent.trim()}\n</system-notice>`,
    display: false,
  }) satisfies HiddenMessage;
