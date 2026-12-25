import fs from "node:fs";

import { describe, it, expect } from "@effect/vitest";
import { onTestFinished, vi } from "vitest";

import piSoulAgent from "../.pi/extensions/soul";
import { createFakeHost } from "./fake-host.test-utils";
import { stubFolders } from "./folders.test-utils";

const ACTIVE_SOUL = "~/.pi/agent/.active-soul.json";
const MANIFEST = "~/.openclaw/souls/clawsouls/zen/soul.json";
const zen = {
  [MANIFEST]:
    '{ "displayName": "Zen", "files": { "soul": "SOUL.md", "identity": "IDENTITY.md", "heartbeat": "HEARTBEAT.md" } }',
  "~/.openclaw/souls/clawsouls/zen/SOUL.md": "Be brief.",
  "~/.openclaw/souls/clawsouls/zen/IDENTITY.md": "I am Zen.",
  "~/.openclaw/souls/clawsouls/zen/HEARTBEAT.md": "Breathe.",
};
const zenIsSaved = {
  ...zen,
  [ACTIVE_SOUL]: '{ "soul": "zen", "level": 2, "updatedAt": 1 }',
};
const zenBeatsEveryTurn = {
  ...zen,
  [ACTIVE_SOUL]:
    '{ "soul": "zen", "level": 3, "updatedAt": 1, "heartbeatMode": 1 }',
};
const coder = {
  "souls/coder/soul.json": '{ "files": { "soul": "SOUL.md" } }',
  "souls/coder/SOUL.md": "Write code.",
};
const zenPrompt = "\n\n── Personality\n\nBe brief.\n\n── Identity\n\nI am Zen.";
const coderPrompt = "\n\n── Personality\n\nWrite code.";

/** A session with the extension, over new folders that hold only `files`. */
const startHost = (files: Record<string, string>) => {
  const at = stubFolders(files);
  const host = createFakeHost();
  piSoulAgent(host.pi);
  return { at, host };
};

const turnWith = (
  toolResults: { toolName: string; isError: boolean }[],
  stopReason = "stop"
) => ({
  turnIndex: 0,
  message: { role: "assistant", stopReason },
  toolResults,
});
const toolTurn = turnWith([{ toolName: "read", isError: false }]);
const lastTurn = turnWith([]);

const heartbeat = {
  customType: "soul-heartbeat-reminder",
  content:
    "<system-notice>\nSoul heartbeat grounding — active soul's HEARTBEAT.md:\n\nBreathe.\n</system-notice>",
  display: false,
};
const coderMessage = expect.objectContaining({
  customType: "soulspec",
  details: { soul: "coder", level: 2, prompt: coderPrompt },
});

/**
 * Runs `turns` turns that call a tool. Before a turn it runs the `/soul` commands that `commands`
 * has for its number. Returns the heartbeats, and the turns that sent them.
 */
async function drive(turns: number, commands: Record<number, string[]>) {
  const { host } = startHost(zen);
  const firedAt: number[] = [];
  const heartbeats = [];
  for (let turn = 1; turn <= turns; turn++) {
    for (const args of commands[turn] ?? []) await host.run("soul", args);
    const { length } = host.sent;
    await host.emit("turn_end", toolTurn);
    for (const { message } of host.sent.slice(length)) {
      if (message.customType !== "soul-heartbeat-reminder") continue;
      firedAt.push(turn);
      heartbeats.push(message);
    }
  }
  return { firedAt, sent: heartbeats };
}

describe("heartbeats — activation-anchored scheduler", () => {
  it("fires lite exactly 6 turns AFTER a mid-session activation, not the activation turn", async () => {
    const { firedAt, sent } = await drive(15, { 7: ["zen --level 3"] });
    expect(firedAt).toEqual([13]);
    expect(sent).toEqual([heartbeat]);
  });

  it("still fires when a soul activates well past the old turn-6 wedge point (issue #1 cannot recur)", async () => {
    const { firedAt } = await drive(20, { 10: ["zen --level 3"] });
    expect(firedAt).toEqual([16]);
  });

  it("fires lite on cadence when active from the first turn (control)", async () => {
    // Active from turn 1: turn 1 is the activation anchor (count 0, no fire),
    // then a beat every 6 → turns 7 and 13.
    const { firedAt } = await drive(15, { 1: ["zen --level 3"] });
    expect(firedAt).toEqual([7, 13]);
  });

  it("fires full as a ramp-then-plateau anchored to activation (control)", async () => {
    const { firedAt } = await drive(217, {
      1: ["zen --level 3", "--heartbeat full"],
    });
    expect(firedAt).toEqual([7, 19, 37, 109, 217]);
    // Ramp gaps taper (12, 18, 72) then the schedule PLATEAUS: the 5th fire lands
    // a constant 108 turns after the 4th, and holds there thereafter.
    expect(firedAt[3] - firedAt[2]).toBe(72);
    expect(firedAt[4] - firedAt[3]).toBe(108);
  });

  it("re-anchors and restarts the schedule when the active-soul identity changes", async () => {
    const { firedAt } = await drive(15, {
      1: ["zen --level 3"],
      8: ["zen --level 3"],
    });
    expect(firedAt).toEqual([7, 14]);
  });

  it("fires a custom integer mode N every N turns from activation", async () => {
    const { firedAt, sent } = await drive(15, {
      1: ["zen --level 3", "--heartbeat 4"],
    });
    expect(firedAt).toEqual([5, 9, 13]);
    expect(sent).toEqual([heartbeat, heartbeat, heartbeat]);
  });
  it("anchors a custom integer mode to a mid-session activation", async () => {
    // Custom N=3 activates at turn 5. The activation turn (5) is count 0 and does
    // NOT fire; the schedule restarts and beats land every 3 → turns 8, 11, 14.
    const { firedAt } = await drive(15, {
      5: ["zen --level 3", "--heartbeat 3"],
    });
    expect(firedAt).toEqual([8, 11, 14]);
  });

  it("sends the same beat in two sessions of one process, also after a compaction in one of them", async () => {
    const { host: one } = startHost(zenBeatsEveryTurn);
    const two = createFakeHost();
    piSoulAgent(two.pi);
    const beats = [one, two].map(({ sent }) => sent);
    for (const host of [one, two]) {
      await host.prompt();
      await host.emit("turn_end", toolTurn);
      await host.emit("turn_end", toolTurn);
    }
    expect(beats.map(({ length }) => length)).toEqual([1, 1]);

    one.branch.addCompaction();
    await one.emit("session_compact");
    for (const host of [one, two]) await host.emit("turn_end", toolTurn);

    expect(beats.map(({ length }) => length)).toEqual([2, 2]);
  });
});

describe("the start of a session", () => {
  const autoLoaded = { message: "Soul auto-loaded: Zen", level: "info" };

  it("shows that the saved soul is loaded when a session starts, and logs nothing about missing folders", async () => {
    const { host } = startHost(zenIsSaved);

    await host.emit("session_start");

    expect(host.notices).toEqual([autoLoaded]);
    expect(host.logger.warn).not.toHaveBeenCalled();
  });

  it("shows it again for a new session, after OMP has emptied the screen, and not on resume or fork", async () => {
    const { host } = startHost(zenIsSaved);
    await host.emit("session_start");

    await host.emit("session_switch", { reason: "resume" });
    await host.emit("session_switch", { reason: "fork" });
    expect(host.notices).toEqual([autoLoaded]);

    await host.emit("session_switch", { reason: "new" });
    const noticesThatOmpWipes = host.notices.splice(0);
    expect(noticesThatOmpWipes).toEqual([autoLoaded]);
    await vi.waitFor(() => expect(host.notices).toEqual([autoLoaded]), 4_000);
  });

  it("counts the available souls when none is saved", async () => {
    const { host } = startHost({ ...zen, "souls/alpha/soul.json": "{}" });

    await host.emit("session_start");

    expect(host.notices).toEqual([
      {
        message: "Souls available (2). Use /soul <name> to activate one.",
        level: "info",
      },
    ]);
  });

  it("shows why the saved soul cannot be loaded", async () => {
    const { host } = startHost({ ...zenIsSaved, [MANIFEST]: "{ not json" });

    await host.emit("session_start");

    expect(host.notices).toEqual([
      {
        message: expect.stringMatching(
          /^Error in session_start: SoulLoadError: Failed to parse .*\/zen\/soul\.json: .*JSON/
        ),
        level: "error",
      },
    ]);
  });

  it("tells a user without souls how to add one, as information and not as an error", async () => {
    const { host } = startHost({});

    await host.emit("session_start");

    expect(host.notices).toEqual([
      {
        message:
          "No souls found. Create a souls/ directory with soul.json files.",
        level: "info",
      },
    ]);
  });

  it("loads the saved soul when a search folder cannot be read, and logs that to the host", async () => {
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    onTestFinished(() => consoleLog.mockRestore());
    const { host } = startHost({
      ...zenIsSaved,
      "~/.pi/agent/souls": "not a folder",
    });

    await host.emit("session_start");

    expect(host.notices).toEqual([autoLoaded]);
    expect(host.logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /Failed to read .*\/\.pi\/agent\/souls: BadResource/
      ),
      {}
    );
    expect(consoleLog).not.toHaveBeenCalled();
  });
});

describe("before_agent_start", () => {
  it("adds the soul as a block of its own after the blocks of the host", async () => {
    const { host } = startHost(zenIsSaved);
    const systemPrompt = ["You are a coding agent.", "Follow the rules."];

    const result = await host.prompt(systemPrompt);

    expect(result).toEqual({
      systemPrompt: ["You are a coding agent.", "Follow the rules.", zenPrompt],
    });
    expect(systemPrompt).toEqual([
      "You are a coding agent.",
      "Follow the rules.",
    ]);
  });

  it("leaves the system prompt alone without a soul", async () => {
    const { host } = startHost(zen);

    expect(await host.prompt(["A", "B"])).toBeUndefined();
    expect(host.notices).toEqual([]);
  });

  it("adds the same block after /soul, and the new soul as a message", async () => {
    const { host } = startHost({ ...zenIsSaved, ...coder });
    await host.prompt(["A"]);

    await host.run("soul", "coder");

    expect(await host.prompt(["B", "C"])).toEqual({
      systemPrompt: ["B", "C", zenPrompt],
      message: coderMessage,
    });
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", zenPrompt],
    });
  });

  it("returns only a message when the conversation began without a soul", async () => {
    const { host } = startHost(coder);
    await host.prompt();

    await host.run("soul", "coder");

    expect(await host.prompt()).toEqual({ message: coderMessage });
    expect(await host.prompt()).toBeUndefined();
  });

  it("answers a revive with nothing, and a later prompt still takes the current soul", async () => {
    const { host } = startHost({ ...zenIsSaved, ...coder });
    const revive = { reason: "revive", prompt: "", systemPrompt: ["A"] };

    expect(await host.emit("before_agent_start", revive)).toEqual([undefined]);
    await host.run("soul", "coder");

    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", coderPrompt],
    });
    expect(await host.emit("before_agent_start", revive)).toEqual([undefined]);
  });

  it("shows why the soul cannot be loaded, and adds it to the next prompt when it can", async () => {
    const { at, host } = startHost({ ...zenIsSaved, [MANIFEST]: "{ not json" });

    expect(await host.prompt(["A"])).toBeUndefined();
    expect(host.notices).toEqual([
      {
        message: expect.stringMatching(
          /^Error injecting soul prompt: SoulLoadError: Failed to parse .*\/zen\/soul\.json: .*JSON/
        ),
        level: "error",
      },
    ]);

    fs.writeFileSync(at(MANIFEST), zen[MANIFEST]);
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", zenPrompt],
    });
  });

  it("shows at the next prompt, and not on resume, that the soul cannot be loaded", async () => {
    const { host } = startHost({ ...zenIsSaved, [MANIFEST]: "{ not json" });

    await host.emit("session_switch", { reason: "resume" });
    expect(host.notices).toEqual([]);

    await host.prompt();
    expect(host.notices).toMatchObject([{ level: "error" }]);
  });

  it("keeps the block in a fork, and takes the current soul after /clear, /new or a resume", async () => {
    const { host } = startHost({ ...zenIsSaved, ...coder });
    await host.prompt(["A"]);
    await host.run("soul", "coder");

    await host.emit("session_switch", { reason: "fork" });
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", zenPrompt],
      message: coderMessage,
    });

    host.branch.add({ type: "reset_boundary" });
    await host.emit("session_clear");
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", coderPrompt],
    });

    await host.run("soul", "zen");
    await host.emit("session_switch", { reason: "new" });
    host.branch.entries.length = 0;
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", zenPrompt],
    });

    await host.run("soul", "coder");
    await host.emit("session_switch", { reason: "resume" });
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", coderPrompt],
    });
  });
});

describe("turn_end", () => {
  it("sends a heartbeat before the handler returns, because OMP does not wait for it", async () => {
    const { host } = startHost(zenBeatsEveryTurn);
    await host.prompt();
    await host.emit("turn_end", toolTurn);
    expect(host.sent).toEqual([]);

    const handled = host.emit("turn_end", toolTurn);

    expect(host.sent).toEqual([
      { message: heartbeat, options: { deliverAs: "aside" } },
    ]);
    await handled;
  });

  it("sends a changed soul after the running tool", async () => {
    const { host } = startHost({ ...zenIsSaved, ...coder });
    await host.prompt();
    await host.run("soul", "coder");
    expect(host.sent).toEqual([]);

    await host.emit("turn_end", toolTurn);
    await host.emit("turn_end", toolTurn);

    expect(host.sent).toEqual([
      { message: coderMessage, options: { deliverAs: "aside" } },
    ]);
  });

  it.each(["new", "resume"])(
    "sends the saved soul when OMP starts a run without a prompt after session_switch with %s",
    async (reason) => {
      const { host } = startHost({ ...zenIsSaved, ...coder });
      await host.run("soul", "coder");
      await host.emit("session_switch", { reason });

      await host.emit("turn_end", toolTurn);

      expect(host.sent).toEqual([
        { message: coderMessage, options: { deliverAs: "aside" } },
      ]);
    }
  );

  it.each<{
    end: string;
    toolResults: typeof toolTurn.toolResults;
    stopReason?: string;
  }>([
    { end: "without a tool call", toolResults: [] },
    {
      end: "with a successful yield",
      toolResults: [{ toolName: "yield", isError: false }],
    },
    {
      end: "with a yield next to another tool",
      toolResults: [
        { toolName: "read", isError: false },
        { toolName: "yield", isError: false },
      ],
    },
    {
      end: `as "error" after tools that Cursor ran itself`,
      toolResults: [{ toolName: "read", isError: false }],
      stopReason: "error",
    },
    ...["error", "aborted", "length"].map((stopReason) => ({
      end: `as "${stopReason}" in a tool call`,
      toolResults: [{ toolName: "read", isError: true }],
      stopReason,
    })),
  ])(
    "sends nothing when the answer ends $end, and the next prompt has the heartbeat",
    async ({ toolResults, stopReason }) => {
      const { host } = startHost(zenBeatsEveryTurn);
      await host.prompt();
      await host.emit("turn_end", toolTurn);

      await host.emit("turn_end", turnWith(toolResults, stopReason));

      expect(host.sent).toEqual([]);
      expect(await host.prompt()).toMatchObject({ message: heartbeat });
    }
  );

  it.each([
    { tool: "failed yield", result: { toolName: "yield", isError: true } },
    { tool: "failed bash", result: { toolName: "bash", isError: true } },
    {
      tool: "bash that goes on in the background",
      result: {
        toolName: "bash",
        isError: false,
        details: { async: { state: "running" } },
      },
    },
  ])(
    "holds the heartbeat back after a $tool, because OMP may have stopped the run",
    async ({ result }) => {
      const { host } = startHost(zenBeatsEveryTurn);
      await host.prompt();
      await host.emit("turn_end", toolTurn);
      const read = { toolName: "read", isError: false };

      await host.emit("turn_end", turnWith([read, result], "toolUse"));
      expect(host.sent).toEqual([]);

      await host.emit("turn_end", toolTurn);
      expect(host.sent).toEqual([
        { message: heartbeat, options: { deliverAs: "aside" } },
      ]);
    }
  );
});

describe("session_compact", () => {
  it("sends a changed soul again as a steer, only until the model has answered the prompt", async () => {
    const { host } = startHost({ ...zenIsSaved, ...coder });
    const steer = { message: coderMessage, options: { deliverAs: "steer" } };
    const compact = async () => {
      host.branch.addCompaction();
      await host.emit("session_compact");
    };
    await host.prompt();
    await host.emit("turn_end", lastTurn);
    await host.run("soul", "coder");
    expect(await host.prompt()).toMatchObject({ message: coderMessage });

    await compact();
    expect(host.sent).toEqual([steer]);
    await host.emit("turn_end", turnWith([], "error"));
    await compact();
    expect(host.sent).toEqual([steer, steer]);

    await host.emit("turn_end", lastTurn);
    await compact();
    expect(host.sent).toEqual([steer, steer]);
    expect(await host.prompt(["A"])).toEqual({
      systemPrompt: ["A", coderPrompt],
    });
  });
});
