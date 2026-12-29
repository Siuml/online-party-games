// Run from the repository root with both backends' dependencies already installed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import * as miniflare from "miniflare";
import { drawWerewolfWords } from "../../backend/auth-demo/werewolf-words.js";

const questions = new Map();
for (let i = 0; i < 64; i++) {
  const variants = new Set();
  for (const first of [0.1, 0.9]) {
    for (const second of [0.1, 0.9]) {
      const draws = [(i + 0.5) / 64, first, second];
      const { wolf, civilian, hint } = drawWerewolfWords(() => draws.shift());
      const parts = hint.split(" / ");
      assert.notEqual(wolf, civilian);
      assert.equal(parts.length, 2);
      assert.notEqual(parts[0], parts[1]);
      assert.ok(parts.every(part => part && !part.includes(wolf) && !part.includes(civilian)));
      variants.add(hint);
      questions.set(hint + "\0" + civilian, wolf);
    }
  }
  assert.equal(variants.size, 4, `Question ${i + 1} should have four independent hint combinations`);
}
assert.equal(questions.size, 256);
console.log("PASS: 64 questions, 256 combinations");

async function testRooms(label, send, checksSeat) {
  const endpoint = "/api/werewolf/rooms";
  for (const [wolf, civilian, angel] of [[1, 2, 0], [0, 3, 0], [1, 2, 1]]) {
    const names = Array.from({ length: wolf + civilian + angel + 1 }, (_, i) => `P${i}`);
    const host = names[0];
    const cookies = new Map();
    async function request(path, name, body) {
      const headers = new Headers();
      if (body) headers.set("Content-Type", "application/json");
      if (cookies.has(name)) headers.set("Cookie", cookies.get(name));
      const response = await send(path, {
        method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined
      });
      const cookie = response.headers.get("Set-Cookie");
      if (cookie) cookies.set(name, cookie.split(";", 1)[0]);
      const data = await response.json();
      assert.ok(response.status < 500, JSON.stringify(data));
      return { status: response.status, ...data };
    }
    const created = await request(endpoint, host, {
      host_name: host, wolf_count: wolf, civilian_count: civilian, angel_count: angel, blank_count: 1
    });
    assert.equal(created.ok, true);
    const room = endpoint + "/" + created.room.code;
    for (const name of names.slice(1)) {
      assert.equal((await request(room + "/join", name, { name })).ok, true);
    }
    const started = await request(room + "/start", host, { name: host });
    assert.equal(started.ok, true);
    assert.equal(started.need_words, Boolean(angel));
    assert.equal(started.phase, angel ? "setup" : "discussion");
    const myPath = name => room + "/me?name=" + name;
    const getMe = async name => (await request(myPath(name), name)).me;
    const players = await Promise.all(names.map(getMe));
    const blank = players.find(player => player.role === "blank");
    let answers;
    if (angel) {
      const setter = players.find(player => player.is_word_setter);
      assert.equal(setter.role, "angel");
      assert.ok(players.every(player => player.word === null));
      const words = { wolf_word: "moon", civilian_word: "sun", blank_hint: "space object" };
      assert.equal((await request(room + "/set-words", setter.name, { name: setter.name, ...words })).ok, true);
      assert.equal((await getMe(blank.name)).word, "提示词: " + words.blank_hint);
      answers = { guess_wolf: words.wolf_word, guess_civilian: words.civilian_word };
    } else {
      const hint = blank.word.split(": ")[1];
      const assigned = players.filter(player => player !== blank).map(player => player.word);
      const main = assigned.find(word => assigned.filter(other => other === word).length === civilian);
      const wolfWord = questions.get(hint + "\0" + main);
      assert.ok(wolfWord, "Both clues must come from the assigned main word");
      assert.equal(assigned.filter(word => word === wolfWord).length, wolf);
      assert.equal((await getMe(blank.name)).word, blank.word);
      answers = { guess_wolf: wolf ? wolfWord : "", guess_civilian: main };
    }
    const before = await Promise.all(names.map(getMe));
    assert.ok(before.every(player => player.all_roles === null));
    const guess = await request(room + "/guess", blank.name, { name: blank.name, ...answers });
    assert.equal(guess.correct, true);
    const publicRoom = await request(room);
    assert.equal(publicRoom.room.phase, "finished");
    for (const field of ["wolf_word", "civilian_word", "blank_hint"]) {
      assert.ok(!(field in publicRoom.room));
      assert.ok(publicRoom.players.every(player => !(field in player) && !("word" in player)));
    }
    const after = await Promise.all(names.map(getMe));
    const expected = new Map(before.map(player => [player.name, player.word]));
    const expectedRoles = new Map(after.map(player => [player.name, player.role]));
    for (const viewer of after) {
      assert.equal(viewer.all_roles.length, names.length);
      assert.deepEqual(new Map(viewer.all_roles.map(row => [row.name, row.word])), expected);
      assert.deepEqual(new Map(viewer.all_roles.map(row => [row.name, row.role])), expectedRoles);
    }
    if (checksSeat) {
      assert.equal((await request(myPath(blank.name), "no-seat")).status, 403);
      assert.equal((await request(room + "/replay", host, { name: host })).ok, true);
      assert.ok((await Promise.all(names.map(getMe))).every(player => player.word === null && player.all_roles === null));
      if (wolf && !angel) {
        assert.equal((await request(room + "/start", host, { name: host })).ok, true);
        const nextBlank = (await Promise.all(names.map(getMe))).find(player => player.role === "blank");
        const wrong = await request(room + "/guess", nextBlank.name, {
          name: nextBlank.name, guess_wolf: "no matching wolf word", guess_civilian: "no matching civilian word"
        });
        assert.equal(wrong.correct, false);
        assert.equal((await request(room)).room.phase, "discussion");
        const eliminated = await getMe(nextBlank.name);
        assert.equal(eliminated.alive, false);
        assert.equal(eliminated.all_roles.length, names.length);
        assert.ok(eliminated.all_roles.every(row => !("word" in row)));
      }
    }
    console.log(`PASS ${label}: wolf=${wolf}, angel=${angel}`);
  }
}

const bundle = await build({
  entryPoints: ["cloudflare/src/index.js"], bundle: true, write: false, format: "esm", platform: "browser"
});
const options = {
  modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-12-21", d1Databases: ["DB"]
};
const worker = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions?.(options) ?? options);
try {
  const db = await worker.getD1Database("DB");
  for (const file of ["0001_init.sql", "0009_ww_seat.sql"]) {
    const sql = (await readFile("cloudflare/migrations/" + file, "utf8")).replace(/^--.*$/gm, "");
    await db.batch(sql.split(";").map(part => part.trim()).filter(Boolean).map(part => db.prepare(part)));
  }
  await testRooms("Worker/D1", (path, options) => worker.dispatchFetch("http://localhost" + path, options), true);
} finally {
  await worker.dispose();
}

const legacy = await import("../../backend/auth-demo/qa/lib.mjs");
try {
  await testRooms("Express/SQLite", (path, options) => fetch(legacy.BASE + path, options), false);
} finally {
  legacy.finish();
}
