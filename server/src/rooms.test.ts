import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { MAX_PLAYERS_PER_ROOM, MAX_SPECTATORS_PER_ROOM, SAMPLE_QUIZ } from "@quiz/shared";
import { RoomManager } from "./rooms";

const noHooks = () => ({
  onStateChanged() {},
  onPlayerView() {},
  onHostView() {},
});

describe("RoomManager seats", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
  afterEach(() => mock.timers.reset());

  function twoPlayers() {
    const rooms = new RoomManager(noHooks);
    const { room, player: alice } = rooms.create("s-alice", "Alice");
    const joined = rooms.join(room.code, "s-bob", "Bob");
    assert.ok(joined.ok);
    return { rooms, room, alice, bob: joined.player };
  }

  test("every player gets a distinct secret token that is not in the public state", () => {
    const { rooms, room, alice, bob } = twoPlayers();
    assert.ok(alice.token.length >= 20 && alice.token !== bob.token);
    assert.ok(!JSON.stringify(rooms.toState(room)).includes(alice.token));
  });

  test("a disconnected player keeps their seat and score, and can reclaim it with the token", () => {
    const { rooms, room, bob } = twoPlayers();
    bob.score = 450;
    let expired = false;
    rooms.disconnect(room.code, bob.id, 30_000, () => (expired = true));
    assert.equal(rooms.toState(room).players.find((p) => p.id === bob.id)?.connected, false);

    mock.timers.tick(20_000);
    const result = rooms.reconnect(room.code, bob.token, "s-bob-2");
    assert.ok(result.ok);
    assert.equal(result.player.id, bob.id);
    assert.equal(result.player.score, 450);
    assert.equal(result.player.socketId, "s-bob-2");

    mock.timers.tick(60_000);
    assert.equal(expired, false, "grace timer cancelled on reconnect");
  });

  test("the grace period expiring calls back so the player can be removed", () => {
    const { rooms, room, bob } = twoPlayers();
    let expired = false;
    rooms.disconnect(room.code, bob.id, 30_000, () => (expired = true));
    mock.timers.tick(30_000);
    assert.equal(expired, true);
  });

  test("a wrong token or unknown room cannot reclaim a seat", () => {
    const { rooms, room, bob } = twoPlayers();
    rooms.disconnect(room.code, bob.id, 30_000, () => {});
    assert.equal(rooms.reconnect(room.code, "guess", "x").ok, false);
    assert.equal(rooms.reconnect("ZZZZZZ", bob.token, "x").ok, false);
  });

  test("a disconnected host keeps the role during the grace period; it moves on only if they leave", () => {
    const { rooms, room, alice, bob } = twoPlayers();
    rooms.disconnect(room.code, alice.id, 30_000, () => {});
    assert.equal(room.hostId, alice.id);
    rooms.leave(room.code, alice.id);
    assert.equal(room.hostId, bob.id);
  });

  test("host can only be transferred to a connected player", () => {
    const { rooms, room, alice, bob } = twoPlayers();
    rooms.disconnect(room.code, bob.id, 30_000, () => {});
    assert.equal(rooms.transferHost(room, bob.id), false);
    rooms.reconnect(room.code, bob.token, "s-bob-2");
    assert.equal(rooms.transferHost(room, bob.id), true);
    assert.equal(room.hostId, bob.id);
    assert.equal(rooms.transferHost(room, "nobody"), false);
    assert.notEqual(room.hostId, alice.id);
  });

  test("host can't be handed over during a game: the new host would see the answers", () => {
    const { rooms, room, bob } = twoPlayers();
    room.game.setQuiz(SAMPLE_QUIZ);
    assert.equal(room.game.start(), null);
    assert.equal(rooms.transferHost(room, bob.id), false);
  });
});

describe("RoomManager roles", () => {
  test("spectators can join a room that is full of players", () => {
    const rooms = new RoomManager(noHooks);
    const { room } = rooms.create("s-0", "Host");
    for (let i = 0; i < MAX_PLAYERS_PER_ROOM; i++) assert.ok(rooms.join(room.code, `s-${i}`, `P${i}`).ok, "the host does not take a player slot");

    const refused = rooms.join(room.code, "s-x", "Late");
    assert.ok(!refused.ok && /full/.test(refused.error));
    const watcher = rooms.join(room.code, "s-x", "Late", "spectator");
    assert.ok(watcher.ok);
    assert.equal(rooms.toState(room).players.find((p) => p.nickname === "Late")?.role, "spectator");

    // A full room cannot take another player, so the spectator cannot switch.
    assert.match(rooms.setRole(room, watcher.player.id, "player") ?? "", /full/);
  });

  test("spectators are capped separately", () => {
    const rooms = new RoomManager(noHooks);
    const { room } = rooms.create("s-0", "Host");
    for (let i = 0; i < MAX_SPECTATORS_PER_ROOM; i++) {
      assert.ok(rooms.join(room.code, `s-w${i}`, `W${i}`, "spectator").ok);
    }
    assert.ok(!rooms.join(room.code, "s-extra", "Extra", "spectator").ok);
    assert.ok(rooms.join(room.code, "s-p", "Player").ok);
  });

  test("a new host is a spectator if possible, so no player loses their game", () => {
    const rooms = new RoomManager(noHooks);
    const { room, player: host } = rooms.create("s-h", "Host");
    const bob = rooms.join(room.code, "s-b", "Bob");
    const watcher = rooms.join(room.code, "s-w", "Watcher", "spectator");
    assert.ok(watcher.ok && bob.ok);
    rooms.leave(room.code, host.id);
    assert.equal(room.hostId, watcher.player.id);
  });

  test("public listings count players and spectators separately", () => {
    const rooms = new RoomManager(noHooks);
    const { room } = rooms.create("s-h", "Host");
    room.game.updateSettings({ isPublic: true });
    rooms.join(room.code, "s-w", "Watcher", "spectator");
    rooms.join(room.code, "s-p", "Player");
    const [listed] = rooms.listPublic();
    assert.equal(listed?.playerCount, 1, "the host is not counted as a player");
    assert.equal(listed?.spectatorCount, 1);
    assert.equal(listed?.hasPassword, false);
  });
});

describe("RoomManager passwords", () => {
  test("a password room asks for the password and refuses a wrong one", () => {
    const rooms = new RoomManager(noHooks);
    const { room } = rooms.create("s-h", "Host", "open sesame");
    const none = rooms.join(room.code, "s-a", "Ann");
    assert.ok(!none.ok && none.needsPassword);
    const wrong = rooms.join(room.code, "s-a", "Ann", "player", "open sesam");
    assert.ok(!wrong.ok && wrong.needsPassword && /Wrong/.test(wrong.error));
    assert.ok(rooms.join(room.code, "s-a", "Ann", "player", "open sesame").ok);
  });

  test("the password is stored only as a salted hash and never appears in the room state", () => {
    const rooms = new RoomManager(noHooks);
    const a = rooms.create("s-1", "One", "same").room;
    const b = rooms.create("s-2", "Two", "same").room;
    assert.ok(a.password && b.password);
    assert.notDeepEqual(a.password.hash, b.password.hash, "different salts, different hashes");
    const state = JSON.stringify(rooms.toState(a));
    assert.ok(!state.includes("same") && rooms.toState(a).hasPassword);
  });

  test("the host can add or remove the password later", () => {
    const rooms = new RoomManager(noHooks);
    const { room } = rooms.create("s-h", "Host");
    rooms.setPassword(room, "secret");
    assert.ok(!rooms.join(room.code, "s-a", "Ann").ok);
    rooms.setPassword(room, "");
    assert.ok(rooms.join(room.code, "s-a", "Ann").ok);
  });
});
