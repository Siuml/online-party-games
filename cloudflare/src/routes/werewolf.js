import { getCookie, setCookie } from "hono/cookie";

async function digestSeat(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,"0")).join("");
}

function rememberSeat(c, id, token) {
  setCookie(c, "ww_seat_" + id, token, {
    path: "/api/werewolf/rooms", httpOnly: true, sameSite: "Strict",
    secure: new URL(c.req.url).protocol === "https:", maxAge: 7 * 86400
  });
}

async function ownsSeat(c, player) {
  const token = getCookie(c, "ww_seat_" + player.id);
  return !!token && player.seat_hash === await digestSeat(token);
}

async function requireSeat(c, next) {
  if (c.req.path.split("/").length===5 || c.req.path.endsWith("/join") || c.req.path.endsWith("/advance-phase")) return next();
  const name = c.req.method === "GET" ? c.req.query("name") : (await c.req.json().catch(()=>null))?.name;
  if (typeof name !== "string" || !name.trim()) return c.json({ok:false,message:"请输入昵称"},400);
  const player = await c.env.DB.prepare(`SELECT p.id,p.seat_hash FROM ww_players p
    JOIN ww_rooms r ON r.id=p.room_id WHERE r.code=? AND p.name=?`)
    .bind(c.req.param("code"), name).first();
  if (!player) return c.json({ok:false,message:"房间或席位不存在"},404);
  if (player.seat_hash && !(await ownsSeat(c,player))) {
    return c.json({ok:false,message:"请使用原浏览器重新加入"},403);
  }
  c.set("seatId", player.id);
  return next();
}

function registerRoomControls(app) {
  app.post("/api/werewolf/rooms/:code/config", async c=>{
    const {wolf_count:w, civilian_count:v, angel_count:a, blank_count:b}=await c.req.json();
    const error=validateRoleConfig(w,v,a,b);
    if(error || w+v+a+b>100) return c.json({ok:false,message:error||"人数过多"},400);
    const update=await c.env.DB.prepare(`UPDATE ww_rooms SET wolf_count=?,civilian_count=?,angel_count=?,blank_count=?
      WHERE code=? AND phase='waiting'
      AND EXISTS(SELECT 1 FROM ww_players WHERE room_id=ww_rooms.id AND id=? AND is_host=1)
      AND (SELECT COUNT(*) FROM ww_players WHERE room_id=ww_rooms.id)<=?`)
      .bind(w,v,a,b,c.req.param("code"),c.get("seatId"),w+v+a+b).run();
    if(!update.meta.changes) return c.json({ok:false,message:"仅房主可在等待时修改，人数不能少于已入座人数"},409);
    return c.json({ok:true});
  });

  app.post("/api/werewolf/rooms/:code/replay", async c=>{
    const db=c.env.DB;
    const guard=`SELECT id FROM ww_rooms r WHERE code=? AND phase='finished'
      AND EXISTS(SELECT 1 FROM ww_players WHERE room_id=r.id AND id=? AND is_host=1)`;
    const query=sql=>db.prepare(sql).bind(c.req.param("code"),c.get("seatId"));
    const results=await db.batch([
      query(`DELETE FROM ww_votes WHERE room_id IN (${guard})`),
      query(`DELETE FROM ww_night_actions WHERE room_id IN (${guard})`),
      query(`UPDATE ww_players SET role=NULL,alive=1,can_see_roles=0 WHERE room_id IN (${guard})`),
      query(`UPDATE ww_rooms SET phase='waiting',round_num=0,winner=NULL,
        phase_started_at=NULL,phase_duration=0,last_consumed_phase_key='',
        wolf_word='',civilian_word='',civilian_hint='',blank_hint='',pending_blank_name='',
        current_speaker='',speak_round=0,speak_order_json='' WHERE id IN (${guard})`)
    ]);
    if(!results[3].meta.changes) return c.json({ok:false,message:"只有房主可在结算后再来一盘"},409);
    return c.json({ok:true});
  });
}

import { shuffled } from "../lib/shuffle.js";
import { drawWerewolfWords } from "../../../backend/auth-demo/werewolf-words.js";
// Werewolf Game Routes v2 for Cloudflare Workers + D1
// Rules authority: docs/code_artifact.md
import {
  normalizeWord,
  validateRoleConfig,
  generateCode,
  parseSpeakOrder,
  buildSpeakOrderFromPlayers,
  firstAliveInOrder,
  evaluateWinCondition
} from "../lib/werewolf-rules.js";

async function buildSpeakOrder(room, db) {
  const res = await db.prepare("SELECT name, role FROM ww_players WHERE room_id = ? AND alive = 1 ORDER BY id").bind(room.id).all();
  return buildSpeakOrderFromPlayers(res.results || []);
}

async function prepareDiscussionSpeakers(room, db) {
  const res = await db.prepare("SELECT * FROM ww_players WHERE room_id = ?").bind(room.id).all();
  const players = res.results || [];
  let order = parseSpeakOrder(room);
  if (!Array.isArray(order) || order.length === 0) {
    order = buildSpeakOrderFromPlayers(players.filter(p => p.alive));
    await db.prepare("UPDATE ww_rooms SET speak_order_json = ? WHERE id = ?").bind(JSON.stringify(order), room.id).run();
  }
  const current = firstAliveInOrder(order, players);
  await db.prepare("UPDATE ww_rooms SET current_speaker = ?, speak_round = 1 WHERE id = ?").bind(current, room.id).run();
  return current;
}

async function checkWinCondition(room, db) {
  const res = await db.prepare("SELECT * FROM ww_players WHERE room_id = ?").bind(room.id).all();
  const players = res.results || [];
  const outcome = evaluateWinCondition(room, players);
  if (!outcome) return false;

  if (outcome.action === "finished") {
    await db.prepare("UPDATE ww_rooms SET phase = 'finished', winner = ? WHERE id = ?").bind(outcome.winner, room.id).run();
    return true;
  }
  if (outcome.action === "endgame") {
    await db.prepare(
      "UPDATE ww_rooms SET phase = 'endgame', phase_started_at = ?, phase_duration = 30000 WHERE id = ?"
    ).bind(new Date().toISOString(), room.id).run();
    return true;
  }
  return false;
}

async function resolveVoting(room, db) {
  const res = await db.prepare(
    "SELECT target, COUNT(*) as cnt FROM ww_votes WHERE room_id = ? AND round_num = ? GROUP BY target ORDER BY cnt DESC"
  ).bind(room.id, room.round_num).all();
  const votes = res.results || [];

  if (votes.length === 0) {
    if (room.phase === "voting") {
      await db.batch([
        db.prepare("DELETE FROM ww_votes WHERE room_id = ? AND round_num = ?").bind(room.id, room.round_num),
        db.prepare("UPDATE ww_rooms SET phase = 'voting2', phase_started_at = ?, phase_duration = 60000 WHERE id = ?")
          .bind(new Date().toISOString(), room.id)
      ]);
    } else {
      await db.prepare("UPDATE ww_rooms SET phase = 'night', phase_started_at = ?, phase_duration = 30000 WHERE id = ?")
        .bind(new Date().toISOString(), room.id).run();
    }
    return;
  }

  const maxVotes = votes[0].cnt;
  const topTargets = votes.filter(v => v.cnt === maxVotes).map(v => v.target);
  if (topTargets.length === 1) {
    const voted = await db.prepare("SELECT role FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, topTargets[0]).first();
    if (voted?.role === "blank") {
      await db.prepare(
        "UPDATE ww_rooms SET phase = 'blank_guess', phase_started_at = ?, phase_duration = 60000, pending_blank_name = ? WHERE id = ?"
      ).bind(new Date().toISOString(), topTargets[0], room.id).run();
      return;
    }
    await db.prepare("UPDATE ww_players SET alive = 0 WHERE room_id = ? AND name = ?").bind(room.id, topTargets[0]).run();
    if (await checkWinCondition(room, db)) return;
    await db.prepare("UPDATE ww_rooms SET phase = 'night', phase_started_at = ?, phase_duration = 30000 WHERE id = ?")
      .bind(new Date().toISOString(), room.id).run();
  } else {
    if (room.phase === "voting") {
      await db.batch([
        db.prepare("DELETE FROM ww_votes WHERE room_id = ? AND round_num = ?").bind(room.id, room.round_num),
        db.prepare("UPDATE ww_rooms SET phase = 'voting2', phase_started_at = ?, phase_duration = 60000 WHERE id = ?")
          .bind(new Date().toISOString(), room.id)
      ]);
    } else {
      await db.prepare("UPDATE ww_rooms SET phase = 'night', phase_started_at = ?, phase_duration = 30000 WHERE id = ?")
        .bind(new Date().toISOString(), room.id).run();
    }
  }
}

async function resolveNight(room, db) {
  const [actionsRes, playersRes] = await db.batch([
    db.prepare("SELECT actor, target FROM ww_night_actions WHERE room_id = ? AND round_num = ?").bind(room.id, room.round_num),
    db.prepare("SELECT * FROM ww_players WHERE room_id = ?").bind(room.id)
  ]);
  const actions = actionsRes.results || [];
  const players = playersRes.results || [];
  const isEndgame = room.phase === "endgame";

  if (isEndgame) {
    for (const a of actions) {
      const actor = players.find(p => p.name === a.actor);
      const target = players.find(p => p.name === a.target);
      if (actor && actor.alive && actor.role === "angel" && target && target.role === "blank") {
        await db.prepare(
          "UPDATE ww_rooms SET phase = 'blank_guess', phase_started_at = ?, phase_duration = 60000, pending_blank_name = ? WHERE id = ?"
        ).bind(new Date().toISOString(), a.target, room.id).run();
        return;
      }
    }
  }

  const deadSet = new Set();
  for (const a of actions) {
    const actor = players.find(p => p.name === a.actor);
    if (!actor || !actor.alive) continue;
    if (isEndgame && actor.role === "angel") {
      deadSet.add(a.target);
      continue;
    }
    if (actor.role === "wolf") {
      deadSet.add(a.target);
    } else {
      deadSet.add(a.actor);
    }
  }

  if (deadSet.size > 0) {
    const stmts = Array.from(deadSet).map(name =>
      db.prepare("UPDATE ww_players SET alive = 0 WHERE room_id = ? AND name = ?").bind(room.id, name)
    );
    await db.batch(stmts);
  }

  if (await checkWinCondition(room, db)) return;

  const nextRound = (room.round_num || 0) + 1;
  if (isEndgame) {
    await db.prepare("UPDATE ww_rooms SET phase_started_at = ?, phase_duration = 30000, round_num = ? WHERE id = ?")
      .bind(new Date().toISOString(), nextRound, room.id).run();
  } else {
    await prepareDiscussionSpeakers(room, db);
    await db.prepare(
      "UPDATE ww_rooms SET phase = 'discussion', phase_started_at = ?, phase_duration = 180000, round_num = ? WHERE id = ?"
    ).bind(new Date().toISOString(), nextRound, room.id).run();
  }
}

async function handlePhaseAdvance(room, db) {
  if (room.phase === "discussion") {
    await db.prepare("UPDATE ww_rooms SET phase = 'voting', phase_started_at = ?, phase_duration = 60000 WHERE id = ?")
      .bind(new Date().toISOString(), room.id).run();
  } else if (room.phase === "voting" || room.phase === "voting2") {
    await resolveVoting(room, db);
  } else if (room.phase === "night" || room.phase === "endgame") {
    await resolveNight(room, db);
  } else if (room.phase === "blank_guess") {
    const pendingName = room.pending_blank_name;
    const pending = pendingName
      ? await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, pendingName).first()
      : null;
    if (pending) {
      await db.prepare("UPDATE ww_players SET alive = 0 WHERE id = ?").bind(pending.id).run();
    }
    await db.prepare("UPDATE ww_rooms SET pending_blank_name = '' WHERE id = ?").bind(room.id).run();
    if (!(await checkWinCondition(room, db))) {
      await db.prepare("UPDATE ww_rooms SET phase = 'night', phase_started_at = ?, phase_duration = 30000 WHERE id = ?")
        .bind(new Date().toISOString(), room.id).run();
    }
  }
}

export function registerWerewolfRoutes(app) {
  app.use("/api/werewolf/rooms/:code/*",requireSeat);
  registerRoomControls(app);
  // ====== Create Room ======
  app.post("/api/werewolf/rooms", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { host_name, wolf_count, civilian_count, angel_count, blank_count, room_name } = body || {};
      if (!host_name || !String(host_name).trim()) return c.json({ ok: false, message: "请输入昵称" }, 400);
      const wc = Number(wolf_count ?? 0);
      const cc = Number(civilian_count ?? 0);
      const ac = Number(angel_count ?? 0);
      const bc = Number(blank_count ?? 1);
      const cfgErr = validateRoleConfig(wc, cc, ac, bc);
      if (cfgErr) return c.json({ ok: false, message: cfgErr }, 400);

      const db = c.env.DB;
      const roomId = crypto.randomUUID();
      let code = generateCode();
      while (await db.prepare("SELECT id FROM ww_rooms WHERE code = ?").bind(code).first()) {
        code = generateCode();
      }

      const host = String(host_name).trim();
      const token=crypto.randomUUID();
      const created=await db.batch([
        db.prepare(
          "INSERT INTO ww_rooms (id, code, name, host_name, wolf_count, civilian_count, angel_count, blank_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(roomId, code, String(room_name || "").trim(), host, wc, cc, ac, bc),
        db.prepare("INSERT INTO ww_players (room_id, name, is_host, seat_hash) VALUES (?, ?, 1, ?)").bind(roomId, host, await digestSeat(token))
      ]);
      rememberSeat(c,created[1].meta.last_row_id,token);

      return c.json({
        ok: true,
        room: { id: roomId, code, name: room_name || "", host_name: host, wolf_count: wc, civilian_count: cc, angel_count: ac, blank_count: bc }
      });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_create_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Get Room Info ======
  app.get("/api/werewolf/rooms/:code", async (c) => {
    try {
      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);

      const playersRes = await db.prepare("SELECT name, role, alive, is_host FROM ww_players WHERE room_id = ? ORDER BY id").bind(room.id).all();
      const players = playersRes.results || [];
      const phase = room.phase || "waiting";

      const safePlayers = players.map(p => {
        const sp = { name: p.name, alive: !!p.alive, is_host: !!p.is_host, role: "???" };
        if (phase === "finished") sp.role = p.role;
        else if (phase !== "waiting" && phase !== "setup") {
          if (!p.alive && (p.role === "wolf" || p.role === "blank")) sp.role = p.role;
        }
        return sp;
      });

      const now = Date.now();
      const phaseStartedAt = room.phase_started_at ? new Date(room.phase_started_at).getTime() : now;
      const phaseDuration = room.phase_duration || 0;
      const remaining = Math.max(0, Math.ceil((phaseStartedAt + phaseDuration - now) / 1000));
      const {
        wolf_word,
        civilian_word,
        civilian_hint,
        blank_hint,
        pending_blank_name,
        speak_order_json,
        last_consumed_phase_key,
        ...safeRoom
      } = room;
      const speak_order = parseSpeakOrder(room);

      return c.json({ ok: true, room: { ...safeRoom, phase_remaining: remaining, phase_duration: phaseDuration, speak_order }, players: safePlayers });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_get_room_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Get My Info ======
  app.get("/api/werewolf/rooms/:code/me", async (c) => {
    try {
      const name = c.req.query("name");
      if (!name) return c.json({ ok: false, message: "缺少昵称" }, 400);

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player) return c.json({ ok: false, message: "你不在这个房间" }, 404);

      const phase = room.phase || "waiting";
      const allPlayersRes = await db.prepare("SELECT name, role, alive FROM ww_players WHERE room_id = ? ORDER BY id").bind(room.id).all();
      const allPlayers = allPlayersRes.results || [];

      const roleVisible = phase === "finished" || player.role === "angel" || player.role === "blank";
      const me = {
        name: player.name,
        role: roleVisible ? player.role : null,
        role_visible: roleVisible,
        alive: !!player.alive,
        is_host: !!player.is_host,
        word: null,
        can_guess: false,
        can_night_act: false,
        is_word_setter: false,
        all_roles: null,
        dead_players: allPlayers.filter(p => !p.alive).map(p => ({
          name: p.name,
          role: (p.role === "wolf" || p.role === "blank") ? p.role : "???"
        }))
      };

      if (phase === "setup" && room.angel_count > 0 && player.role === "angel") {
        me.is_word_setter = true;
      }
      if (phase === "finished" || !player.alive) {
        me.all_roles = allPlayers.map(p => ({ name: p.name, role: p.role }));
      }
      if (phase !== "waiting" && phase !== "setup") {
        if (player.role === "angel") me.word = "🐺" + room.wolf_word + " | 👤" + room.civilian_word;
        else if (player.role === "wolf") me.word = room.wolf_word;
        else if (player.role === "civilian") me.word = room.civilian_word;
        else if (player.role === "blank") me.word = "提示词: " + (room.blank_hint || "?");

        if (player.role === "blank" && player.alive) {
          const guessPhases = phase === "discussion" || phase === "voting" || phase === "voting2" || phase === "blank_guess";
          me.can_guess = guessPhases && (phase !== "blank_guess" || room.pending_blank_name === player.name);
        }
        if (phase === "night" && player.alive && (player.role === "wolf" || player.role === "civilian")) {
          me.can_night_act = true;
        }
        if (phase === "endgame" && player.role === "angel" && player.alive) {
          me.can_night_act = true;
        }
      }

      if (phase === "voting" || phase === "voting2") {
        const vote = await db.prepare("SELECT target FROM ww_votes WHERE room_id = ? AND round_num = ? AND voter = ?")
          .bind(room.id, room.round_num, name).first();
        me.voted_target = vote?.target ?? null;
      }
      if (me.can_night_act) {
        me.night_acted = Boolean(await db.prepare("SELECT 1 FROM ww_night_actions WHERE room_id = ? AND round_num = ? AND actor = ?")
          .bind(room.id, room.round_num, name).first());
      }
      return c.json({ ok: true, me, phase, round_num: room.round_num });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_me_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Join Room ======
  app.post("/api/werewolf/rooms/:code/join", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name } = body || {};
      if (!name || !String(name).trim()) return c.json({ ok: false, message: "请输入昵称" }, 400);

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      const memberName = String(name).trim();
      const existing=await db.prepare("SELECT id,seat_hash FROM ww_players WHERE room_id=? AND name=?").bind(room.id,memberName).first();
      if(existing){
        if(!await ownsSeat(c,existing))return c.json({ok:false,message:"昵称已占用，请在原浏览器重连"},409);
        return c.json({ok:true,room_code:room.code,member_name:memberName,resumed:true});
      }
      if(room.phase!=="waiting")return c.json({ok:false,message:"游戏已开始"},400);
      const token=crypto.randomUUID();
      // Capacity and nickname must still be available at the instant of insertion.
      const joined = await db.prepare(
        `INSERT INTO ww_players (room_id, name, seat_hash)
         SELECT id, ?, ? FROM ww_rooms AS r WHERE id = ? AND phase = 'waiting'
         AND NOT EXISTS (SELECT 1 FROM ww_players WHERE room_id = r.id AND name = ?)
         AND (SELECT COUNT(*) FROM ww_players WHERE room_id = r.id)
             < wolf_count + civilian_count + angel_count + blank_count`
      ).bind(memberName, await digestSeat(token), room.id, memberName).run();
      if (!joined.meta.changes) {
        return c.json({ ok: false, message: "房间已满或已开局，请使用原昵称重进" }, 409);
      }
      rememberSeat(c,joined.meta.last_row_id,token);
      return c.json({ok:true,room_code:room.code,member_name:memberName});
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_join_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Leave Room ======
  app.post("/api/werewolf/rooms/:code/leave", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name } = body || {};
      if (!name || !String(name).trim()) return c.json({ ok: false, message: "请输入昵称" }, 400);

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      const player = await db.prepare("SELECT id,is_host FROM ww_players WHERE room_id=? AND id=?")
        .bind(room.id,c.get("seatId")).first();
      if (!player) return c.json({ok:false,message:"席位已失效"},404);
      const host=!!player.is_host;
      if(!host && !["waiting","finished"].includes(room.phase))
        return c.json({ok:false,message:"对局中请暂离，凭原昵称重新加入"},409);
      if(body.phase && body.phase!==room.phase)
        return c.json({ok:false,message:"阶段已变化，请刷新后重试"},409);
      const dissolve=host && room.phase!=="waiting";
      if(body.end && (!host || room.phase!=="finished"))
        return c.json({ok:false,message:"只有房主可在结算时结束游戏"},403);
      const guard=`SELECT id FROM ww_rooms r WHERE id=? AND phase=? AND EXISTS
        (SELECT 1 FROM ww_players WHERE room_id=r.id AND id=? AND is_host=?)`;
      const guarded=sql=>db.prepare(sql).bind(room.id,room.phase,player.id,player.is_host);
      const clear=dissolve ? guard : guard+" AND (SELECT COUNT(*) FROM ww_players WHERE room_id=r.id)=1";
      const results=await db.batch([
        guarded(`DELETE FROM ww_votes WHERE room_id IN (${clear})`),
        guarded(`DELETE FROM ww_night_actions WHERE room_id IN (${clear})`),
        guarded(`DELETE FROM ww_players WHERE room_id IN (${guard})`+(dissolve?"":" AND id="+Number(player.id))),
        db.prepare("DELETE FROM ww_rooms WHERE id=? AND NOT EXISTS(SELECT 1 FROM ww_players WHERE room_id=?)").bind(room.id,room.id),
        db.prepare(`UPDATE ww_players SET is_host=1 WHERE id=(SELECT MIN(id) FROM ww_players WHERE room_id=?)
          AND NOT EXISTS(SELECT 1 FROM ww_players WHERE room_id=? AND is_host=1)`).bind(room.id,room.id),
        db.prepare(`UPDATE ww_rooms SET host_name=(SELECT name FROM ww_players WHERE room_id=? AND is_host=1) WHERE id=?`).bind(room.id,room.id)
      ]);
      if(!results[2].meta.changes) return c.json({ok:false,message:"房间状态已变化"},409);
      return c.json({ ok: true });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_leave_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Start Game ======
  app.post("/api/werewolf/rooms/:code/start", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name } = body || {};

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (room.phase && room.phase !== "waiting") return c.json({ ok: false, message: "游戏已开始" }, 400);

      const hostPlayer = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!hostPlayer || !hostPlayer.is_host) return c.json({ ok: false, message: "只有房主可开始" }, 403);

      const playersRes = await db.prepare("SELECT * FROM ww_players WHERE room_id = ?").bind(room.id).all();
      const players = playersRes.results || [];
      const totalRoles = room.wolf_count + room.civilian_count + room.angel_count + room.blank_count;
      if (players.length !== totalRoles) {
        const msg = players.length < totalRoles
          ? `人数不足(需${totalRoles}人, 现有${players.length}人)`
          : `人数过多(需${totalRoles}人, 现有${players.length}人)`;
        return c.json({ ok: false, message: msg }, 400);
      }

      const cfgErr = validateRoleConfig(room.wolf_count, room.civilian_count, room.angel_count, room.blank_count);
      if (cfgErr) return c.json({ ok: false, message: cfgErr }, 400);

      const roleList = [];
      for (let i = 0; i < room.wolf_count; i++) roleList.push("wolf");
      for (let i = 0; i < room.civilian_count; i++) roleList.push("civilian");
      for (let i = 0; i < room.angel_count; i++) roleList.push("angel");
      for (let i = 0; i < room.blank_count; i++) roleList.push("blank");
      const shuffledRoles = shuffled(roleList);

      // Commit roles and phase together, only for the same waiting roster.
      const roster = JSON.stringify(players.map(p => p.id));
      const ready = `id = ? AND phase = 'waiting' AND host_name = ? AND wolf_count=? AND civilian_count=? AND angel_count=? AND blank_count=?
        AND (SELECT COUNT(*) FROM ww_players WHERE room_id = ? AND id IN (SELECT value FROM json_each(?))) = ?`;
      const args = [room.id, name, room.wolf_count,room.civilian_count,room.angel_count,room.blank_count,room.id, roster, players.length];
      const deal = db.prepare(`UPDATE ww_players SET role = (
          SELECT json_extract(value, '$.role') FROM json_each(?) WHERE json_extract(value, '$.id') = ww_players.id
        ), alive = 1 WHERE room_id = ? AND EXISTS (SELECT 1 FROM ww_rooms WHERE ${ready})`)
        .bind(JSON.stringify(players.map((p, i) => ({id:p.id, role:shuffledRoles[i]}))), room.id, ...args);
      let begin;
      if (room.angel_count > 0) {
        begin = db.prepare(`UPDATE ww_rooms SET phase = 'setup', pending_blank_name = '' WHERE ${ready}`).bind(...args);
      } else {
        const pick = drawWerewolfWords();
        const order = buildSpeakOrderFromPlayers(players.map((p, i) => ({name:p.name, role:shuffledRoles[i]})));
        begin = db.prepare(`UPDATE ww_rooms SET wolf_word = ?, civilian_word = ?, civilian_hint = '', blank_hint = ?,
            pending_blank_name = '', phase = 'discussion', phase_started_at = ?, phase_duration = 180000,
            round_num = 1, speak_order_json = ?, current_speaker = ?, speak_round = 1 WHERE ${ready}`)
          .bind(room.wolf_count > 0 ? pick.wolf : "", pick.civilian, pick.hint, new Date().toISOString(),
            JSON.stringify(order), order[0] || "", ...args);
      }
      const [, started] = await db.batch([deal, begin]);
      if (!started.meta.changes) return c.json({ ok:false, message:"游戏已开始或成员已变化" }, 409);
      if (room.angel_count > 0) return c.json({ ok: true, phase: "setup", need_words: true, setter: "angel" });

      return c.json({ ok: true, phase: "discussion", need_words: false, setter: "system" });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_start_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Set Words ======
  app.post("/api/werewolf/rooms/:code/set-words", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name, wolf_word, civilian_word, civilian_hint, blank_hint } = body || {};
      if (!wolf_word || !civilian_word || !blank_hint) return c.json({ ok: false, message: "请填写狼人词、平民词和白板提示词" }, 400);

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (room.phase !== "setup") return c.json({ ok: false, message: "不在设词阶段" }, 400);
      if (room.angel_count <= 0) return c.json({ ok: false, message: "无天使局由系统词库出词，不可手动设词" }, 403);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player) return c.json({ ok: false, message: "不在房间" }, 403);
      if (player.role !== "angel") return c.json({ ok: false, message: "仅天使可设词" }, 403);

      const order = await buildSpeakOrder(room, db);
      await db.prepare(
        "UPDATE ww_rooms SET wolf_word = ?, civilian_word = ?, civilian_hint = ?, blank_hint = ?, pending_blank_name = '', phase = 'discussion', phase_started_at = ?, phase_duration = 180000, round_num = 1, speak_order_json = ?, current_speaker = ?, speak_round = 1 WHERE id = ?"
      ).bind(
        wolf_word.trim(),
        civilian_word.trim(),
        String(civilian_hint || "").trim(),
        blank_hint.trim(),
        new Date().toISOString(),
        JSON.stringify(order),
        order[0] || "",
        room.id
      ).run();

      return c.json({ ok: true, phase: "discussion" });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_set_words_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== End Discussion ======
  app.post("/api/werewolf/rooms/:code/end-discussion", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name } = body || {};

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (room.phase !== "discussion") return c.json({ ok: false, message: "不在讨论阶段" }, 400);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player || !player.is_host) return c.json({ ok: false, message: "仅房主可操作" }, 403);

      await db.prepare("UPDATE ww_rooms SET phase = 'voting', phase_started_at = ?, phase_duration = 60000 WHERE id = ?")
        .bind(new Date().toISOString(), room.id).run();
      return c.json({ ok: true });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_end_discussion_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Adjust Discussion Time ======
  app.post("/api/werewolf/rooms/:code/adjust-discussion", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name, delta } = body || {};
      const deltaSec = Number(delta);
      if (deltaSec !== -30) return c.json({ ok: false, message: "讨论时间只可缩短（-30秒），不可延后" }, 400);

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (room.phase !== "discussion") return c.json({ ok: false, message: "不在讨论阶段" }, 400);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player || !player.is_host) return c.json({ ok: false, message: "仅房主可操作" }, 403);

      const now = Date.now();
      const startedAt = room.phase_started_at ? new Date(room.phase_started_at).getTime() : now;
      const remainingMs = Math.max(0, startedAt + (room.phase_duration || 0) - now);
      const newRemainingMs = remainingMs + deltaSec * 1000;

      if (newRemainingMs <= 0) {
        await db.prepare("UPDATE ww_rooms SET phase = 'voting', phase_started_at = ?, phase_duration = 60000 WHERE id = ?")
          .bind(new Date().toISOString(), room.id).run();
      } else {
        await db.prepare("UPDATE ww_rooms SET phase_started_at = ?, phase_duration = ? WHERE id = ?")
          .bind(new Date().toISOString(), newRemainingMs, room.id).run();
      }

      const updated = await db.prepare("SELECT * FROM ww_rooms WHERE id = ?").bind(room.id).first();
      const uStarted = updated.phase_started_at ? new Date(updated.phase_started_at).getTime() : Date.now();
      return c.json({
        ok: true,
        phase: updated.phase,
        phase_remaining: Math.max(0, Math.ceil((uStarted + (updated.phase_duration || 0) - Date.now()) / 1000))
      });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_adjust_discussion_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Next Speaker ======
  app.post("/api/werewolf/rooms/:code/next-speaker", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name } = body || {};

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (room.phase !== "discussion") return c.json({ ok: false, message: "不在讨论阶段" }, 400);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player || !player.alive) return c.json({ ok: false, message: "当前无法发言" }, 403);
      if (room.current_speaker && room.current_speaker !== name) return c.json({ ok: false, message: "还没轮到你发言" }, 403);

      const playersRes = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND alive = 1").bind(room.id).all();
      const players = playersRes.results || [];
      const order = parseSpeakOrder(room);
      const aliveNames = new Set(players.map(p => p.name));
      const aliveOrder = order.filter(n => aliveNames.has(n));
      if (!aliveNames.has(name)) return c.json({ ok: false, message: "当前无法发言" }, 403);

      let next = name;
      let wrapped = false;
      if (aliveOrder.length > 1) {
        const idx = aliveOrder.indexOf(name);
        if (idx < 0) {
          next = firstAliveInOrder(aliveOrder, players) || name;
        } else {
          const start = (idx + 1) % aliveOrder.length;
          next = aliveOrder[start];
          wrapped = start <= idx;
        }
      }
      const nextRound = wrapped ? (room.speak_round || 0) + 1 : (room.speak_round || 1);
      await db.prepare("UPDATE ww_rooms SET current_speaker = ?, speak_round = ? WHERE id = ?").bind(next, nextRound, room.id).run();
      return c.json({ ok: true, current_speaker: next, speak_round: nextRound });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_next_speaker_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Vote ======
  app.post("/api/werewolf/rooms/:code/vote", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name, target } = body || {};

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (room.phase !== "voting" && room.phase !== "voting2") return c.json({ ok: false, message: "不在投票阶段" }, 400);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player || !player.alive) return c.json({ ok: false, message: "无法投票" }, 400);
      if (name === target) return c.json({ ok: false, message: "不能投自己" }, 400);

      const tp = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, target).first();
      if (!tp || !tp.alive) return c.json({ ok: false, message: "目标无效" }, 400);

      if(body.phase!==room.phase || body.started!==room.phase_started_at || body.round!==room.round_num)
        return c.json({ok:false,message:"投票阶段已变化"},409);
      const saved=await db.prepare(`INSERT INTO ww_votes(room_id,round_num,voter,target)
        SELECT id,round_num,?,? FROM ww_rooms WHERE id=? AND phase=? AND phase_started_at=? AND round_num=?
        AND julianday('now') < julianday(phase_started_at)+phase_duration/86400000.0
        AND NOT EXISTS(SELECT 1 FROM ww_votes WHERE room_id=? AND round_num=? AND voter=?)`)
        .bind(name,target,room.id,room.phase,room.phase_started_at,room.round_num,room.id,room.round_num,name).run();
      if(!saved.meta.changes)return c.json({ok:false,message:"已投票或投票已结束"},409);
      return c.json({ ok: true });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_vote_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Night Kill ======
  app.post("/api/werewolf/rooms/:code/kill", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name, target } = body || {};

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (room.phase !== "night" && room.phase !== "endgame") return c.json({ ok: false, message: "不在黑夜阶段" }, 400);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player || !player.alive) return c.json({ ok: false, message: "无法行动" }, 400);
      if (name === target) return c.json({ ok: false, message: "不能选择自己" }, 400);

      const tp = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, target).first();
      if (!tp || !tp.alive) return c.json({ ok: false, message: "目标无效" }, 400);

      if (room.phase === "night" && player.role !== "wolf" && player.role !== "civilian") {
        return c.json({ ok: false, message: "当前身份常规黑夜不可行动" }, 403);
      }
      if (room.phase === "endgame" && player.role !== "angel") {
        return c.json({ ok: false, message: "终局仅天使可行动" }, 403);
      }

      const action = await db.prepare(
        `INSERT INTO ww_night_actions (room_id, round_num, actor, target)
         SELECT id, round_num, ?, ? FROM ww_rooms AS r
         WHERE id = ? AND phase = ? AND round_num = ?
           AND NOT EXISTS (SELECT 1 FROM ww_night_actions
             WHERE room_id = r.id AND round_num = r.round_num AND actor = ?)`
      ).bind(name, target, room.id, room.phase, room.round_num, name).run();
      if (!action.meta.changes) return c.json({ ok: false, message: "本轮已行动或阶段已结束" }, 409);
      return c.json({ ok: true });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_kill_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Blank Guess ======
  app.post("/api/werewolf/rooms/:code/guess", async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const { name, guess_wolf, guess_civilian } = body || {};

      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);

      const player = await db.prepare("SELECT * FROM ww_players WHERE room_id = ? AND name = ?").bind(room.id, name).first();
      if (!player || player.role !== "blank") return c.json({ ok: false, message: "仅白板可猜词" }, 403);
      if (!player.alive) return c.json({ ok: false, message: "已死亡无法猜词" }, 403);

      const GUESS_PHASES = ["discussion", "voting", "voting2", "blank_guess"];
      if (!GUESS_PHASES.includes(room.phase)) return c.json({ ok: false, message: "当前阶段无法猜词" }, 403);
      if (room.phase === "blank_guess" && room.pending_blank_name && room.pending_blank_name !== name) {
        return c.json({ ok: false, message: "等待指定白板猜词" }, 403);
      }

      let correct = false;
      if (room.wolf_count === 0) {
        const gCiv = String(guess_civilian || guess_wolf || "").trim();
        if (!gCiv) return c.json({ ok: false, message: "请填写猜测的平民词" }, 400);
        correct = normalizeWord(gCiv) === normalizeWord(room.civilian_word);
      } else {
        if (!guess_wolf || !guess_civilian) return c.json({ ok: false, message: "请填写两个词" }, 400);
        const gw = normalizeWord(guess_wolf);
        const gc = normalizeWord(guess_civilian);
        const rw = normalizeWord(room.wolf_word);
        const rc = normalizeWord(room.civilian_word);
        correct = (gw === rw && gc === rc) || (gw === rc && gc === rw);
      }

      if (correct) {
        await db.prepare("UPDATE ww_rooms SET phase = 'finished', winner = 'blank', pending_blank_name = '' WHERE id = ?")
          .bind(room.id).run();
        return c.json({ ok: true, correct: true, result: "blank_win", winner: "blank", phase: "finished" });
      }

      await db.batch([
        db.prepare("UPDATE ww_players SET alive = 0 WHERE id = ?").bind(player.id),
        db.prepare("UPDATE ww_rooms SET pending_blank_name = '' WHERE id = ?").bind(room.id)
      ]);
      const endedOrEndgame = await checkWinCondition(room, db);
      if (!endedOrEndgame && room.phase === "blank_guess") {
        await db.prepare("UPDATE ww_rooms SET phase = 'night', phase_started_at = ?, phase_duration = 30000 WHERE id = ?")
          .bind(new Date().toISOString(), room.id).run();
      }
      const updated = await db.prepare("SELECT phase, winner FROM ww_rooms WHERE id = ?").bind(room.id).first();
      const result = updated?.winner === "wolf" ? "wolf_win" : updated?.winner === "civilian" ? "civilian_win" : "blank_eliminated";
      return c.json({ ok: true, correct: false, result, winner: updated?.winner || null, phase: updated?.phase });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_guess_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });

  // ====== Advance Phase (D1 atomic conditional idempotency) ======
  app.post("/api/werewolf/rooms/:code/advance-phase", async (c) => {
    try {
      const db = c.env.DB;
      const room = await db.prepare("SELECT * FROM ww_rooms WHERE code = ?").bind(c.req.param("code")).first();
      if (!room) return c.json({ ok: false, message: "房间不存在" }, 404);
      if (["finished", "waiting", "setup"].includes(room.phase)) return c.json({ ok: false, message: "当前阶段无法推进" }, 400);

      const startedMs = room.phase_started_at ? new Date(room.phase_started_at).getTime() : 0;
      const durationMs = room.phase_duration || 0;
      if (startedMs > 0 && startedMs + durationMs - Date.now() > 0) return c.json({ ok: false, message: "阶段未结束" }, 409);

      const phaseKey = `${room.phase || ""}|${room.phase_started_at || ""}`;
      const claim = await db.prepare(
        `UPDATE ww_rooms
         SET last_consumed_phase_key = ?
         WHERE id = ? AND phase = ? AND COALESCE(phase_started_at, '') = ? AND COALESCE(last_consumed_phase_key, '') != ?`
      ).bind(phaseKey, room.id, room.phase, room.phase_started_at || "", phaseKey).run();

      if (!claim.meta || claim.meta.changes !== 1) {
        return c.json({ ok: false, message: "该阶段已推进" }, 409);
      }

      await handlePhaseAdvance(room, db);
      return c.json({ ok: true });
    } catch (e) {
      console.error(JSON.stringify({ event: "ww_advance_error", error: e.message }));
      return c.json({ ok: false, message: "服务器错误" }, 500);
    }
  });
}
