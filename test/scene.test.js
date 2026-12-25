import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "fs";
import {
  BACK, CORRIDOR_Y, DESK_X, ERRAND_READ_MS, HALL_W, LANE_Y, LEFT_PASS, LIBRARY, MIN_ROOM_W, PART_END, PART_W, BOARD_ROOM_W, ROOM_H, SEAT_W,
  TALK_DEDUP_MS, TALK_MS, TALK_TURN_MS, WALL_H, Office, agentModel, argvValue, bandOf, behaviorOf, clockHands, codexOverride,
  drawables, dropTarget, floorDrawables, floorPath, layoutFloor, lookOf, roomAt, talkLabel,
  modelFamily, modelLabel, parseCodexConfig, parseSkillFile, planPath, roomOf, roomsOf, sameSkill, shelfBooks, sortSkills, SHELF,
  FRONT_Y, GLASS, geometry, useTheme, seatName, readTheme, addTheme, themeList, pngSize, isNoiseDoc, plateText, openAgents,
  DOOR_HOLD_MS, DOOR_MS, DOOR_SLIDE, doorsMoving, WINDOW_FRAMES, IMAGES, SILENT_MS, withSilent, shownStatus,
  SCALE, NEW_ROOM_W, fitFloor, closeKeyOf, reopenKeyOf, overlayOpen, useLang, inLang, POSES, preloadImages,
  POP_MS, POP_RISE, CHEER_MS, MARKS, headMark, TINTS, popKind, cheering, lights, isDark,
} from "../mods/ai-office/scene.js";

// これまでのテストは、画面の文を日本語で確かめる（英語は test/text.test.js）
useLang("ja");

// テーマは、オフィスと同じく mods/ai-office/themes/<名前>/ の theme.json と PNG から読む（確かめで落ちたら、ここで止まる）
const THEMES_DIR = new URL("../mods/ai-office/themes/", import.meta.url).pathname;
const themeJson = (name) => JSON.parse(readFileSync(`${THEMES_DIR}${name}/theme.json`, "utf8"));
const themeSizes = (name, json) => Object.fromEntries(Object.values(json.images ?? {})
  .map((file) => [file, pngSize(readFileSync(`${THEMES_DIR}${name}/${file}`))]));
for (const name of readdirSync(THEMES_DIR).filter((n) => existsSync(`${THEMES_DIR}${n}/theme.json`))) {
  const json = themeJson(name);
  const { theme, problems } = readTheme(name, json, themeSizes(name, json));
  if (problems.length) throw new Error(`themes/${name}: ${problems.join(" / ")}`);
  addTheme(theme);
}

// これまでのテストは、手前の開いた部屋（仕切りが途中まで・手前の床が隣とつながる。テーマの glass が null）の寸法で書いてある。
// 同梱のテーマはどちらも手前に壁があるので、その形のテーマ open をここで足す（和風になる前の classic と同じ寸法で、絵は既定）。
// modern と classic（和風）は下の describe("modern theme")
const OPEN = {
  label: "手前の開いた部屋", glass: null, images: {},
  room: { height: 140, wall: 36, lane: 54, deskBack: 74, box: 140, corridorY: 118, wanderFront: [104, 132], rightExit: true,
    partitionEnd: 96, hallSide: "partition", shelfY: 14, decorDy: 0 },
};
{
  const { theme, problems } = readTheme("open", OPEN);
  if (problems.length) throw new Error(`open: ${problems.join(" / ")}`);
  addTheme(theme);
}
useTheme("open");

// 毎回同じになる乱数
function seeded(seed = 1) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const space = (id, extra = {}) => ({ id, name: id, active: false, machine: null, ...extra });
const agent = (address, spaceId, status = "idle", app = "claude-code") => ({ address, space: spaceId, status, app });

function world(statuses, { acts = {}, kinds = {}, models = {} } = {}) {
  const agents = Object.entries(statuses).map(([address, status]) => agent(address, "sp1", status));
  const rooms = roomsOf([space("sp1")], agents);
  const info = new Map(agents.map((a) => [a.address,
    { status: a.status, app: a.app, act: acts[a.address], kind: kinds[a.address], ...models[a.address] }]));
  return { rooms, info };
}

// 歩き終わるまで進める
function settle(office, ms = 30000) {
  for (let t = 0; t < ms; t += 160) office.tick(160);
}

describe("behaviorOf", () => {
  test("status and office.act pick the behavior", () => {
    expect(behaviorOf("working")).toBe("type");
    expect(behaviorOf("working", "edit")).toBe("type");
    expect(behaviorOf("working", "read")).toBe("read");
    expect(behaviorOf("blocked", "read")).toBe("raise");
    expect(behaviorOf("done")).toBe("done");
    expect(behaviorOf("idle")).toBe("wander");
    expect(behaviorOf(null)).toBe("wander");
  });

  test("a completion read in the chat shows as idle (no ✓) until a later turn finishes", () => {
    expect(shownStatus("done", 7, undefined)).toBe("done"); // まだ見ていない
    expect(shownStatus("done", 7, 7)).toBe("idle"); // このターンを重ねて出して見た
    expect(shownStatus("done", 8, 7)).toBe("done"); // 次のターンの完了は、また ✓
    expect(shownStatus("working", 7, 7)).toBe("working");
    expect(shownStatus("done", undefined, undefined)).toBe("done"); // ターンが分からなければ、そのまま
  });
});

describe("looks", () => {
  test("model ids map to a family, including [1m] and Bedrock ids", () => {
    expect(modelFamily("claude-opus-5-5")).toBe("opus");
    expect(modelFamily("claude-opus-5-5[1m]")).toBe("opus");
    expect(modelFamily("us.anthropic.claude-sonnet-5-5-v1:0")).toBe("sonnet");
    expect(modelFamily("claude-fable-5-2")).toBe("fable");
    expect(modelFamily("claude-haiku-5-5")).toBe("haiku");
    expect(modelFamily("gpt-6.1-sol")).toBeNull();
    expect(modelFamily(null)).toBeNull();
  });

  test("model labels read like people say them", () => {
    expect(modelLabel("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("claude-fable-5-2[1m]")).toBe("Fable 5.2");
    expect(modelLabel("gpt-6.1-sol")).toBe("gpt-6.1-sol");
    expect(modelLabel(null)).toBeNull();
  });

  test("one look per AI, told apart by model; effort is a headband", () => {
    expect(lookOf("claude-code", "claude-opus-5-5")).toBe("claude-opus");
    expect(lookOf("claude-code", "claude-haiku-5-5")).toBe("claude-haiku");
    expect(lookOf("claude-code", null)).toBe("claude-sonnet");
    expect(lookOf("codex", "gpt-6.1-sol")).toBe("codex");
    expect(lookOf("kiro", null)).toBe("other");
    expect([null, "low", "medium", "high", "xhigh", "max"].map(bandOf)).toEqual([null, null, "blue", "white", "red", "red"]);
  });

  test("argv and Codex config are read as fallbacks", () => {
    expect(argvValue(["--effort", "max", "--model", "claude-opus-5-5"], ["--model"])).toBe("claude-opus-5-5");
    expect(argvValue(["--model=claude-haiku-5-5"], ["--model"])).toBe("claude-haiku-5-5");
    expect(argvValue(["--no-daemon"], ["-m", "--model"])).toBeNull();
    expect(codexOverride(["-c", 'model_reasoning_effort="high"'], "model_reasoning_effort")).toBe("high");
    expect(parseCodexConfig('model = "gpt-6.1-sol"\nmodel_reasoning_effort = "max"\n[profiles.x]\nmodel = "other"\n'))
      .toEqual({ model: "gpt-6.1-sol", effort: "max" });
  });

  test("agentModel: cache first, then argv, then Codex defaults", () => {
    const codexDefaults = { model: "gpt-6.1-sol", effort: "max" };
    expect(agentModel({ app: "claude-code", argv: ["--model", "claude-opus-5-5", "--effort", "xhigh"],
      cached: { model: "claude-fable-5-2", effort: "high" } })).toEqual({ model: "claude-fable-5-2", effort: "high" });
    expect(agentModel({ app: "claude-code", argv: ["--model", "claude-opus-5-5", "--effort", "xhigh"], cached: null }))
      .toEqual({ model: "claude-opus-5-5", effort: "xhigh" });
    expect(agentModel({ app: "claude-code", argv: [], cached: { model: null, effort: null }, codexDefaults }))
      .toEqual({ model: null, effort: null });
    expect(agentModel({ app: "codex", argv: ["--no-daemon"], codexDefaults })).toEqual(codexDefaults);
    expect(agentModel({ app: "codex", argv: ["-m", "gpt-6.1-mini", "-c", "model_reasoning_effort=low"], codexDefaults }))
      .toEqual({ model: "gpt-6.1-mini", effort: "low" });
  });
});

describe("rooms", () => {
  test("one seat per agent plus one empty seat, and the desk grows", () => {
    const one = roomOf(space("a"), [agent("t1", "a")]);
    const four = roomOf(space("b"), ["t1", "t2", "t3", "t4"].map((t) => agent(t, "b")));
    expect(one.seats.map((s) => s.agent)).toEqual(["t1", null]);
    expect(four.seats).toHaveLength(5);
    expect(four.seats.at(-1).agent).toBeNull();
    expect(four.deskEnd - one.deskEnd).toBe(3 * SEAT_W);
    expect(one.w).toBe(MIN_ROOM_W);
    expect(roomOf(space("c"), Array.from({ length: 8 }, (_, i) => agent(`t${i}`, "c"))).w).toBeGreaterThan(MIN_ROOM_W);
  });

  test("a room with someone's plan gets the whiteboard, and is wide enough for it", () => {
    const agents = [agent("t1", "a"), agent("t2", "a"), agent("t3", "b")];
    const docs = new Map([["t2", [{ path: "/u/.claude/plans/quiet-fox.md", kind: "plan" }]]]);
    const [a, b] = roomsOf([space("a"), space("b")], agents, docs);
    expect(a.docs).toEqual([{ address: "t2", path: "/u/.claude/plans/quiet-fox.md", kind: "plan" }]);
    expect(a.w).toBe(BOARD_ROOM_W);
    expect(b.docs).toEqual([]);
    expect(b.w).toBe(MIN_ROOM_W);
    // 机が長くてもともと広い部屋は、そのまま
    const many = Array.from({ length: 8 }, (_, i) => agent(`t${i}`, "c"));
    const wide = roomOf(space("c"), many);
    expect(roomOf(space("c"), many, new Map([["t0", [{ path: "/p.md", kind: "plan" }]]])).w).toBe(wide.w);
  });

  test("the whiteboard holds only this room's people's plans and .md: plans first, each file once, no noise", () => {
    const agents = [agent("t1", "a"), agent("t2", "a"), agent("t9", "b")];
    const docs = new Map([
      ["t1", [{ path: "/r/notes.md", kind: "doc" }, { path: "/r/CLAUDE.md", kind: "doc" }, { path: "/r/README.md", kind: "doc" }]],
      ["t2", [{ path: "/u/.claude/plans/fox.md", kind: "plan" }, { path: "/r/README.md", kind: "doc" }, { path: "/private/tmp/x/report.md", kind: "doc" }]],
      ["t9", [{ path: "/other/spec.md", kind: "doc" }]], // ほかの部屋（b）の人
    ]);
    const [a, b] = roomsOf([space("a"), space("b")], agents, docs);
    expect(a.docs.map((d) => [d.kind, d.path, d.address])).toEqual([
      ["plan", "/u/.claude/plans/fox.md", "t2"], // プランは ~/.claude/ の中でも出す
      ["doc", "/r/notes.md", "t1"],
      ["doc", "/r/README.md", "t1"], // t2 も書いたが、1 つ
      ["doc", "/private/tmp/x/report.md", "t2"], // 一時フォルダ（Claude Code の作業フォルダ）の報告も載る
    ]);
    expect(b.docs.map((d) => d.path)).toEqual(["/other/spec.md"]); // ほかの部屋のものは混ざらない
    expect(roomsOf([space("c")], [agent("t5", "c")], new Map([["t5", [{ path: "/r/AGENTS.md", kind: "doc" }]]]))[0])
      .toMatchObject({ docs: [], w: MIN_ROOM_W }); // ノイズだけなら、ホワイトボードは掛けない
    // Claude Code のワークツリー（claude -w・EnterWorktree）で書いた .md も載る
    const wt = "/r/.claude/worktrees/feat";
    const [w] = roomsOf([space("w")], [agent("t6", "w")], new Map([["t6", [{ path: `${wt}/docs/design.md`, kind: "doc" },
      { path: `${wt}/.claude/skills/x/SKILL.md`, kind: "doc" }]]]), new Set([`${wt}/docs/design.md`, `${wt}/.claude/skills/x/SKILL.md`]));
    expect(w.docs.map((d) => d.path)).toEqual([`${wt}/docs/design.md`]);
  });

  test("files that are gone (deleted, not yet written, or a misread Bash line) are not put on the whiteboard", () => {
    const agents = [agent("t1", "a"), agent("t2", "r")];
    const docs = new Map([
      ["t1", [{ path: "/u/.claude/plans/fox.md", kind: "plan" }, { path: "/r/gone.md", kind: "doc" }, { path: "/r/here.md", kind: "doc" }]],
      ["t2", [{ path: "/remote/spec.md", kind: "doc" }]],
    ]);
    const present = new Set(["/r/here.md"]); // プランもまだない（書く直前にラベルが付く）
    const [a, remote] = roomsOf([space("a"), space("r", { machine: "mini" })], agents, docs, present);
    expect(a.docs.map((d) => d.path)).toEqual(["/r/here.md"]);
    expect(remote.docs.map((d) => d.path)).toEqual(["/remote/spec.md"]); // ほかのマシンの部屋は、この Mac から調べない
    expect(roomsOf([space("a")], [agent("t1", "a")], new Map([["t1", [{ path: "/r/gone.md", kind: "doc" }]]]), new Set())[0])
      .toMatchObject({ docs: [], w: MIN_ROOM_W }); // 全部ないなら、ホワイトボードは掛けない
    expect(roomsOf([space("a")], agents, docs)[0].docs).toHaveLength(3); // present を渡さなければ、ラベルのまま
  });

  test("obvious noise is not put on the whiteboard", () => {
    for (const path of ["/r/CLAUDE.md", "/r/claude.local.md", "/r/AGENTS.md", "/r/GEMINI.md", "/r/skills/x/SKILL.md", "/r/LICENSE.md",
      "/r/.github/PULL_REQUEST_TEMPLATE.md", "/r/node_modules/pkg/README.md", "/r/dist/a.md", "/r/.claude/notes.md",
      "/u/.claude/projects/x/memory/m.md", "/r/.claude/worktrees.md", // ワークツリーの外の .claude/
      // ワークツリーの中でも、その .claude/ やエージェントへの指示はノイズ
      "/r/.claude/worktrees/feat/.claude/skills/x/SKILL.md", "/r/.claude/worktrees/feat/.claude/agents/x.md",
      "/r/.claude/worktrees/feat/CLAUDE.md", "/r/.claude/worktrees/feat/node_modules/pkg/README.md"]) {
      expect([path, isNoiseDoc(path)]).toEqual([path, true]);
    }
    for (const path of ["/r/README.md", "/r/docs/report.md", "/r/TODO.md", "/r/CHANGELOG.md", "/Users/me/Desktop/memo.md",
      "/tmp/a.md", "/private/tmp/claude-1/scratchpad/report.md", "/var/folders/xy/T/b.md", // 一時フォルダはノイズにしない
      // Claude Code のワークツリー（<リポジトリ>/.claude/worktrees/<名前>/）はプロジェクトそのもの
      "/r/.claude/worktrees/feat/README.md", "/r/.claude/worktrees/feat/docs/report.md"]) {
      expect([path, isNoiseDoc(path)]).toEqual([path, false]);
    }
  });

  test("agents go to their own space's room", () => {
    const rooms = roomsOf([space("a"), space("b")], [agent("t1", "a"), agent("t2", "b"), agent("t3", "a")]);
    expect(rooms[0].seats.map((s) => s.agent)).toEqual(["t1", "t3", null]);
    expect(rooms[1].seats.map((s) => s.agent)).toEqual(["t2", null]);
  });

  test("one floor: rooms side by side right of the hallway, rows squared off, the empty room last", () => {
    const rooms = roomsOf([space("a"), space("b"), space("c")], [agent("t1", "a"), agent("t2", "a"), agent("t3", "a")]);
    const floor = layoutFloor(rooms, HALL_W + 2 * MIN_ROOM_W + 40);
    expect(floor.rooms.map((r) => r.id)).toEqual(["a", "b", "c", "new-room"]);
    const [a, b, c, lot] = floor.rooms;
    expect(a.ox).toBe(HALL_W); // 廊下のすぐ右
    expect(b.ox).toBe(a.ox + a.w); // すき間なし
    expect(c.oy).toBe(ROOM_H); // 入らなければ次の列
    expect(c.ox).toBe(HALL_W);
    expect(lot.oy).toBe(ROOM_H);
    // 列の右端はそろう（フロアは四角）
    expect(b.ox + b.w).toBe(floor.w);
    expect(lot.ox + lot.w).toBe(floor.w);
    expect(lot.w).toBe(NEW_ROOM_W); // 空き部屋は広げず、その左の部屋が広がる（空いた所が大きく見えない）
    expect(c.w).toBe(floor.w - HALL_W - NEW_ROOM_W);
    expect(floor.h).toBe(2 * ROOM_H);
  });
});

describe("fitting the floor to the window", () => {
  // 部屋（幅 w）を n 個。列ごとの並び（"+" は空き部屋）
  const lots = (n, w = BOARD_ROOM_W) => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, w, h: ROOM_H }));
  const rows = (floor) => {
    const out = [];
    for (const r of floor.rooms) (out[r.row] ??= []).push(r.newRoom ? "+" : r.id);
    return out.map((row) => row.join(" "));
  };
  const fit = (n, w, width = W, height = H()) => {
    const floor = fitFloor(lots(n, w), width, height);
    return [floor.zoom, rows(floor)];
  };
  // ターミナルを隠したこの Mac の窓ぐらい（今の大きさで、フロアに使える幅と高さ。絵の px）。高さは 4.2 列分（列の高さは
  // テーマで違うので、試すときに計る）
  const W = 839;
  const H = () => 4.2 * ROOM_H;

  test("as big as the window allows; more rooms draw smaller with more in each row", () => {
    expect(fit(1)).toEqual([4, ["r1 +"]]); // 2 倍（いちばん大きい倍率）
    expect(fit(2)).toEqual([4, ["r1", "r2 +"]]); // 2 倍で上下に
    expect(fit(3)).toEqual([3, ["r1 r2", "r3 +"]]); // 1.5 倍
    expect(fit(4)).toEqual([3, ["r1 r2", "r3 r4 +"]]);
    expect(fit(5)).toEqual([SCALE, ["r1 r2 r3", "r4 r5 +"]]); // 今の大きさ
    expect(fit(6)).toEqual([SCALE, ["r1 r2 r3", "r4 r5 r6 +"]]);
    const floor = fitFloor(lots(2), W, H());
    const k = floor.zoom / SCALE;
    expect(floor.w * k).toBeLessThanOrEqual(W);
    expect(floor.h * k).toBeLessThanOrEqual(H());
    // 列の右端はそろう（上の列の部屋を広げる）
    expect(floor.rooms.map((r) => [r.ox, r.oy, r.w])).toEqual([
      [HALL_W, 0, BOARD_ROOM_W + NEW_ROOM_W], [HALL_W, ROOM_H, BOARD_ROOM_W], [HALL_W + BOARD_ROOM_W, ROOM_H, NEW_ROOM_W],
    ]);
  });

  test("rows come out even, and the empty room never gets a row of its own when that can be helped", () => {
    // 左から詰めると、空き部屋だけが下の列になって、その列いっぱいに広がる
    expect(rows(layoutFloor(lots(2, MIN_ROOM_W), W / 2))).toEqual(["r1 r2", "+"]);
    expect(fit(2, MIN_ROOM_W)).toEqual([4, ["r1", "r2 +"]]);
    // 左から詰めると最後の列だけ短い（3 と 1）。そろえて 2 と 2
    expect(rows(layoutFloor(lots(4), 3 * BOARD_ROOM_W + HALL_W + 20))).toEqual(["r1 r2 r3", "r4 +"]);
    expect(fit(4, BOARD_ROOM_W, 3 * BOARD_ROOM_W + HALL_W + 20, 2 * ROOM_H)).toEqual([SCALE, ["r1 r2", "r3 r4 +"]]);
    // 2 倍だと空き部屋だけの列になる幅なら、1.5 倍で 1 列
    expect(fit(1, BOARD_ROOM_W, 520, 10 * ROOM_H)).toEqual([3, ["r1 +"]]);
    // 短い列の余りは、空き部屋ではなくその左の部屋が受け取る
    expect(fitFloor(lots(3), W, H()).rooms.filter((r) => r.row === 1).map((r) => [r.id, r.w]))
      .toEqual([["r3", 2 * BOARD_ROOM_W - NEW_ROOM_W], ["new-room", NEW_ROOM_W]]);
  });

  test("a narrow column (terminal shown) or an unknown height stays at today's size", () => {
    expect(fit(2, BOARD_ROOM_W, 208, 10 * ROOM_H)).toEqual([SCALE, ["r1", "r2", "+"]]); // 1 列に 1 部屋（はみ出す分はスクロール）
    expect(fit(2, BOARD_ROOM_W, W, 0)).toEqual([SCALE, ["r1 r2 +"]]);
  });
});

describe("dropTarget", () => {
  // 3 つの部屋 a・b・c。幅 300 なら 1 列に 1 部屋（a、b、c と縦に並ぶ）
  const floor = (spaces, width = 1000) => layoutFloor(roomsOf(spaces, []), width).rooms;
  const middle = (r) => ({ x: r.ox + r.w / 2, y: r.oy + r.h / 2 });

  test("a later room takes it after itself (mark on its right), an earlier one before itself (on its left)", () => {
    const rooms = floor([space("a"), space("b"), space("c")]);
    const [a, b, c] = rooms;
    expect(dropTarget(rooms, "a", middle(b))).toEqual({ id: "b", side: "right" });
    expect(dropTarget(rooms, "a", middle(c))).toEqual({ id: "c", side: "right" });
    expect(dropTarget(rooms, "c", middle(a))).toEqual({ id: "a", side: "left" });
    // 奥の壁（名札のあたり）でも、手前の床でも
    expect(dropTarget(rooms, "c", { x: b.ox + 20, y: b.oy + 5 })?.id).toBe("b");
    expect(dropTarget(rooms, "c", { x: b.ox + 20, y: b.oy + b.h - 1 })?.id).toBe("b");
  });

  test("across rows too", () => {
    const rooms = floor([space("a"), space("b"), space("c")], 300);
    expect(rooms[2].oy).toBe(2 * ROOM_H);
    expect(dropTarget(rooms, "a", middle(rooms[2]))).toEqual({ id: "c", side: "right" });
  });

  test("nothing on its own room, the hallway, the empty room, or a room on another machine", () => {
    const rooms = floor([space("a"), space("b"), space("m", { machine: "mini" })]);
    const [a, , m, lot] = rooms;
    expect(lot.newRoom).toBe(true);
    expect(dropTarget(rooms, "a", middle(a))).toBeNull();
    expect(dropTarget(rooms, "a", LIBRARY[0])).toBeNull();
    expect(dropTarget(rooms, "a", middle(lot))).toBeNull();
    expect(dropTarget(rooms, "a", middle(m))).toBeNull();
    expect(dropTarget(rooms, "gone", middle(a))).toBeNull();
  });

  test("after the move, someone at their desk stays seated in the room where it went", () => {
    const office = new Office(seeded(21));
    const agents = [agent("t1", "a", "working"), agent("t2", "b", "working")];
    const info = new Map(agents.map((a) => [a.address, { status: a.status, app: a.app }]));
    const placed = (order) => layoutFloor(roomsOf(order, agents), 1000).rooms.filter((r) => !r.newRoom);
    office.sync(placed([space("a"), space("b")]), info);
    settle(office);
    const moved = placed([space("b"), space("a")]); // b を先頭へ
    office.sync(moved, info);
    const c = office.chars.get("t2");
    expect(c.seated).toBe(true);
    expect(office.global(c)).toEqual({ x: moved[0].ox + moved[0].seats[0].cx, y: moved[0].oy + LANE_Y });
  });
});

describe("planPath", () => {
  const room = roomOf(space("a"), ["t1", "t2"].map((t) => agent(t, "a")));
  // 机（と体の幅 9）にぶつかる縦の移動がないこと
  const crossesDesk = (from, pts) => {
    let p = from;
    for (const q of pts) {
      const vertical = p.x === q.x;
      const spansDesk = Math.min(p.y, q.y) < BACK + 21 && Math.max(p.y, q.y) > BACK;
      if (vertical && spansDesk && q.x > DESK_X - 9 && q.x < room.deskEnd + 9) return true;
      if (!vertical && q.y > BACK - 1 && q.y < BACK + 21 && Math.max(p.x, q.x) > DESK_X - 9 && Math.min(p.x, q.x) < room.deskEnd + 9) return true;
      p = q;
    }
    return false;
  };

  test("behind the desk: along the lane", () => {
    const from = { x: LEFT_PASS, y: 66 };
    const pts = planPath(room, from, { x: room.seats[1].cx, y: LANE_Y });
    expect(pts).toEqual([{ x: LEFT_PASS, y: LANE_Y }, { x: room.seats[1].cx, y: LANE_Y }]);
  });

  test("to the library: around the desk, out along the front corridor, up the hallway", () => {
    const placed = layoutFloor([room], 1000).rooms[0];
    const from = { x: placed.seats[1].cx, y: LANE_Y };
    const spot = { x: LIBRARY[0].x - placed.ox, y: LIBRARY[0].y - placed.oy };
    const pts = planPath(placed, from, spot);
    expect(pts.at(-1)).toEqual(spot);
    expect(crossesDesk(from, pts)).toBe(false);
    // 部屋の外（x < 0）に出るのは、手前の通路（仕切りより手前）か、廊下の中だけ
    let p = from;
    for (const q of pts) {
      if (q.x < 0 && p.x >= 0) expect(q.y).toBe(CORRIDOR_Y);
      if (q.x < 0 || p.x < 0) expect(Math.max(p.y, q.y) > PART_END || Math.max(p.x, q.x) <= -(placed.ox - HALL_W)).toBe(true);
      expect(p.x === q.x || p.y === q.y).toBe(true);
      p = q;
    }
    // 帰りも同じ道
    const back = planPath(placed, spot, from);
    expect(back.at(-1)).toEqual(from);
    expect(crossesDesk(spot, back)).toBe(false);
  });

  test("seat to the front floor goes around the desk", () => {
    const from = { x: room.seats[0].cx, y: LANE_Y };
    const to = { x: room.seats[0].cx + 10, y: 120 };
    const pts = planPath(room, from, to);
    expect(pts.at(-1)).toEqual(to);
    expect(crossesDesk(from, pts)).toBe(false);
    expect(pts.some((p) => p.x === LEFT_PASS || p.x === room.rightPass)).toBe(true);
  });

  test("front floor back to a seat goes around the desk too", () => {
    const from = { x: 150, y: 110 };
    const to = { x: room.seats[1].cx, y: LANE_Y };
    const pts = planPath(room, from, to);
    expect(pts.at(-1)).toEqual(to);
    expect(crossesDesk(from, pts)).toBe(false);
  });

  test("every segment is horizontal or vertical", () => {
    const from = { x: 30, y: 125 };
    let p = from;
    for (const q of planPath(room, from, { x: LIBRARY[1].x - HALL_W, y: LIBRARY[1].y })) {
      expect(p.x === q.x || p.y === q.y).toBe(true);
      p = q;
    }
  });
});

describe("floorPath", () => {
  // 2 つの部屋（a に t1、b に t2）を、幅 width のフロアに並べる（1000 なら 1 列、300 なら 2 列）
  const floor = (width) => {
    const rooms = roomsOf([space("a"), space("b")], [agent("t1", "a"), agent("t2", "b")]);
    return layoutFloor(rooms, width).rooms.filter((r) => !r.newRoom);
  };
  const lane = (room, i = 0, dx = 0) => ({ x: room.ox + room.seats[i].cx + dx, y: room.oy + LANE_Y });
  // 縦横の線分 p→q が、四角 [x0, x1] x [y0, y1] の内側を通るか
  const hits = (p, q, x0, x1, y0, y1) =>
    Math.max(p.x, q.x) > x0 && Math.min(p.x, q.x) < x1 && Math.max(p.y, q.y) > y0 && Math.min(p.y, q.y) < y1;
  // 通れない所: 机（体の幅 9 を足す）、左の仕切り、奥の壁。どれか 1 つでも横切ったら、その名前
  const blocked = (rooms, from, pts) => {
    let p = from;
    for (const q of pts) {
      if (p.x !== q.x && p.y !== q.y) return "diagonal";
      for (const r of rooms) {
        if (hits(p, q, r.ox + DESK_X - 9, r.ox + r.deskEnd + 9, r.oy + BACK, r.oy + BACK + 21)) return `desk of ${r.id}`;
        if (hits(p, q, r.ox, r.ox + PART_W, r.oy, r.oy + PART_END)) return `partition of ${r.id}`;
        if (hits(p, q, r.ox, r.ox + r.w, r.oy, r.oy + WALL_H)) return `wall of ${r.id}`;
      }
      p = q;
    }
    return null;
  };
  const check = (rooms, from, to) => {
    const pts = floorPath(rooms, from, to);
    expect(pts.at(-1)).toEqual(to);
    expect(blocked(rooms, from, pts)).toBeNull();
    return pts;
  };

  test("to the next room in the same row: out the front, along the corridor, in by its door", () => {
    const [a, b] = floor(1000);
    expect(b.oy).toBe(a.oy);
    const pts = check([a, b], lane(a), lane(b, 0, 10));
    expect(pts.some((p) => p.y === a.oy + CORRIDOR_Y)).toBe(true);
    expect(pts.every((p) => p.x >= a.ox)).toBe(true); // 廊下へは出ない
    check([a, b], lane(b, 0, 10), lane(a)); // 帰り（右から左）
  });

  test("to a room in another row: through the hallway", () => {
    const [a, b] = floor(300);
    expect(b.oy).toBe(a.oy + ROOM_H);
    const pts = check([a, b], lane(a), lane(b, 0, 10));
    expect(pts.some((p) => p.x < HALL_W)).toBe(true);
    check([a, b], lane(b, 0, 10), lane(a));
    // まっすぐ下りる道なら、机や壁を横切る（この確かめ方が効いていること）
    expect(blocked([a, b], lane(a), [{ x: lane(a).x, y: lane(b).y }, lane(b)])).not.toBeNull();
  });

  test("from the library in the hallway, and to it from a room in the second row", () => {
    const rooms = floor(300);
    check(rooms, LIBRARY[1], lane(rooms[1], 0, 10));
    check(rooms, lane(rooms[1]), LIBRARY[0]);
    check(rooms, { x: rooms[1].ox + 60, y: rooms[1].oy + 120 }, LIBRARY[2]); // 手前の床から
  });

  test("which room a point is in; the hallway is none", () => {
    const [a, b] = floor(300);
    expect(roomAt([a, b], lane(a))?.id).toBe("a");
    expect(roomAt([a, b], lane(b))?.id).toBe("b");
    expect(roomAt([a, b], LIBRARY[0])).toBeNull();
  });
});

describe("Office", () => {
  test("a working agent sits at its seat and types", () => {
    const { rooms, info } = world({ t1: "working" });
    const office = new Office(seeded());
    office.sync(rooms, info);
    const c = office.chars.get("t1");
    expect(c.seated).toBe(true); // 席の後ろから始まるので、そのまま座る
    expect(c.behavior).toBe("type");
  });

  test("an idle agent stands up and wanders, then comes back when it works again", () => {
    const office = new Office(seeded(2));
    let w = world({ t1: "working" });
    office.sync(w.rooms, w.info);
    w = world({ t1: "idle" });
    office.sync(w.rooms, w.info);
    const c = office.chars.get("t1");
    expect(c.seated).toBe(false);
    expect(c.behavior).toBe("wander");
    let walked = false;
    for (let t = 0; t < 20000; t += 160) {
      office.tick(160);
      if (c.path.length) walked = true;
    }
    expect(walked).toBe(true);
    w = world({ t1: "working" });
    office.sync(w.rooms, w.info);
    settle(office);
    expect(c.seated).toBe(true);
    expect(c.x).toBe(w.rooms[0].seats[0].cx);
  });

  test("reading goes to the library at the top of the hallway; two readers stand side by side", () => {
    const office = new Office(seeded(3));
    const w = world({ t1: "working", t2: "working" }, { acts: { t1: "read", t2: "read" } });
    const placed = layoutFloor(w.rooms, 1000).rooms.filter((r) => !r.newRoom);
    office.sync(placed, w.info);
    settle(office);
    const room = placed[0];
    const at = (addr) => { const c = office.chars.get(addr); return [c.x + room.ox, c.y + room.oy]; }; // フロア全体の座標
    expect(at("t1")).toEqual([LIBRARY[0].x, LIBRARY[0].y]);
    expect(at("t2")).toEqual([LIBRARY[1].x, LIBRARY[1].y]);
    expect(office.chars.get("t1").seated).toBe(false);
  });

  test("when the rooms reflow, someone out in the hallway walks again from their room", () => {
    const office = new Office(seeded(12));
    const w = world({ t1: "working" }, { acts: { t1: "read" } });
    let placed = layoutFloor(w.rooms, 1000).rooms.filter((r) => !r.newRoom);
    office.sync(placed, w.info);
    for (let t = 0; t < 4000; t += 160) office.tick(160); // 歩いている途中
    placed = placed.map((r) => ({ ...r, ox: r.ox + 200, oy: r.oy + ROOM_H }));
    office.sync(placed, w.info);
    settle(office, 60000); // 部屋が遠くへ動いたので、道が長い
    const c = office.chars.get("t1");
    expect([c.x + placed[0].ox, c.y + placed[0].oy]).toEqual([LIBRARY[0].x, LIBRARY[0].y]);
  });

  test("blocked stands behind its seat with a bubble, done sits with a check", () => {
    const office = new Office(seeded(4));
    let w = world({ t1: "blocked", t2: "done" }, { kinds: { t1: "question" } });
    office.sync(w.rooms, w.info);
    settle(office);
    const room = w.rooms[0];
    const d = drawables(room, office);
    expect(d.find((x) => x.id === "bubble-t1")?.img).toBe("bubble-ask");
    expect(d.find((x) => x.id === "bubble-t2")?.img).toBe("bubble-done");
    expect(d.find((x) => x.id === "char-t1")?.img).toMatch(/-raise-[01]$/);
    expect(d.find((x) => x.id === "char-t2")?.img).toMatch(/-sit-happy$/);
  });

  test("when a seat shifts, a seated agent stands up where it was and walks to the new seat", () => {
    const office = new Office(seeded(8));
    let w = world({ t1: "working", t2: "working" });
    office.sync(w.rooms, w.info);
    const c = office.chars.get("t2");
    const old = w.rooms[0].seats[1].cx;
    w = world({ t2: "working" });
    office.sync(w.rooms, w.info);
    expect([c.seated, c.x]).toEqual([false, old]);
    settle(office);
    expect([c.seated, c.x]).toEqual([true, w.rooms[0].seats[0].cx]);
  });

  test("agents that are gone are removed", () => {
    const office = new Office(seeded(5));
    let w = world({ t1: "idle", t2: "idle" });
    office.sync(w.rooms, w.info);
    w = world({ t2: "idle" });
    office.sync(w.rooms, w.info);
    expect([...office.chars.keys()]).toEqual(["t2"]);
  });
});

describe("drawables", () => {
  test("the look follows the model, and the headband the effort", () => {
    const office = new Office(seeded(10));
    const w = world({ t1: "working", t2: "working", t3: "idle" }, {
      models: { t1: { model: "claude-opus-5-5", effort: "max" }, t2: { model: "claude-haiku-5-5", effort: "low" },
        t3: { model: "claude-fable-5-2", effort: "high" } },
    });
    office.sync(w.rooms, w.info);
    const d = drawables(w.rooms[0], office);
    const get = (id) => d.find((x) => x.id === id);
    expect(get("char-t1").img).toMatch(/^char\/claude-opus-sit-[01]$/);
    expect(get("char-t1").over).toBe(get("char-t1").img.replace(/^char\/claude-opus-/, "band/red-")); // 同じポーズの鉢巻き
    expect(get("char-t2").img).toMatch(/^char\/claude-haiku-sit-[01]$/);
    expect(get("char-t2").over).toBeNull(); // low は鉢巻きなし
    expect(get("char-t3").img).toMatch(/^char\/claude-fable-(stand|blink)$/);
    expect(get("char-t3").over).toMatch(/^band\/white-(stand|blink)$/);
    expect(get("char-t1").tip).toContain("Opus 5.5 · max");
  });

  test("painter's order: chair, seated agent, desk, laptop, hands; bubbles on top", () => {
    const office = new Office(seeded(6));
    const w = world({ t1: "working", t2: "done" });
    office.sync(w.rooms, w.info);
    const d = drawables(w.rooms[0], office);
    const at = (id) => d.findIndex((x) => x.id === id);
    expect(at("chair-0")).toBeLessThan(at("char-t1"));
    expect(at("char-t1")).toBeLessThan(at("desk-0"));
    expect(at("desk-0")).toBeLessThan(at("laptop-0"));
    expect(at("laptop-0")).toBeLessThan(at("hands-t1"));
    expect(at("bubble-t2")).toBe(d.length - 1);
  });

  test("only the empty seat hires, characters focus their terminal", () => {
    const office = new Office(seeded(7));
    const w = world({ t1: "working" });
    office.sync(w.rooms, w.info);
    const d = drawables(w.rooms[0], office);
    const hire = { type: "hire", space: "sp1", machine: null };
    expect(d.find((x) => x.id === "chair-0").click).toBeUndefined();
    expect(d.find((x) => x.id === "chair-1").click).toEqual(hire);
    expect(d.find((x) => x.id === "hire-1").click).toEqual(hire);
    // キャラ・名札・PC のクリックは同じ chat（ターミナルを出していれば切り替え、隠していればオフィスの上に重ねて出す。
    // 決めるのは main.js）
    const char = d.find((x) => x.id === "char-t1");
    expect(char.click).toEqual({ type: "chat", terminal: "t1", name: expect.any(String), machine: null });
    expect(char.tip).toContain("隠しているときは、オフィスの上に重ねて");
    expect(d.find((x) => x.id === "name-0").click).toEqual(char.click);
    expect(d.find((x) => x.id === "laptop-0").click).toEqual(char.click);
  });

  test("the tooltips say how to close the terminal shown over the office, with the key keys.json gives it", () => {
    // Esc はエージェントに届くので、閉じるのは keys.json の overlay.close のキーか ✕。キーがなければ ✕ だけ
    expect(closeKeyOf([{ section: "terminal", keys: "cmd-.", action: "overlay.close" }])).toBe("⌘.");
    expect(closeKeyOf([{ section: "terminal", keys: "ctrl-shift-w", action: "overlay.close" }])).toBe("⌃⇧W");
    expect(closeKeyOf([{ section: "terminal", keys: "cmd--", action: "overlay.close" }])).toBe("⌘-");
    expect(closeKeyOf([{ section: "terminal", keys: "cmd-w", action: "tab.close" }])).toBeNull();
    // 重ねたターミナルの中で効くと確かめたのは terminal のものだけ
    expect(closeKeyOf([{ section: "global", keys: "cmd-.", action: "overlay.close" }])).toBeNull();
    expect(closeKeyOf([{ section: "layout:main", keys: "cmd-.", action: "overlay.close" }])).toBeNull();
    // Esc のキーは、⌘ を付けても重ねたターミナルが受け取って閉じないので数えない
    expect(closeKeyOf([{ section: "terminal", keys: "cmd-escape", action: "overlay.close" },
      { section: "terminal", keys: "cmd-.", action: "overlay.close" }])).toBe("⌘.");
    expect(closeKeyOf([{ section: "terminal", keys: "escape", action: "overlay.close" }])).toBeNull();
    expect(closeKeyOf()).toBeNull();
    // 最後に開いた人をもう一度開くキー（ai-office.open-last。どの欄に置いてもよい）
    expect(reopenKeyOf([{ section: "layout:ai-office", keys: "cmd-shift-.", action: "ai-office.open-last" }])).toBe("⌘⇧.");
    expect(reopenKeyOf([{ section: "terminal", keys: "cmd-.", action: "overlay.close" }])).toBeNull();
    expect(reopenKeyOf()).toBeNull();
    const office = new Office(seeded(7));
    const w = world({ t1: "working" });
    office.sync(w.rooms, w.info);
    const tips = (d) => ["char-t1", "name-0", "laptop-0"].map((id) => d.find((x) => x.id === id).tip);
    for (const tip of tips(drawables(w.rooms[0], office, [], { close: "⌘.", reopen: "⌘⇧." }))) {
      expect(tip).toContain("重ねたターミナルは ⌘. か ✕ で閉じる（Esc はエージェントに届く）。⌘⇧. で最後に開いた人をもう一度開く");
    }
    for (const tip of tips(drawables(w.rooms[0], office, [], { close: "⌘." }))) {
      expect(tip).toContain("重ねたターミナルは ⌘. か ✕ で閉じる（Esc はエージェントに届く）");
      expect(tip).not.toContain("最後に開いた人");
    }
    for (const tip of tips(drawables(w.rooms[0], office))) {
      expect(tip).toContain("重ねたターミナルは ✕ で閉じる");
      expect(tip).not.toContain("⌘");
    }
  });

  test("the tooltips are in the language the office shows (English here, with no Japanese left)", () => {
    const office = new Office(seeded(7));
    const w = world({ t1: "working", t2: "blocked" }, { kinds: { t2: "question" } });
    office.sync(w.rooms, w.info);
    settle(office);
    useLang("en");
    try {
      const d = [...drawables(w.rooms[0], office, [], { close: "⌘.", reopen: "⌘⇧." }), ...floorDrawables(office, [])];
      const tip = (id) => d.find((x) => x.id === id).tip;
      expect(tip("char-t1")).toContain("\nClick: show the terminal (over the office while the terminal on the right is hidden)\n");
      expect(tip("char-t1")).toEndWith("Close the terminal shown over the office with ⌘. or ✕ (Esc goes to the agent). "
        + "⌘⇧. opens the last one you opened again");
      expect(tip("laptop-0")).toStartWith("PC: click to show this agent's terminal");
      expect(tip("bubble-t2")).toBe("Click to answer the question");
      expect(tip("chair-2")).toBe("Free seat: click to hire an agent");
      expect(tip("shelf")).toBe("Library shelf: 0 skills you can use. Click for the list");
      for (const x of d) if (x.tip) expect(x.tip).not.toMatch(/[ぁ-んァ-ヶ一-龠]/);
    } finally {
      useLang("ja");
    }
  });

  test("the reopen key does nothing while something is shown over the office (herdr-app status lists it in overlays)", () => {
    // 重ねたターミナルは "layout"。ダイアログやポップアップも overlays に入る
    expect(overlayOpen('{"layout": "ai-office", "overlays": ["layout"]}')).toBe(true);
    expect(overlayOpen('{"layout": "ai-office", "overlays": ["ai-office-docs"]}')).toBe(true);
    expect(overlayOpen('{"layout": "ai-office", "overlays": []}')).toBe(false);
    // 読めない答え（herdr-app が古い・エラーの文）は、出していないとみなす（今までどおり開く）
    expect(overlayOpen('{"layout": "ai-office"}')).toBe(false);
    expect(overlayOpen("error: not running")).toBe(false);
    expect(overlayOpen("")).toBe(false);
  });

  test("the empty seat looks different: green chair, no laptop, a + sign", () => {
    const office = new Office(seeded(9));
    const w = world({ t1: "idle" }); // 席を立っていても、本人の席は空席にならない
    office.sync(w.rooms, w.info);
    const d = drawables(w.rooms[0], office);
    expect(d.find((x) => x.id === "chair-0").img).toBe("chair");
    // PC: クリックは名札・キャラと同じ、右クリックでタブのメニュー
    const laptop = d.find((x) => x.id === "laptop-0");
    expect(laptop.click).toMatchObject({ type: "chat", terminal: "t1" });
    expect(laptop.right).toEqual({ type: "tab-menu", terminal: "t1" });
    // PC は 14 x 10（座った人の胴と同じ幅）で席の真ん中、上の端は机の奥の縁の 5 上（口の下。顔にかからない）
    expect(d.find((x) => x.id === "laptop-0")).toMatchObject({ x: w.rooms[0].seats[0].cx - 7, y: BACK - 5, w: 14, h: 10 });
    expect(d.find((x) => x.id === "chair-1").img).toBe("chair-free");
    expect(d.find((x) => x.id === "laptop-1")).toBeUndefined();
    expect(d.find((x) => x.id === "hire-1")?.img).toBe("hire-sign");
    expect(d.find((x) => x.id === "hire-0")).toBeUndefined();
  });
});

describe("light and shadow", () => {
  const IMG_DIR = new URL("../mods/ai-office/img/", import.meta.url).pathname;
  const PHASES = ["day", "dawn", "dusk", "twilight", "night"];

  // t1 は席で打っている、t2 は席で完了、t3 は席を立っている
  function threePeople() {
    const office = new Office(seeded(14));
    const w = world({ t1: "working", t2: "done", t3: "idle" });
    office.sync(w.rooms, w.info);
    return { office, room: w.rooms[0] };
  }

  test("someone standing has a shadow at the feet, just behind them; someone at the desk has none", () => {
    const { office, room } = threePeople();
    const d = drawables(room, office);
    const get = (id) => d.find((x) => x.id === id);
    const c = office.chars.get("t3");
    expect(get("shadow-t3")).toMatchObject({ img: "light/shadow", x: Math.round(c.x) - 8, y: Math.round(c.y) - 3 });
    expect(get("shadow-t3").z).toBeLessThan(get("char-t3").z);
    expect(get("shadow-t1")).toBeUndefined();
    expect(get("shadow-t2")).toBeUndefined();
  });

  test("the desk, the plant and the bookshelf have shadows, drawn behind them", () => {
    const { office, room } = threePeople();
    const d = drawables(room, office);
    const at = (id) => d.findIndex((x) => x.id === id);
    expect(d[at("desk-shadow")].fill).toMatch(/^#[0-9a-f]{8}$/);
    expect(at("desk-shadow")).toBeLessThan(at("desk-0"));
    expect(at("plant-shadow")).toBeLessThan(at("plant"));
    const [shelf, shadow] = floorDrawables(office, []);
    expect(shelf.id).toBe("shelf");
    expect(shadow.y).toBe(SHELF.y + 42); // 本棚のすぐ下
  });

  test("the desk lamp is on only when it is dark out and someone sits at the desk", () => {
    const { office, room } = threePeople();
    const lamp = (r, o, phase) => drawables(r, o, [], {}, phase).find((x) => x.id === "lamp").img;
    expect(PHASES.map((p) => lamp(room, office, p))).toEqual(["lamp", "lamp", "lamp", "lamp-on", "lamp-on"]);
    expect(drawables(room, office).find((x) => x.id === "lamp").img).toBe("lamp"); // 時間帯を渡さなければ昼
    const alone = new Office(seeded(14));
    const w = world({ t3: "idle" });
    alone.sync(w.rooms, w.info);
    expect(lamp(w.rooms[0], alone, "night")).toBe("lamp"); // 席に誰もいない
  });

  test("the window lights the floor for the time and the clouds; after dark each seated person has a glow", () => {
    const { office, room } = threePeople();
    const ids = (phase) => lights(room, office, phase).map((x) => x.id);
    expect(ids("day")).toEqual(["beam"]);
    expect(ids("night")).toEqual(["beam", "glow-t1", "glow-pc-t1", "glow-t2"]); // PC の光は打っている人だけ
    expect(ids("twilight")).toEqual(ids("night"));
    expect(lights(room, office, "dusk", "cloudy")[0].img).toBe("light/beam-dusk-cloudy");
    expect(PHASES.filter(isDark)).toEqual(["twilight", "night"]);
    expect(TINTS.day).toBeUndefined(); // 昼は暗くしない
    for (const p of PHASES.slice(1)) expect(TINTS[p]).toMatch(/^#[0-9a-f]{8}$/);
  });

  test("the light stays on the floor of the room: it stops at the glass wall in front", () => {
    for (const theme of ["open", "modern", "classic"]) {
      useTheme(theme);
      try {
        const { office, room } = threePeople();
        const beam = lights(room, office, "day")[0];
        const g = geometry();
        expect(beam.y).toBe(g.WALL_H);
        expect(beam.clip).toBeGreaterThan(40);
        expect(beam.y + beam.clip).toBeLessThanOrEqual(g.GLASS ? g.GLASS.y : g.BOX_H);
      } finally {
        useTheme("open");
      }
    }
  });

  test("the picture of the light exists for every time of day and cloud cover, at each size", () => {
    const names = PHASES.flatMap((p) => ["clear", "cloudy", "overcast"].map((c) => `light/beam-${p}-${c}`)).concat("light/shadow-s");
    const missing = names.flatMap((n) => ["", "@6x", "@8x"].map((size) => `${n}${size}.png`)).filter((f) => !existsSync(`${IMG_DIR}${f}`));
    expect(missing).toEqual([]);
  });
});

describe("over the head: icons, the flame and confetti", () => {
  // 決めた時間だけ進めて、そのあいだに描いたものを集める
  function watch(office, room, ms, step = 125) {
    const frames = [];
    for (let t = 0; t < ms; t += step) {
      office.tick(step);
      frames.push(drawables(room, office));
    }
    return frames;
  }
  const kinds = (frames, address) => [...new Set(frames.flat().filter((d) => d.id === `pop-${address}`).map((d) => d.img))].sort();

  test("typing people pop icons for what they do: blue for edits, green for commands, a spark when it isn't known", () => {
    const office = new Office(seeded(15));
    const w = world({ t1: "working", t2: "working", t3: "working", t4: "done", t5: "idle" }, { acts: { t1: "edit", t2: "run" } });
    office.sync(w.rooms, w.info);
    const frames = watch(office, w.rooms[0], 90000);
    expect(kinds(frames, "t1")).toContain("pop-edit");
    expect(kinds(frames, "t1")).not.toContain("pop-run");
    expect(kinds(frames, "t2")).toContain("pop-run");
    expect(kinds(frames, "t2")).not.toContain("pop-edit");
    expect(kinds(frames, "t3")).toEqual(["pop-idea", "pop-note"]);
    expect(kinds(frames, "t4")).toEqual([]); // 終わった人と、席を立っている人からは出ない
    expect(kinds(frames, "t5")).toEqual([]);
    expect([0, 6].map((n) => popKind("edit", n))).toEqual(["edit", "edit"]);
    expect([7, 8, 9].map((n) => popKind("run", n))).toEqual(["idea", "idea", "note"]); // ときどき混ざる
  });

  test("an icon goes straight up from the top of the head and never beside the face", () => {
    const office = new Office(seeded(16));
    const w = world({ t1: "working" }, { acts: { t1: "edit" } });
    office.sync(w.rooms, w.info);
    const { cx } = w.rooms[0].seats[0];
    const pops = watch(office, w.rooms[0], 30000).map((d) => d.find((x) => x.id === "pop-t1"));
    const shown = pops.filter(Boolean);
    expect(shown.length).toBeGreaterThan(20);
    for (const p of shown) {
      expect(p.x + 4).toBe(cx); // 9 px の絵の真ん中が、頭の真ん中
      const top = BACK - 18 - MARKS.flame.lift; // 編集中なので、頭の上の火のさらに上
      expect(p.y + p.h).toBeLessThanOrEqual(top + 1); // 輪郭の 1 px だけ重なる
      expect(p.y).toBeGreaterThan(top - 8 - POP_RISE - 1);
    }
    const start = pops.findIndex(Boolean);
    const one = pops.slice(start, start + Math.floor(POP_MS / 125));
    expect(one.every((p, i) => i === 0 || p.y <= one[i - 1].y)).toBe(true); // 下がらない
    expect(one.at(-1).y).toBeLessThan(one[0].y);
  });

  test("a flame while editing or running commands (a big one at max effort), a light bulb in plan mode, else nothing", () => {
    for (const act of ["edit", "run"]) {
      for (const effort of ["low", "medium", "high", "xhigh", null]) expect(headMark({ act, effort }, "type")).toBe("flame");
      expect(headMark({ act, effort: "max" }, "type")).toBe("flameMax");
      expect(headMark({ act, effort: "max", mode: "plan" }, "type")).toBe("bulb"); // プランモードなら、プランを書いていても電球
    }
    expect(headMark({ mode: "plan" }, "type")).toBe("bulb"); // 考えている間も
    expect(headMark({ mode: "plan", act: "read" }, "read")).toBe("bulb"); // 資料室でも
    expect(headMark({ act: "read" }, "read")).toBeNull();
    expect(headMark({ effort: "max" }, "type")).toBeNull(); // 何をしているか分からない（考え中・フックのない Codex）
    for (const behavior of ["done", "raise", "wander", "visit"]) {
      expect(headMark({ mode: "plan", act: "edit", effort: "max" }, behavior)).toBeNull();
    }
  });

  test("the flame burns on the head, behind the hair, and the tag and the icon go above it", () => {
    const office = new Office(seeded(17));
    const w = world({ t1: "working", t2: "working", t3: "working" }, { acts: { t1: "edit", t2: "run" },
      models: { t1: { effort: "max", skill: "herdr" }, t2: { effort: "high", skill: "herdr" }, t3: { effort: "max", skill: "herdr" } } });
    office.sync(w.rooms, w.info);
    settle(office, 60000); // 資料室へ本を取りに行って、席に戻るまで
    const d = drawables(w.rooms[0], office);
    const get = (id) => d.find((x) => x.id === id);
    const cx = (address) => office.chars.get(address).seat.cx;
    const { flame, flameMax } = MARKS;
    expect(get("mark-t1")).toMatchObject({ x: cx("t1") - flameMax.w / 2, y: BACK - 18 - flameMax.lift, w: flameMax.w, h: flameMax.h });
    expect(get("mark-t1").img).toMatch(/^fx-flame-max-[01]$/);
    expect(get("mark-t2")).toMatchObject({ x: cx("t2") - flame.w / 2, y: BACK - 18 - flame.lift, w: flame.w, h: flame.h });
    expect(get("mark-t2").img).toMatch(/^fx-flame-[01]$/);
    expect(get("mark-t3")).toBeUndefined();
    expect(flameMax.w * flameMax.h).toBeGreaterThan(2 * flame.w * flame.h);
    for (const address of ["t1", "t2"]) {
      expect(get(`mark-${address}`).z).toBeLessThan(get(`char-${address}`).z); // 下の端は髪に隠れる
      const { lift } = address === "t1" ? flameMax : flame;
      expect(get(`tag-${address}`).y).toBe(get("tag-t3").y - lift);
      const pop = watch(office, w.rooms[0], 20000).map((f) => f.find((x) => x.id === `pop-${address}`)).find(Boolean);
      expect(pop.y + pop.h).toBeLessThanOrEqual(BACK - 17 - lift);
    }
  });

  test("the light bulb shows at the desk and in the library, blinks slowly, and no icons pop meanwhile", () => {
    const office = new Office(seeded(22));
    const planning = { t1: { mode: "plan", effort: "max" }, t2: { mode: "plan" } };
    const w = world({ t1: "working", t2: "working" }, { acts: { t1: "edit", t2: "read" }, models: planning });
    const placed = layoutFloor(w.rooms, 1000).rooms.filter((r) => !r.newRoom);
    office.sync(placed, w.info);
    const { bulb } = MARKS;
    const above = (d, address) => { // 電球の下の端が頭の絵の上の端にあり、真ん中がそろう
      const mark = d.find((x) => x.id === `mark-${address}`);
      const char = d.find((x) => x.id === `char-${address}`);
      return mark.img.startsWith("bulb-") && mark.y + bulb.h === char.y && mark.x + 6 === char.x + 9;
    };
    const frames = watch(office, placed[0], 20000);
    expect(frames.every((d) => above(d, "t1") && above(d, "t2"))).toBe(true); // 歩いている間も
    expect(office.chars.get("t2").seated).toBe(false);
    expect(frames.flat().some((d) => d.id.startsWith("pop-"))).toBe(false);
    const lit = frames.map((d) => d.find((x) => x.id === "mark-t1").img);
    expect([...new Set(lit)].sort()).toEqual(["bulb-0", "bulb-1"]);
    const changes = lit.filter((img, i) => i > 0 && img !== lit[i - 1]).length;
    expect(changes).toBeLessThan(lit.length / 3); // 毎コマではない
    // 許可待ち（プランを見せて待っている）では消える
    const asked = world({ t1: "blocked", t2: "done" }, { models: planning });
    office.sync(layoutFloor(asked.rooms, 1000).rooms.filter((r) => !r.newRoom), asked.info);
    settle(office);
    expect(drawables(placed[0], office).some((d) => d.id.startsWith("mark-"))).toBe(false);
  });

  test("confetti flies once when someone finishes, behind the ✓, and is gone after a while", () => {
    const office = new Office(seeded(18));
    let w = world({ t1: "working", t2: "working" });
    office.sync(w.rooms, w.info);
    w = world({ t1: "done", t2: "working" });
    office.sync(w.rooms, w.info);
    expect(cheering(office)).toBe(false); // 次のコマから
    const frames = watch(office, w.rooms[0], CHEER_MS + 1000);
    const pieces = (f) => f.filter((d) => d.id.startsWith("confetti-"));
    expect(pieces(frames[0]).length).toBe(20);
    expect(pieces(frames[0]).every((d) => d.id.endsWith("-t1") && /^#[0-9a-f]{6}$/.test(d.fill))).toBe(true);
    expect(frames[0].at(-1).id).toBe("bubble-t1");
    expect(pieces(frames.at(-1))).toEqual([]);
    expect(cheering(office)).toBe(false);
    office.sync(w.rooms, w.info); // 完了のままでは、もう出ない
    expect(watch(office, w.rooms[0], 3000).some((f) => pieces(f).length)).toBe(false);
  });

  test("no confetti for someone who was already done when the office opened, or who was idle", () => {
    const office = new Office(seeded(19));
    let w = world({ t1: "done", t2: "idle" });
    office.sync(w.rooms, w.info);
    office.tick(125);
    expect(cheering(office)).toBe(false);
    w = world({ t1: "done", t2: "done" });
    office.sync(w.rooms, w.info);
    for (let t = 0; t < 20000; t += 125) {
      office.tick(125);
      expect(cheering(office)).toBe(false);
    }
  });

  test("someone who finishes away from the desk (blocked, standing) cheers after sitting down", () => {
    const office = new Office(seeded(20));
    let w = world({ t1: "blocked" });
    office.sync(w.rooms, w.info);
    settle(office);
    expect(office.chars.get("t1").seated).toBe(false);
    w = world({ t1: "done" });
    office.sync(w.rooms, w.info);
    let seatedAtStart = null;
    for (let t = 0; t < 20000 && seatedAtStart === null; t += 125) {
      office.tick(125);
      if (cheering(office)) seatedAtStart = office.chars.get("t1").seated;
    }
    expect(seatedAtStart).toBe(true);
  });

  test("the icons and confetti do not use up the random numbers people walk with", () => {
    let used = 0;
    const next = seeded(21);
    const office = new Office(() => { used++; return next(); });
    let w = world({ t1: "working" }, { acts: { t1: "edit" } });
    office.sync(w.rooms, w.info);
    const before = used;
    watch(office, w.rooms[0], 20000);
    w = world({ t1: "done" });
    office.sync(w.rooms, w.info);
    watch(office, w.rooms[0], 3000);
    expect(used).toBe(before);
  });
});

describe("pictures read ahead", () => {
  const IMG_DIR = new URL("../mods/ai-office/img/", import.meta.url).pathname;
  const models = { t1: { model: "claude-opus-5-5", effort: "max" }, t2: { app: "codex", model: "gpt-6.1-sol", effort: "low" },
    t3: { model: "claude-fable-5-2", effort: "high" } };

  test("every look and headband has every pose, at each size", () => {
    const looks = ["claude-opus", "claude-sonnet", "claude-haiku", "claude-fable", "codex", "other"];
    const names = POSES.flatMap((pose) => [...looks.map((l) => `char/${l}-${pose}`), ...["blue", "white", "red"].map((b) => `band/${b}-${pose}`)]);
    const missing = names.flatMap((n) => ["", "@6x", "@8x"].map((size) => `${n}${size}.png`)).filter((f) => !existsSync(`${IMG_DIR}${f}`));
    expect(missing).toEqual([]);
  });

  test("every pose of each look and headband in the office, the hands and the marks; nothing for an empty office", () => {
    const office = new Office(seeded(12));
    expect(preloadImages(office)).toEqual([]);
    const w = world({ t1: "working", t2: "working", t3: "idle" }, { models });
    office.sync(w.rooms, w.info);
    const names = preloadImages(office);
    // opus・codex・fable、赤と白の鉢巻き、手、飛び出すアイコン、電気スタンド、火・大きい火・電球、影と明かり
    expect(names.length).toBe(3 * POSES.length + 2 * POSES.length + 3 + 4 + 2 + 6 + 3);
    const missing = names.flatMap((n) => ["", "@6x", "@8x"].map((size) => `${n}${size}.png`)).filter((f) => !existsSync(`${IMG_DIR}${f}`));
    expect(missing).toEqual([]);
    expect(names).toContain("char/codex-walk-l-1");
    expect(names).toContain("band/red-raise-0");
    expect(names).toContain("band/white-sit-happy");
    expect(names).toContain("fx-flame-1");
    expect(names).toContain("hands-rest");
    expect(names.filter((n) => n.startsWith("band/blue-"))).toEqual([]); // 鉢巻きの色はいる人の分だけ
  });

  test("whatever a character turns into while it wanders, reads, raises a hand, types and finishes was read ahead", () => {
    const office = new Office(seeded(13));
    const seen = new Set();
    const all = (status) => ({ t1: status, t2: status, t3: status });
    for (const [statuses, acts] of [
      [all("idle"), {}], [all("blocked"), {}], [all("working"), { t1: "read", t2: "read", t3: "read" }], [all("working"), { t1: "edit", t2: "run", t3: "edit" }], [all("done"), {}],
    ]) {
      const w = world(statuses, { acts, models });
      office.sync(w.rooms, w.info);
      for (let t = 0; t < 20000; t += 160) {
        office.tick(160);
        for (const d of drawables(w.rooms[0], office)) if (/^(char|hands|mark|pop|shadow)-/.test(d.id)) seen.add(d.img).add(d.over);
      }
    }
    seen.delete(null);
    seen.delete(undefined);
    const ahead = new Set(preloadImages(office));
    expect([...seen].filter((n) => !ahead.has(n))).toEqual([]);
    // 本当に向きを変え、読み、手を挙げ、座って打ち、終わった
    for (const pose of ["walk-l-", "walk-r-", "read-", "raise-", "sit-0", "sit-happy"]) {
      expect([...seen].some((n) => n.startsWith("char/") && n.includes(pose))).toBe(true);
    }
    for (const other of ["pop-", "fx-flame-0", "fx-flame-max-"]) expect([...seen].some((n) => n.startsWith(other))).toBe(true);
  });
});

describe("wall plates", () => {
  test("a long space name keeps its head and tail around a … (about as long as herdr-ai-office)", () => {
    expect(plateText("herdr-ai-office")).toBe("herdr-ai-office"); // 15 は入る
    expect(plateText("webapp-v2-feature-fix-login")).toBe("webapp-v…x-login");
    expect(plateText("webapp-v2-feature-add-docs")).toBe("webapp-v…dd-docs"); // 頭が同じでも、終わりで見分けられる
    expect(plateText("office-test-3 名前がとても長いスペースで名札とホワイトボードの並びを確かめる部屋")).toBe("office-t…る部屋"); // 全角は 2
    expect(plateText("日本語のスペース名です")).toBe("日本語の…名です");
    expect(plateText("")).toBe("");
  });
});

describe("who sits where", () => {
  const claude = { name: "Claude Code", key: "claude", agent: true };
  test("the seat name is the tab bar's: a given tab name stays, an unnamed tab follows the agent's live title", () => {
    expect(seatName({ tabName: "1", named: null, program: claude, title: "✳ Fix the login bug", address: "t1" })).toBe("Fix the login bug");
    expect(seatName({ tabName: "reviewer", named: true, program: claude, title: "✳ Fix the login bug", address: "t1" })).toBe("reviewer");
    expect(seatName({ tabName: "Claude Code", named: true, program: claude, title: "Fix it", address: "t1" })).toBe("Fix it");
    // 役に立たないタイトル（フォルダの道・アドレス・空）なら、名前のないタブはプログラムの名前
    expect(seatName({ tabName: "1", named: null, program: claude, title: "~/Code/x", address: "t1" })).toBe("Claude Code");
    expect(seatName({ tabName: "1", named: null, program: claude, title: "t1", address: "t1" })).toBe("Claude Code");
    expect(seatName({ tabName: "1", named: null, program: claude, title: "", address: "t1" })).toBe("Claude Code");
  });

  test("the open tab's agents are the ones in the shown space's active tab (all of them when it is split)", () => {
    const spaces = [
      { id: "a", active: false, tabs: [{ id: "a1", active: true }] },
      { id: "b", active: true, tabs: [{ id: "b1", active: false }, { id: "b2", active: true }] },
    ];
    const agents = [
      { address: "t1", tab: "a1" }, // 見ていないスペースの、そこで開いているタブ
      { address: "t2", tab: "b1" },
      { address: "t3", tab: "b2" },
      { address: "t4", tab: "b2" }, // 同じタブを分けている
    ];
    expect([...openAgents(spaces, agents)]).toEqual(["t3", "t4"]);
    expect(openAgents([{ id: "a", active: true, tabs: [] }], agents).size).toBe(0);
    expect(openAgents([], agents).size).toBe(0);
  });

  test("each taken seat has a name plate on the desk; the plate, the laptop and the person share the owner", () => {
    const office = new Office(seeded(9));
    const w = world({ t1: "working", t2: "idle" });
    w.info.get("t1").seatName = "Fix the login bug";
    office.sync(w.rooms, w.info);
    settle(office);
    const d = drawables(w.rooms[0], office);
    const plate = d.find((x) => x.id === "name-0");
    expect(plate).toMatchObject({ plate: "Fix the login bug", owner: "t1", click: { type: "chat", terminal: "t1" }, y: BACK + 10 });
    expect(d.find((x) => x.id === "laptop-0").owner).toBe("t1");
    expect(d.find((x) => x.id === "char-t1").owner).toBe("t1");
    expect(d.find((x) => x.id === "name-1").owner).toBe("t2"); // 席を立っている人の名札も席に残る
    expect(d.find((x) => x.id === "name-2")).toBeUndefined(); // 空いた席には名札がない
    expect(plate.z).toBeGreaterThan(d.find((x) => x.id === "hands-t1").z);
  });
});

// 状態はプログラムが自分で報告するので、雇った直後や、起動の前の確認（Codex のアップデートの確認など）で止まっている人は
// agents() に出てこない。オフィスにはタブの一覧がないので、足さないと見えず、確認にも答えられない
describe("agents that have not reported yet", () => {
  // herdr の panes() の program と同じ形。報告している人だけ agent が true で、確認で止まっている Codex は key が codex でも
  // agent は false（2026-11-20 にオフィスの panes() を書き出して確かめた）
  const claude = { key: "claude", name: "Claude Code", shell: false, agent: true };
  const stuck = (key, name) => ({ key, name, shell: false, agent: false });
  const shell = { key: "shell", name: "zsh", shell: true, agent: false };
  const KEYS = new Set(["claude", "codex", "kiro", "cursor"]); // knownAgents() の key
  const spaces = [
    { id: "a", name: "a", tabs: [{ id: "a1", index: 1, name: "1" }, { id: "a2", index: 2, name: "Codex" }, { id: "a3", index: 3, name: "3" }] },
    { id: "b", name: "b", tabs: [{ id: "b1", index: 1, name: "1" }] },
  ];

  test("a tab's pane running an agent program with no status is added where agents() would list it", () => {
    const agents = [
      { address: "t1", pane: "p1", space: "a", tab: "a1", status: "idle" },
      { address: "t3", pane: "p3", space: "a", tab: "a3", status: "working" },
      { address: "t4", pane: "p4", space: "b", tab: "b1", status: "idle" },
    ];
    const panes = [
      { pane: "p1", terminal: "t1", tab: "a1", status: "idle", app: "claude-code", program: claude, title: "Claude Code" },
      // アップデートの確認で止まっている Codex（シェルから起動したので、タイトルはシェルが付けたコマンド）
      { pane: "p2", terminal: "t2", tab: "a2", status: null, app: null, program: stuck("codex", "Codex"), title: "cd -- ~/x && codex  " },
      { pane: "p3", terminal: "t3", tab: "a3", status: "working", app: "claude-code", program: claude, title: "Claude Code" },
      { pane: "p4", terminal: "t4", tab: "b1", status: "idle", app: "claude-code", program: claude, title: "Claude Code" },
    ];
    const all = withSilent(agents, panes, spaces, KEYS);
    expect(all.map((a) => a.address)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(all[1]).toMatchObject({ address: "t2", pane: "p2", space: "a", space_name: "a", tab: "a2", tab_index: 2, tab_name: "Codex",
      status: null, program: { key: "codex" }, silent: true });
    expect(all.filter((a) => a.silent).length).toBe(1); // 報告している人には付けない
    // 部屋では、報告している人と同じく席に着く（空いた席はいつもいちばん後ろ）
    expect(roomsOf([space("a"), space("b")], all)[0].seats.map((s) => s.agent)).toEqual(["t1", "t2", "t3", null]);
  });

  test("not added: shells and other programs, mod panes, terminals already in agents(), tabs not in any space", () => {
    const agents = [{ address: "t1", pane: "p1", space: "a", tab: "a1", status: "idle" }];
    const panes = [
      { pane: "p1", terminal: "t1", tab: "a1", status: null, program: stuck("codex", "Codex") },
      { pane: "p2", terminal: "t2", tab: "a2", status: null, program: shell },
      { pane: "p5", terminal: "t5", tab: "a2", status: null, program: stuck("nvim", "Neovim") }, // エージェントでないプログラム
      { pane: "p3", terminal: null, mod: "files", tab: "a3", status: null, program: stuck("codex", "Codex") },
      { pane: "p9", terminal: "t9", tab: "gone", status: null, program: stuck("codex", "Codex") },
    ];
    expect(withSilent(agents, panes, spaces, KEYS)).toBe(agents);
  });

  test("until the agent programs are known (an empty set), nobody is added", () => {
    const panes = [{ pane: "p2", terminal: "t2", tab: "a2", status: null, program: stuck("kiro", "Kiro") }];
    expect(withSilent([], panes, spaces, new Set())).toEqual([]);
    expect(withSilent([], panes, spaces)).toEqual([]);
    expect(withSilent([], panes, spaces, KEYS).map((a) => a.address)).toEqual(["t2"]);
  });

  // 雇った人。info は main.js の gather と同じ形（silent のときは status が null）
  const hired = () => {
    const rooms = roomsOf([space("sp1")], [{ address: "t1", space: "sp1", status: null, silent: true }]);
    return { rooms, info: new Map([["t1", { status: null, app: "codex", name: "Codex", silent: true }]]) };
  };
  // main.js と同じく、コマごとに進めてから合わせる
  const step = (office, w, ms) => {
    for (let t = 0; t < ms; t += 250) {
      office.tick(250);
      office.sync(w.rooms, w.info);
    }
  };

  test("stuck before it reports: waits behind its seat, then raises a hand with a ! that shows its terminal", () => {
    const office = new Office(seeded(13));
    const w = hired();
    office.sync(w.rooms, w.info);
    const c = office.chars.get("t1");
    step(office, w, SILENT_MS - 250);
    expect(c.behavior).toBe("wait");
    expect([c.seated, c.x, c.y, c.path.length]).toEqual([false, w.rooms[0].seats[0].cx, LANE_Y, 0]); // 席の後ろに立ったまま
    let d = drawables(w.rooms[0], office);
    expect(d.find((x) => x.id === "char-t1").img).toMatch(/-(stand|blink)$/);
    expect(d.find((x) => x.id === "bubble-t1")).toBeUndefined();
    step(office, w, 250);
    expect(c.behavior).toBe("raise");
    d = drawables(w.rooms[0], office);
    expect(d.find((x) => x.id === "char-t1").img).toMatch(/-raise-[01]$/);
    // 「!」・キャラ・名札・PC は、ふつうの人と同じ chat（そのターミナルで、起動の前の確認に答えられる）
    const talk = { type: "chat", terminal: "t1", name: expect.any(String), machine: null };
    expect(d.find((x) => x.id === "bubble-t1")).toMatchObject({ img: "bubble-alert", click: talk });
    expect(d.find((x) => x.id === "char-t1").click).toEqual(talk);
    expect(d.find((x) => x.id === "name-0").click).toEqual(talk);
    expect(d.find((x) => x.id === "laptop-0").click).toEqual(talk);
    // 確認に答えて報告を始めたら（idle）、ふつうの人と同じくうろうろ
    w.info.set("t1", { status: "idle", app: "codex", name: "Codex" });
    office.sync(w.rooms, w.info);
    expect(c.behavior).toBe("wander");
    expect(c.silentSince).toBeUndefined();
  });

  test("a normal start reports before SILENT_MS: no hand goes up", () => {
    const office = new Office(seeded(14));
    const w = hired();
    office.sync(w.rooms, w.info);
    step(office, w, 1000);
    w.info.set("t1", { status: "idle", app: "codex", name: "Codex" });
    step(office, w, SILENT_MS * 2);
    expect(office.chars.get("t1").behavior).toBe("wander");
  });
});

describe("clockHands", () => {
  const at = (h, m) => clockHands(h * 60 + m); // その場所の 0 時からの分
  test("the hour hand points at the hour (floored), the minute hand moves every 5 minutes", () => {
    expect(at(0, 0)).toEqual({ h: 0, m: 0 });
    expect(at(2, 31)).toEqual({ h: 2, m: 6 });
    expect(at(12, 4)).toEqual({ h: 0, m: 0 });
    expect(at(12, 5)).toEqual({ h: 0, m: 1 });
    expect(at(23, 59)).toEqual({ h: 11, m: 11 });
  });
});

describe("skills", () => {
  test("SKILL.md front matter: plain, quoted, folded, and missing", () => {
    expect(parseSkillFile("---\nname: herdr\ndescription: \"Control Herdr: panes\"\n---\nbody", "dir"))
      .toEqual({ name: "herdr", description: "Control Herdr: panes", invocable: true });
    expect(parseSkillFile("---\nname: x\ndescription: >\n  one\n  two\nuser-invocable: false\n---\n", "dir"))
      .toEqual({ name: "x", description: "one two", invocable: false });
    expect(parseSkillFile("# New Skill\n", "new-skill")).toEqual({ name: "new-skill", description: "", invocable: true });
  });

  test("books line up by source then name, three rows of 13", () => {
    const sk = (id, source) => ({ id, name: id, source, description: "" });
    const sorted = sortSkills([sk("b", "plugin"), sk("z", "user"), sk("a", "codex"), sk("y", "user")]);
    expect(sorted.map((x) => x.id)).toEqual(["y", "z", "b", "a"]);
    const many = Array.from({ length: 41 }, (_, i) => sk(`s${String(i).padStart(2, "0")}`, "user"));
    const { books, more } = shelfBooks(many);
    expect(books).toHaveLength(39);
    expect(more).toBe(2);
    expect(books[0]).toMatchObject({ x: SHELF.left, w: 2 });
    expect(books[0].y + books[0].h).toBe(SHELF.bases[0]);
    expect(books[13].y + books[13].h).toBe(SHELF.bases[1]);
    expect(books[12].x + books[12].w).toBeLessThanOrEqual(SHELF.right);
  });

  test("a used skill matches its book with or without the namespace", () => {
    expect(sameSkill("herdr", "herdr")).toBe(true);
    expect(sameSkill("pdf", "anthropic-skills:pdf")).toBe(true);
    expect(sameSkill("codex:rescue", "codex:rescue")).toBe(true);
    expect(sameSkill("codex:rescue", "other:rescue")).toBe(false);
    expect(sameSkill(null, "herdr")).toBe(false);
  });

  test("reading a skill takes its book off the shelf and shows its name; at the desk the tag stays", () => {
    const office = new Office(seeded(11));
    const skills = sortSkills([{ id: "herdr", name: "herdr", source: "user" }, { id: "codex:rescue", name: "rescue", source: "plugin" }]);
    let w = world({ t1: "working" }, { acts: { t1: "read" } });
    w.info.get("t1").skill = "herdr";
    office.sync(w.rooms, w.info);
    settle(office);
    let d = drawables(w.rooms[0], office, skills);
    expect(d.find((x) => x.id === "shelf")).toBeUndefined(); // 本棚は部屋ではなく資料室に 1 つ
    const shelf = floorDrawables(office, skills)[0];
    expect(shelf.click).toEqual({ type: "skills" });
    expect(shelf.books.map((b) => b.skill.id)).toEqual(["codex:rescue"]); // herdr は読まれているので棚にない
    expect(d.find((x) => x.id === "tag-t1")).toMatchObject({ text: "herdr" });
    // 調べ終わって席で作業（skill はターンが終わるまで残る）
    w = world({ t1: "working" }, { acts: { t1: "edit" } });
    w.info.get("t1").skill = "herdr";
    office.sync(w.rooms, w.info);
    settle(office);
    d = drawables(w.rooms[0], office, skills);
    expect(floorDrawables(office, skills)[0].books).toHaveLength(2);
    expect(d.find((x) => x.id === "tag-t1")).toMatchObject({ text: "herdr" });
  });
});

describe("skill errands", () => {
  // 部屋を並べてから、t1 の情報を少しずつ変えて同期する
  function floorWorld(extra = {}) {
    const w = world({ t1: "working" }, { acts: { t1: "edit" } });
    Object.assign(w.info.get("t1"), extra);
    return { rooms: layoutFloor(w.rooms, 1000).rooms.filter((r) => !r.newRoom), info: w.info };
  }
  const atLibrary = (office, rooms) => {
    const c = office.chars.get("t1");
    return c.x + rooms[0].ox === LIBRARY[0].x && c.y + rooms[0].oy === LIBRARY[0].y;
  };
  const runUntil = (office, done, ms = 60000) => {
    for (let t = 0; t < ms && !done(); t += 160) office.tick(160);
    return done();
  };

  test("using a skill sends them to the library even while the agent moves on, then they run back", () => {
    const office = new Office(seeded(13));
    let w = floorWorld();
    office.sync(w.rooms, w.info);
    const c = office.chars.get("t1");
    expect(c.seated).toBe(true);
    // skill を使った（エージェントはもう次のツール: act は edit のまま）
    w = floorWorld({ skill: "herdr", skillAt: "100" });
    office.sync(w.rooms, w.info);
    expect([c.behavior, c.run, c.seated]).toEqual(["read", true, false]);
    expect(runUntil(office, () => atLibrary(office, w.rooms))).toBe(true);
    office.sync(w.rooms, w.info); // 着いても、状態（working・edit）に引き戻されない
    expect(c.behavior).toBe("read");
    const d = drawables(w.rooms[0], office, []);
    expect(d.find((x) => x.id === "tag-t1")).toMatchObject({ text: "herdr" });
    // 読み終わったら席へ戻ってタイピング
    for (let t = 0; t < ERRAND_READ_MS + 160; t += 160) office.tick(160);
    expect(c.errand).toBeNull();
    expect(c.run).toBe(true);
    expect(runUntil(office, () => c.seated)).toBe(true);
    expect(c.behavior).toBe("type");
  });

  test("plain research trips to the library run too, and so does the way back", () => {
    const office = new Office(seeded(16));
    let w = floorWorld();
    office.sync(w.rooms, w.info);
    const c = office.chars.get("t1");
    w = floorWorld({ act: "read" });
    office.sync(w.rooms, w.info);
    expect([c.behavior, c.run]).toEqual(["read", true]);
    expect(runUntil(office, () => atLibrary(office, w.rooms))).toBe(true);
    w = floorWorld({ act: "edit" });
    office.sync(w.rooms, w.info);
    expect([c.behavior, c.run]).toEqual(["type", true]);
  });

  test("the value seen first is not an event; the same skill used again is", () => {
    const office = new Office(seeded(14));
    let w = floorWorld({ skill: "herdr", skillAt: "100" });
    office.sync(w.rooms, w.info);
    const c = office.chars.get("t1");
    expect(c.errand ?? null).toBeNull();
    w = floorWorld({ skill: "herdr", skillAt: "101" });
    office.sync(w.rooms, w.info);
    expect(c.errand).toMatchObject({ skill: "herdr" });
  });

  test("a question cuts the errand short: they raise a hand at once", () => {
    const office = new Office(seeded(15));
    let w = floorWorld();
    office.sync(w.rooms, w.info);
    w = floorWorld({ skill: "herdr", skillAt: "100" });
    office.sync(w.rooms, w.info);
    w = floorWorld({ skill: "herdr", skillAt: "100", status: "blocked" });
    office.sync(w.rooms, w.info);
    const c = office.chars.get("t1");
    expect(c.errand).toBeNull();
    expect(c.behavior).toBe("raise");
  });
});

describe("talking to another agent (hc send)", () => {
  // 部屋 a に t1（作業中）、部屋 b に t2（待機、タブの名前 reviewer）と t3（作業中）。extra で t1 などの情報を足す
  function talkWorld(width, extra = {}) {
    const agents = [agent("t1", "a", "working"), agent("t2", "b", "idle"), agent("t3", "b", "working")];
    const rooms = layoutFloor(roomsOf([space("a"), space("b")], agents), width).rooms.filter((r) => !r.newRoom);
    const info = new Map(agents.map((x) => [x.address, {
      status: x.status, app: x.app, act: "edit", tname: null, tab: x.address === "t2" ? "reviewer" : "1", ...extra[x.address],
    }]));
    return { rooms, info };
  }
  const start = (office, width = 1000) => {
    office.sync(...Object.values(talkWorld(width)));
    for (let t = 0; t < 3000; t += 160) office.tick(160);
  };
  const runUntil = (office, done, ms = 60000) => {
    for (let t = 0; t < ms && !done(); t += 160) office.tick(160);
    return done();
  };
  const arrived = (c) => c.errand?.left != null && !c.path.length;
  const sync = (office, width, extra) => {
    const w = talkWorld(width, extra);
    office.sync(w.rooms, w.info);
    return w;
  };

  test("the sender runs to the other room, says what it sent, hears back, and runs to its seat", () => {
    const office = new Office(seeded(21));
    start(office);
    const w = sync(office, 1000, { t1: { talk: "t3", talkAt: "1", talkText: "Please review src/x.rs only" } });
    const c = office.chars.get("t1");
    expect(c.errand).toMatchObject({ kind: "talk", to: "t3", text: "Please review src/x.rs only" });
    expect([c.behavior, c.run, c.seated]).toEqual(["visit", true, false]);
    expect(runUntil(office, () => arrived(c))).toBe(true);
    // t3 は座って作業中: その椅子の後ろの通路（右）に立ち、t3 の方を向く
    const b = w.rooms[1];
    expect(office.global(c)).toEqual({ x: b.ox + b.seats[1].cx + 12, y: b.oy + LANE_Y });
    expect(c.facing).toBe("l");
    // 話しかけた人の番: 送った文の札。相手の番: 相手に「…」
    expect(drawables(w.rooms[0], office).find((d) => d.id === "tag-t1")).toMatchObject({ text: "Please review…" });
    for (let t = 0; t < TALK_TURN_MS; t += 160) office.tick(160);
    expect(drawables(b, office).find((d) => d.id === "talk-t3")?.img).toBe("bubble-talk");
    expect(drawables(w.rooms[0], office).find((d) => d.id === "tag-t1")).toBeUndefined();
    // 話し終わったら、小走りで自分の席へ戻って座る
    for (let t = 0; t < TALK_MS; t += 160) office.tick(160);
    expect(c.errand).toBeNull();
    expect(c.run).toBe(true);
    expect(runUntil(office, () => c.seated)).toBe(true);
    expect(c.x).toBe(w.rooms[0].seats[0].cx);
  });

  test("within one room: along the lane behind the desk, never leaving the room", () => {
    const office = new Office(seeded(29));
    start(office);
    // b の t3（右の席）が、同じ部屋の t2（左の席、作業中で座っている）へ話しかける。帰りは自分の席へ
    const w = sync(office, 1000, { t2: { status: "working" }, t3: { talk: "reviewer", talkAt: "1", talkText: "ここ見て" } });
    const b = w.rooms[1];
    const c = office.chars.get("t3");
    expect(c.errand).toMatchObject({ kind: "talk", to: "t2" });
    const inRoom = () => roomAt(w.rooms, office.global(c))?.id === "b";
    let stayed = true;
    expect(runUntil(office, () => {
      if (!inRoom()) stayed = false;
      return arrived(c);
    })).toBe(true);
    expect(office.global(c)).toEqual({ x: b.ox + b.seats[0].cx + 12, y: b.oy + LANE_Y });
    expect(c.facing).toBe("l");
    // t2 がまだ席へ戻る途中なら、座るまで待ってから話しだす（待っている間は札も吹き出しも出さず、話す時間も減らない）
    const t2 = office.chars.get("t2");
    expect(t2.path.length).toBeGreaterThan(0); // この乱数の種では、t3 が着いたとき t2 はまだ歩いている
    expect(drawables(b, office).find((d) => d.id === "tag-t3")).toBeUndefined();
    const left = c.errand.left;
    office.tick(160);
    expect(c.errand.left).toBe(left);
    expect(runUntil(office, () => t2.seated)).toBe(true);
    expect(drawables(b, office).find((d) => d.id === "tag-t3")).toMatchObject({ text: "ここ見て" });
    for (let t = 0; t < TALK_TURN_MS; t += 160) office.tick(160);
    expect(drawables(b, office).find((d) => d.id === "talk-t2")?.img).toBe("bubble-talk");
    for (let t = 0; t < TALK_MS; t += 160) office.tick(160);
    expect(runUntil(office, () => {
      if (!inRoom()) stayed = false;
      return c.seated;
    })).toBe(true);
    expect(stayed).toBe(true);
    expect(c.x).toBe(b.seats[1].cx);
  });

  test("rooms in different rows: through the hallway, to the same spot", () => {
    const office = new Office(seeded(22));
    start(office, 300);
    const w = sync(office, 300, { t1: { talk: "t3", talkAt: "1" } });
    const c = office.chars.get("t1");
    expect(w.rooms[1].oy).toBe(ROOM_H);
    let hallway = false;
    expect(runUntil(office, () => {
      if (office.global(c).x < HALL_W) hallway = true;
      return arrived(c);
    })).toBe(true);
    expect(hallway).toBe(true);
    expect(office.global(c)).toEqual({ x: w.rooms[1].ox + w.rooms[1].seats[1].cx + 12, y: ROOM_H + LANE_Y });
    // 文が分からなければ、話しかけた人も「…」
    expect(drawables(w.rooms[0], office).find((d) => d.id === "talk-t1")?.img).toBe("bubble-talk");
  });

  test("the other agent is found by address, hc name or tab name; self and strangers are no-ops", () => {
    const office = new Office(seeded(23));
    start(office);
    sync(office, 1000, { t1: { talk: "reviewer", talkAt: "1" } });
    expect(office.chars.get("t1").errand?.to).toBe("t2");
    sync(office, 1000, { t1: { talk: "rev3", talkAt: "2" }, t3: { tname: "rev3" } });
    expect(office.chars.get("t1").errand?.to).toBe("t3");
    const other = new Office(seeded(24));
    start(other);
    sync(other, 1000, { t1: { talk: "t1", talkAt: "1" } });
    sync(other, 1000, { t1: { talk: "nobody", talkAt: "2" } });
    expect(other.chars.get("t1").errand ?? null).toBeNull();
    expect(other.chars.get("t1").behavior).toBe("type");
  });

  test("an idle agent that starts working on the message is followed to its seat", () => {
    const office = new Office(seeded(25));
    start(office);
    sync(office, 1000, { t1: { talk: "t2", talkAt: "1" } });
    const c = office.chars.get("t1");
    const before = { ...c.errand.spot };
    // 届いた依頼で t2 が作業を始めると、席へ戻って座る。話しかけた人はそちらへ行き直す
    const w = sync(office, 1000, { t1: { talk: "t2", talkAt: "1" }, t2: { status: "working" } });
    const b = w.rooms[1];
    expect(c.errand.spot).toEqual({ x: b.ox + b.seats[0].cx + 12, y: b.oy + LANE_Y });
    expect(c.errand.spot).not.toEqual(before);
    expect(runUntil(office, () => arrived(c))).toBe(true);
    expect(office.global(c)).toEqual(c.errand.spot);
  });

  test("a wandering agent being visited does not walk off", () => {
    const office = new Office(seeded(26));
    start(office);
    sync(office, 1000, { t1: { talk: "t2", talkAt: "1" } });
    const c = office.chars.get("t1");
    const t2 = office.chars.get("t2");
    runUntil(office, () => !t2.path.length); // 歩いている途中なら、その行き先までは歩く
    const at = { x: t2.x, y: t2.y };
    expect(runUntil(office, () => arrived(c))).toBe(true);
    expect({ x: t2.x, y: t2.y }).toEqual(at);
  });

  test("both hooks report the same message: one visit; a later message is a new one", () => {
    const office = new Office(seeded(27));
    start(office);
    sync(office, 1000, { t1: { talk: "t3", talkAt: "1", talkText: "hi" } });
    const c = office.chars.get("t1");
    const errand = c.errand;
    // 少しあとで、受け取った t3 のフックも同じ話しかけを書く
    for (let t = 0; t < 2000; t += 160) office.tick(160);
    sync(office, 1000, { t1: { talk: "t3", talkAt: "1", talkText: "hi" }, t3: { heard: "t1", heardAt: "9", heardText: "hi" } });
    expect(c.errand).toBe(errand);
    // 受け取った側だけ（送った人にフックがない: Codex など）でも行く。ただし、行ったばかりの 2 人は数えない
    runUntil(office, () => c.seated, 60000);
    for (let t = 0; t < TALK_DEDUP_MS; t += 160) office.tick(160);
    sync(office, 1000, { t1: { talk: "t3", talkAt: "1" }, t3: { heard: "t1", heardAt: "10", heardText: "again" } });
    expect(c.errand).toMatchObject({ kind: "talk", to: "t3", text: "again" });
  });

  test("a question cuts the visit short, and a blocked agent does not set out", () => {
    const office = new Office(seeded(28));
    start(office);
    sync(office, 1000, { t1: { talk: "t3", talkAt: "1" } });
    const w = sync(office, 1000, { t1: { talk: "t3", talkAt: "1", status: "blocked", kind: "question" } });
    const c = office.chars.get("t1");
    expect(c.errand).toBeNull();
    expect(c.behavior).toBe("raise");
    expect(runUntil(office, () => !c.path.length)).toBe(true);
    expect(office.global(c)).toEqual({ x: w.rooms[0].ox + w.rooms[0].seats[0].cx, y: LANE_Y });
    sync(office, 1000, { t1: { talk: "t3", talkAt: "2", status: "blocked", kind: "question" } });
    expect(c.errand).toBeNull();
  });

  test("the label is cut short", () => {
    expect(talkLabel("  short\n text ")).toBe("short text");
    expect(talkLabel("レビューをお願いします。src/x.rs だけ")).toBe("レビューをお願いします。s…");
  });
});

describe("themes from the themes/ folder", () => {
  test("the bundled themes load in their order, with their own pictures where they differ", () => {
    const bundled = themeList().filter((t) => t.name !== "open"); // open はこのファイルで足した、手前の開いた部屋
    expect(bundled.map((t) => [t.name, inLang(t.label)])).toEqual([["modern", "モダン"], ["classic", "和風"]]);
    const [modern, classic] = bundled;
    expect(modern.IMAGES.wall).toEqual({ src: "mods/ai-office/themes/modern/wall.png", w: 512, h: 30 });
    expect(modern.IMAGES.glass).toMatchObject({ w: 24, h: 14 });
    expect(modern.IMAGES.floor.src).toBe("mods/ai-office/img/floor.png"); // modern の床は既定の絵
    // classic（和風）は、机の位置も部屋の形も modern と同じで、絵はみな自分のもの（畳・縁側・板の廊下・障子の壁と障子戸）
    for (const key of ["ROOM_H", "WALL_H", "LANE_Y", "BACK", "BOX_H", "GLASS"]) expect(classic[key]).toEqual(modern[key]);
    expect(Object.values(classic.IMAGES).every((img) => img.src.startsWith("mods/ai-office/themes/classic/"))).toBe(true);
    expect(classic.IMAGES.floor).toMatchObject({ w: 512, h: classic.ROOM_H }); // 畳の継ぎ目が、どの列でも同じ所に来る
    expect(bundled.map((t) => t.WINDOW)).toEqual(["window-slide", "window-wood"]); // 窓: modern はアルミ、classic は木の枠
    const img = new URL("../mods/ai-office/img/", import.meta.url).pathname;
    for (const frame of Object.values(WINDOW_FRAMES)) expect(existsSync(`${img}${frame}.png`)).toBe(true);
  });

  test("pngSize reads the picture size (a quarter of the PNG) and refuses what is not a PNG", () => {
    expect(pngSize(readFileSync(`${THEMES_DIR}modern/glass-door.png`))).toEqual({ w: 20, h: 16 });
    expect(pngSize(readFileSync(`${THEMES_DIR}modern/glass-door-panel.png`))).toEqual({ w: 16, h: 14 });
    expect(pngSize(new TextEncoder().encode("not a png at all, really"))).toBeNull();
  });

  test("a broken theme is refused, with the reasons", () => {
    const json = themeJson("modern");
    const sizes = themeSizes("modern", json);
    const problems = (change) => {
      const copy = structuredClone(json);
      change(copy);
      return readTheme("broken", copy, sizes).problems.join(" / ");
    };
    expect(problems(() => {})).toBe("");
    expect(problems((j) => { j.room.deskBack = 70; })).toContain("ガラス"); // 机がガラスに重なる
    expect(problems((j) => { delete j.images.door; })).toContain("images.door");
    expect(problems((j) => { j.room.hallSide = "door"; })).toContain("room.hallSide");
    expect(problems((j) => { j.window = "round"; })).toContain("window");
    expect(problems((j) => { j.room.lane = 60; })).toContain("room.lane");
    expect(problems((j) => { j.images.wall = "missing.png"; })).toContain("読めない");
    const open = structuredClone(OPEN);
    open.room.wall = 30; // 既定の壁の絵は 36
    expect(readTheme("broken", open, {}).problems.join(" / ")).toContain("壁の絵の高さ");
    // 家具: 机は img/ と同じ大きさ、椅子は空いた席の椅子と同じ大きさで、幅 24 まで、上の端は机の奥の通路より下
    expect(problems((j) => { j.images["desk-m"] = "glass.png"; })).toContain("images.desk-m"); // 24 x 14
    expect(problems((j) => { j.images.chair = "glass-door-panel.png"; j.images["chair-free"] = "glass-door-panel.png"; }))
      .toContain("room.lane"); // 16 x 14 は、上の端が机の奥の通路（机の奥の縁の 14 上）にかかる
    expect(problems((j) => { j.images.chair = "corridor.png"; j.images["chair-free"] = "corridor.png"; }))
      .toContain("images.chair"); // 幅 512
    const wa = themeJson("classic");
    const waSizes = themeSizes("classic", wa);
    expect(readTheme("wa", wa, waSizes).problems).toEqual([]);
    delete wa.images["chair-free"]; // 座布団（20 x 9）と、img/ の空いた席の椅子（14 x 9）では大きさが違う
    expect(readTheme("wa", wa, waSizes).problems.join(" / ")).toContain("images.chair-free");
  });

  test("a theme from the user's folder points its pictures there", () => {
    const json = themeJson("modern");
    const { theme } = readTheme("mine", json, themeSizes("modern", json), "ai-office-themes/mine");
    expect(theme.IMAGES.wall.src).toBe("ai-office-themes/mine/wall.png");
    expect(theme.IMAGES.floor.src).toBe("mods/ai-office/img/floor.png");
  });
});

describe("modern theme", () => {
  beforeAll(() => useTheme("modern"));
  afterAll(() => useTheme("open"));

  test("a row is lower (the room down to the glass, then the corridor), and the open-front theme comes back unchanged", () => {
    expect(geometry().THEME).toBe("modern");
    expect({ ROOM_H, WALL_H, glassBottom: GLASS.y + GLASS.h }).toEqual({ ROOM_H: 116, WALL_H: 30, glassBottom: 100 });
    expect(SHELF.y).toBe(8);
    useTheme("open");
    expect({ ROOM_H, WALL_H, LANE_Y, BACK, CORRIDOR_Y, PART_END, FRONT_Y })
      .toEqual({ ROOM_H: 140, WALL_H: 36, LANE_Y: 54, BACK: 74, CORRIDOR_Y: 118, PART_END: 96, FRONT_Y: [104, 132] });
    expect(GLASS).toBeNull();
    expect(LIBRARY[0]).toEqual({ x: 22, y: 66 });
    expect(SHELF.y).toBe(14);
    expect(useTheme("no-such-theme")).toBe("modern");
  });

  test("leaving the room goes through the door on the left, never past the right end of the desk", () => {
    const room = roomOf(space("sp1"), [agent("t1", "sp1"), agent("t2", "sp1")]);
    const path = planPath(room, { x: 60, y: LANE_Y }, { x: room.w - 20, y: CORRIDOR_Y });
    expect(path).toEqual([{ x: LEFT_PASS, y: LANE_Y }, { x: LEFT_PASS, y: CORRIDOR_Y }, { x: room.w - 20, y: CORRIDOR_Y }]);
    expect(path.some((p) => p.x === room.rightPass)).toBe(false);
  });

  test("to the next room on the right: out of the left door, along the corridor, in by its door", () => {
    const rooms = layoutFloor(roomsOf([space("a"), space("b")], [agent("t1", "a"), agent("t2", "b")]), 1000).rooms
      .filter((r) => !r.newRoom);
    const [a, b] = rooms;
    expect(b.oy).toBe(a.oy);
    const from = { x: a.ox + 60, y: a.oy + LANE_Y };
    const to = { x: b.ox + 60, y: b.oy + LANE_Y };
    const path = floorPath(rooms, from, to);
    expect(path[0]).toEqual({ x: a.ox + LEFT_PASS, y: a.oy + LANE_Y });
    expect(path).toContainEqual({ x: a.ox + LEFT_PASS, y: a.oy + CORRIDOR_Y });
    expect(path).toContainEqual({ x: b.ox + LEFT_PASS, y: b.oy + CORRIDOR_Y });
    expect(path.at(-1)).toEqual(to);
    expect(path.some((p) => p.x === a.ox + a.rightPass)).toBe(false);
  });

  test("wandering stays in the room: behind the desk, or on the floor right of the desk (not in the corridor)", () => {
    const office = new Office(seeded(3));
    const room = roomOf(space("sp1"), [agent("t1", "sp1")]);
    const where = new Set();
    for (let i = 0; i < 60; i++) {
      const p = office.wanderTarget(room);
      if (p.y === LANE_Y) where.add("lane");
      else if (p.x >= room.rightPass && p.x <= room.w - 28 && p.y > BACK && p.y < GLASS.y) where.add("right of the desk");
      else where.add(`bad ${p.x},${p.y}`);
    }
    expect([...where].sort()).toEqual(["lane", "right of the desk"]);
    // 机の右へは机の奥の通路から回り込み、机の前は通らない。そこから廊下へは、通路に戻って左の扉から
    const side = { x: room.rightPass + 4, y: BACK + 10 };
    expect(planPath(room, { x: 40, y: LANE_Y }, side)).toEqual([{ x: side.x, y: LANE_Y }, side]);
    expect(planPath(room, side, { x: 60, y: CORRIDOR_Y }))
      .toEqual([{ x: side.x, y: LANE_Y }, { x: LEFT_PASS, y: LANE_Y }, { x: LEFT_PASS, y: CORRIDOR_Y }, { x: 60, y: CORRIDOR_Y }]);
  });

  test("a full desk leaves no floor on the right: wandering is only behind the desk", () => {
    const office = new Office(seeded(5));
    const room = roomOf(space("sp1"), Array.from({ length: 6 }, (_, i) => agent(`t${i}`, "sp1")));
    for (let i = 0; i < 30; i++) expect(office.wanderTarget(room).y).toBe(LANE_Y);
  });

  test("the glass is in front of the desk, the plant and the sitters, and behind people in the corridor", () => {
    const { rooms, info } = world({ t1: "idle", t2: "working" });
    const office = new Office(seeded(1));
    office.sync(rooms, info);
    settle(office);
    const c = office.chars.get("t1");
    Object.assign(c, { x: 60, y: 110, path: [] }); // 横の廊下に立っている
    const out = drawables(rooms[0], office);
    const z = (id) => out.find((d) => d.id === id).z;
    expect(z("desk-0")).toBeLessThan(z("glass"));
    expect(z("plant")).toBeLessThan(z("glass"));
    expect(z("char-t2")).toBeLessThan(z("glass")); // 席で作業している
    expect(z("char-t1")).toBeGreaterThan(z("glass"));
    expect(out.find((d) => d.id === "glass")).toMatchObject({ tile: 24, x: LEFT_PASS + 8, y: GLASS.y, h: GLASS.h });
    useTheme("open");
    expect(drawables(rooms[0], office).some((d) => ["glass", "glass-door", "glass-door-panel"].includes(d.img))).toBe(false);
    useTheme("modern");
  });

  // 自動ドアの戸の x: 閉まっていると柱のあいだ（扉の左の柱 + 2）、開ききると DOOR_SLIDE 右
  const DOOR_X = LEFT_PASS - 10 + 2;
  const panelX = (room, office) => drawables(room, office).find((d) => d.id === "glass-door-panel").x;

  // c を道に沿って歩かせる（160ms ごとに tick）。コマごとに、足元が戸口のガラスの段（柱のあいだ、ガラスの上から下）に
  // あったら、その部屋の戸の開き具合を集める。moving: 戸が開け閉めの途中だったコマがあったか
  function walk(office, c, path, { run = false } = {}) {
    Object.assign(c, { path, run, seated: false });
    const seen = [];
    let moving = false;
    for (let t = 0; t < 60000 && c.path.length; t += 160) {
      office.tick(160);
      moving ||= doorsMoving(office);
      const p = office.global(c);
      for (const r of office.rooms) {
        const { ox = HALL_W, oy = 0 } = r;
        if (Math.abs(p.x - (ox + LEFT_PASS)) <= 8 && p.y >= oy + GLASS.y && p.y <= oy + GLASS.y + GLASS.h) {
          seen.push({ room: r.id, open: office.doors.get(r.id)?.open ?? 0 });
        }
      }
    }
    return { seen, moving };
  }

  test("the glass door is an automatic door: closed, fully open while someone goes through (walking or running), then closed", () => {
    const { rooms, info } = world({ t1: "working" });
    const office = new Office(seeded(1));
    office.sync(rooms, info);
    settle(office);
    const room = rooms[0];
    expect(panelX(room, office)).toBe(DOOR_X);
    expect(doorsMoving(office)).toBe(false);
    const out = drawables(room, office);
    const z = (id) => out.find((d) => d.id === id).z;
    expect(z("glass")).toBeLessThan(z("glass-door-panel")); // 戸はガラスの手前、柱の奥（開くと柱の後ろを通る）
    expect(z("glass-door-panel")).toBeLessThan(z("glass-door"));
    const c = office.chars.get("t1");
    for (const run of [false, true]) {
      Object.assign(c, { x: LEFT_PASS, y: LANE_Y });
      const leaving = walk(office, c, planPath(room, c, { x: room.w - 20, y: CORRIDOR_Y }), { run }); // 左の扉から横の廊下へ
      expect(leaving.seen.length).toBeGreaterThan(0);
      expect(leaving.seen.every((s) => s.open === 1)).toBe(true);
      expect(leaving.moving).toBe(true);
      expect(panelX(room, office)).toBe(DOOR_X); // 廊下を歩いているうちに閉まった
      const coming = walk(office, c, planPath(room, c, { x: LEFT_PASS + 30, y: LANE_Y }), { run }); // 廊下から扉を通って中へ
      expect(coming.seen.length).toBeGreaterThan(0);
      expect(coming.seen.every((s) => s.open === 1)).toBe(true);
      for (let t = 0; t < DOOR_HOLD_MS + DOOR_MS + 320; t += 160) office.tick(160);
      expect(panelX(room, office)).toBe(DOOR_X);
      expect(doorsMoving(office)).toBe(false);
    }
    // 開いている途中の戸は、開き具合に合わせて右へ（開ききると右の柱の向こう）
    office.doors.set(room.id, { open: 1, hold: DOOR_HOLD_MS });
    expect(panelX(room, office)).toBe(DOOR_X + DOOR_SLIDE);
    office.doors.set(room.id, { open: 0.5, hold: DOOR_HOLD_MS });
    expect(panelX(room, office)).toBe(DOOR_X + DOOR_SLIDE / 2);
    expect(doorsMoving(office)).toBe(true);
  });

  test("walking along the corridor past the door, or standing at the top of the aisle, does not open it", () => {
    const { rooms, info } = world({ t1: "working" });
    const office = new Office(seeded(1));
    office.sync(rooms, info);
    settle(office);
    const room = rooms[0];
    const c = office.chars.get("t1");
    Object.assign(c, { x: room.w - 20, y: CORRIDOR_Y });
    Object.assign(c, { path: planPath(room, c, { x: -30, y: CORRIDOR_Y }), seated: false }); // 廊下をまっすぐ資料室の方へ
    let opened = 0;
    for (let t = 0; t < 30000 && c.path.length; t += 160) {
      office.tick(160);
      opened = Math.max(opened, office.doors.get(room.id)?.open ?? 0);
    }
    expect(c.x).toBe(-30);
    expect(opened).toBe(0);
    Object.assign(c, { x: LEFT_PASS, y: LANE_Y, path: [] }); // 机の奥の通路の左端（扉へ下りる通り道の上）に立っている
    for (let t = 0; t < 3000; t += 160) office.tick(160);
    expect(office.doors.get(room.id).open).toBe(0);
  });

  test("someone visiting the next room opens their own door on the way out and that room's door on the way in", () => {
    const rooms = layoutFloor(roomsOf([space("a"), space("b")], [agent("t1", "a", "working"), agent("t2", "b", "working")]), 1000)
      .rooms.filter((r) => !r.newRoom);
    const info = new Map(["t1", "t2"].map((a) => [a, { status: "working", app: "claude-code" }]));
    const office = new Office(seeded(1));
    office.sync(rooms, info);
    settle(office);
    const [a, b] = rooms;
    expect(b.oy).toBe(a.oy);
    const c = office.chars.get("t1");
    Object.assign(c, { x: 60, y: LANE_Y });
    const { seen } = walk(office, c, office.route(c, office.local(c, { x: b.ox + 60, y: b.oy + LANE_Y })));
    expect([...new Set(seen.map((s) => s.room))]).toEqual(["a", "b"]);
    expect(seen.every((s) => s.open === 1)).toBe(true);
  });

  test("classic (和風) has the same rooms, with shoji for the glass, a shoji door that slides the same way, and low tables and cushions", () => {
    useTheme("classic");
    try {
      const { rooms, info } = world({ t1: "working" });
      const office = new Office(seeded(1));
      office.sync(rooms, info);
      settle(office);
      const room = rooms[0];
      const out = drawables(room, office);
      expect(out.find((d) => d.id === "glass")).toMatchObject({ src: "mods/ai-office/themes/classic/shoji.png", y: GLASS.y });
      expect(out.find((d) => d.id === "glass-door-panel"))
        .toMatchObject({ src: "mods/ai-office/themes/classic/shoji-door-panel.png", x: DOOR_X });
      // 机と椅子は座卓と座布団（机と同じ大きさ。座布団は 20 x 13 で、席の真ん中に、下の端を机の奥の縁にそろえる）
      const wa = (file) => `mods/ai-office/themes/classic/${file}.png`;
      const [mine, free] = room.seats;
      expect(out.find((d) => d.id === "desk-l")).toMatchObject({ src: wa("zataku-l"), w: 8, h: 21 });
      expect(out.find((d) => d.id === "desk-0")).toMatchObject({ src: wa("zataku-m"), w: 24, h: 21 });
      expect(out.find((d) => d.id === "desk-r")).toMatchObject({ src: wa("zataku-r"), w: 8, h: 21 });
      expect(out.find((d) => d.id === "chair-0")).toMatchObject({ src: wa("zabuton"), x: mine.cx - 10, y: BACK - 13, w: 20, h: 13 });
      expect(BACK - 13).toBeGreaterThan(LANE_Y); // 座布団の奥の端は、机の奥の通路を歩く人の足より下
      expect(out.find((d) => d.id === `chair-${free.i}`)).toMatchObject({ img: "chair-free", src: wa("zabuton-free"), x: free.cx - 10 });
      const c = office.chars.get("t1");
      Object.assign(c, { x: LEFT_PASS, y: LANE_Y });
      const { seen, moving } = walk(office, c, planPath(room, c, { x: room.w - 20, y: CORRIDOR_Y }));
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((s) => s.open === 1)).toBe(true);
      expect(moving).toBe(true);
    } finally {
      useTheme("modern");
    }
    // modern は img/ の机と椅子のまま（src なし。椅子は幅 14）
    const { rooms, info } = world({ t1: "working" });
    const office = new Office(seeded(1));
    office.sync(rooms, info);
    const out = drawables(rooms[0], office);
    expect(IMAGES.chair).toBeUndefined();
    expect(out.find((d) => d.id === "desk-0").src).toBeUndefined();
    expect(out.find((d) => d.id === "chair-0")).toMatchObject({ img: "chair", x: rooms[0].seats[0].cx - 7, y: BACK - 9, w: 14 });
    expect(out.find((d) => d.id === "chair-0").src).toBeUndefined();
  });

  test("a glass theme without a door panel keeps the door picture as it is (open), and a panel must fit the doorway", () => {
    const json = themeJson("modern");
    const sizes = themeSizes("modern", json);
    const tall = { ...json, images: { ...json.images, doorPanel: "wall.png" } }; // 高さ 30（ガラスは 14）
    expect(readTheme("tall-door", tall, sizes).problems.join(" / ")).toContain("images.doorPanel");
    delete json.images.doorPanel;
    const { theme, problems } = readTheme("modern-open-door", json, sizes);
    expect(problems).toEqual([]);
    addTheme(theme);
    useTheme("modern-open-door");
    try {
      const { rooms, info } = world({ t1: "working" });
      const office = new Office(seeded(1));
      office.sync(rooms, info);
      const c = office.chars.get("t1");
      Object.assign(c, { x: LEFT_PASS, y: LANE_Y });
      walk(office, c, planPath(rooms[0], c, { x: 60, y: CORRIDOR_Y }));
      expect(office.doors.size).toBe(0); // 戸がないので、扉は動かさない
      const out = drawables(rooms[0], office);
      expect(out.some((d) => d.id === "glass-door")).toBe(true);
      expect(out.some((d) => d.id === "glass-door-panel")).toBe(false);
    } finally {
      useTheme("modern");
    }
  });
});
