// 成績集計（stats.js）のテスト。docs/design.md §8.5

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { gameStats, aggregate, derive, playerGames, combineGames, sessionGroups } from "../src/stats.js";
import { ptSeries, niceTicks } from "../src/ui/player.js";
import { makeRule } from "../src/rules.js";
import { appendEvent } from "../src/edit.js";

const R4 = makeRule();
function w(who, han, fu) {
  return { who, han, fu, yakumanCount: 0, sekinin: null, chips: 0 };
}
const ron = (who, from, han, fu) => ({ t: "agari", tsumo: false, from, winners: [w(who, han, fu)] });
const tsumo = (who, han, fu) => ({ t: "agari", tsumo: true, from: null, winners: [w(who, han, fu)] });
const riichi = (who) => ({ t: "riichi", who });
const meld = (who, value = true) => ({ t: "meld", who, value });
const exhaustive = (tenpai) => ({ t: "ryuukyoku", type: "exhaustive", abortiveKind: null, tenpai, nagashiBy: [] });
const chombo = (who) => ({ t: "chombo", who });
function game(id, seats, ...events) {
  let list = [];
  for (const e of events) list = appendEvent(list, e, R4);
  return { id, rule: R4, seats, events: list, settlement: null };
}

describe("gameStats", () => {
  test("有効局・和了・放銃・リーチ・副露を数える。チョンボの局は除外", () => {
    const g = game(
      "g1",
      ["a", "b", "c", "d"],
      riichi(1), ron(1, 2, 3, 30), // 東1: 1 リーチ和了、2 放銃
      meld(3), tsumo(0, 1, 30), // 東2（親1）: 0 ツモ、3 副露
      riichi(2), chombo(0), // 東3: チョンボ → 除外（2 のリーチも数えない）
      exhaustive([0, 3]), // 東3 やり直し
    );
    const { seats } = gameStats(g);
    assert.deepEqual(seats.map((s) => s.effective), [3, 3, 3, 3]);
    assert.deepEqual(seats.map((s) => s.agari), [1, 1, 0, 0]);
    assert.deepEqual(seats.map((s) => s.houju), [0, 0, 1, 0]);
    assert.deepEqual(seats.map((s) => s.riichi), [0, 1, 0, 0]);
    assert.deepEqual(seats.map((s) => s.meld), [0, 0, 0, 1]);
    assert.equal(seats[1].agariSum, 3900);
    assert.equal(seats[2].houjuSum, 3900);
    assert.equal(seats[0].agariSum, 1100); // 子ツモ 30符1翻 300/500 = 1100
  });
  test("リーチ・副露・ツモの内訳と加点・失点を数える", () => {
    const g = game(
      "g1",
      ["a", "b", "c", "d"],
      riichi(1), ron(1, 2, 3, 30), // 東1: 1 がリーチ和了、2 がダマで放銃
      meld(3), tsumo(0, 1, 30), // 東2: 0 がダマツモ、3 は副露のみ
      riichi(2), meld(3), exhaustive([2, 3]), // 東3: 流局。2 はリーチ、3 は副露
    );
    const { seats } = gameStats(g);
    assert.deepEqual(seats.map((s) => s.riichiAgari), [0, 1, 0, 0]);
    assert.deepEqual(seats.map((s) => s.damaAgari), [1, 0, 0, 0]);
    assert.deepEqual(seats.map((s) => s.tsumoAgari), [1, 0, 0, 0]);
    assert.deepEqual(seats.map((s) => s.damaHouju), [0, 0, 1, 0]);
    assert.deepEqual(seats.map((s) => s.riichiHouju), [0, 0, 0, 0]);
    assert.deepEqual(seats.map((s) => s.riichiRyuukyoku), [0, 0, 1, 0]);
    assert.deepEqual(seats.map((s) => s.meldRyuukyoku), [0, 0, 0, 1]);
    assert.deepEqual(seats.map((s) => s.meld), [0, 0, 0, 2]);
    assert.equal(seats[1].riichiAgariSum, seats[1].agariSum);
    assert.equal(seats[0].damaAgariSum, seats[0].agariSum);
    // 加点・失点は局末の deltas の符号で数える。0 はどちらでもない
    // 0: 東1は無関係／東2ツモ／東3ノーテン、1: 和了・ツモられ・ノーテン、
    // 2: 放銃・ツモられ・テンパイ、3: 無関係・ツモられ・テンパイ
    assert.deepEqual(seats.map((s) => s.plus), [1, 1, 1, 1]);
    assert.deepEqual(seats.map((s) => s.minus), [1, 2, 2, 1]);
    assert.deepEqual(seats.map((s) => s.tobi), [0, 0, 0, 0]);
  });
  test("順位と pt は精算から取る", () => {
    const g = game("g1", ["a", "b", "c", "d"], ron(0, 1, 5, 30));
    const { seats } = gameStats(g);
    assert.equal(seats[0].rank, 0);
    assert.equal(seats[1].rank, 3);
    assert.equal(seats.reduce((a, s) => a + s.pt, 0), 0);
  });
});

describe("aggregate / derive", () => {
  test("プレイヤー ID ごとに合算し、率と平均を出す", () => {
    const g1 = game("g1", ["a", "b", "c", "d"], ron(0, 1, 5, 30), ron(0, 2, 1, 30));
    const g2 = game("g2", ["b", "a", "c", "d"], tsumo(1, 5, 30)); // a は席 1
    const m = aggregate([g1, g2]);
    const a = derive(m.get("a"));
    assert.equal(a.games, 2);
    assert.equal(a.rankDist[0], 2);
    assert.equal(a.avgRank, 1);
    assert.equal(a.effective, 3);
    assert.equal(a.agariRate, 1);
    assert.equal(a.houjuRate, 0);
    // 東1 1本場の親ロン 30符1翻は 1500 + 300
    assert.equal(a.avgAgari, (12000 + 1800 + 8000) / 3);
    const b = derive(m.get("b"));
    assert.equal(b.houjuRate, 1 / 3);
    assert.equal(b.avgHouju, 12000);
    assert.equal(b.avgAgari, null);
    assert.equal(a.ptSum + b.ptSum + derive(m.get("c")).ptSum + derive(m.get("d")).ptSum, 0);
  });
  test("対局が無ければ空", () => {
    assert.equal(aggregate([]).size, 0);
  });
  test("平均 pt は通算 pt を対局数で割る。対局が無ければ null", () => {
    const g1 = game("g1", ["a", "b", "c", "d"], ron(0, 1, 5, 30), { t: "end" });
    const g2 = game("g2", ["b", "a", "c", "d"], ron(0, 1, 5, 30), { t: "end" });
    const a = derive(aggregate([g1, g2]).get("a"));
    assert.equal(a.avgPt, a.ptSum / 2);
    assert.equal(derive({ ...aggregate([g1]).get("a"), games: 0, ptSum: 0 }).avgPt, null);
  });
  test("未精算の対局の円は通算の円に入れず、pt などは入れる（§8.5）", () => {
    const g1 = game("g1", ["a", "b", "c", "d"], ron(0, 1, 5, 30), { t: "end" });
    const g2 = game("g2", ["a", "b", "c", "d"], ron(1, 0, 5, 30), { t: "end" });
    const all = derive(aggregate([g1, g2]).get("a"));
    const part = derive(aggregate([g1, { ...g2, unsettled: true }]).get("a"));
    const g1yen = gameStats(g1).seats[0].yen;
    assert.notEqual(all.yenSum, g1yen, "前提: 2局目にも円がある");
    assert.equal(part.yenSum, g1yen);
    assert.equal(part.ptSum, all.ptSum);
    assert.equal(part.games, 2);
    assert.equal(part.avgRank, all.avgRank);
    // まとめて精算は未精算も含めた額
    const combined = combineGames([g1, { ...g2, unsettled: true }]).players.find((p) => p.playerId === "a");
    assert.equal(combined.yen, all.yenSum);
  });
  test("旧アプリからの繰越を集計値のまま足す", () => {
    const g = game("g1", ["a", "b", "c", "d"], ron(0, 1, 5, 30));
    const c = {
      playerId: "a",
      playerCount: 4,
      games: 4,
      rankDist: [2, 1, 1, 0],
      pointsSum: 120000,
      ptSum: 30,
      yenSum: 900,
      effective: 32,
      agari: 8,
      houju: 4,
      riichi: 10,
      meld: 5,
      agariSum: 64000,
      houjuSum: 32000,
    };
    const withCarry = derive(aggregate([g], [c]).get("a"));
    const without = derive(aggregate([g]).get("a"));
    assert.equal(withCarry.games, without.games + 4);
    assert.deepEqual(withCarry.rankDist, [without.rankDist[0] + 2, without.rankDist[1] + 1, without.rankDist[2] + 1, without.rankDist[3]]);
    assert.equal(withCarry.avgRank, (1 + 1 * 2 + 2 + 3) / 5); // 繰越の順位分布も平均順位に効く
    assert.equal(withCarry.effective, without.effective + 32);
    assert.equal(withCarry.ptSum, without.ptSum + 30);
    assert.equal(withCarry.yenSum, without.yenSum + 900);
    assert.equal(withCarry.avgAgari, (without.avgAgari * 1 + 64000) / 9);
    // 繰越だけのプレイヤーも集計に出る
    const only = derive(aggregate([], [{ ...c, playerId: "z" }]).get("z"));
    assert.equal(only.games, 4);
    assert.equal(only.agariRate, 8 / 32);
  });
});

describe("ptSeries", () => {
  test("新しい順の一覧を古い順に積み上げ、0 から始める", () => {
    const list = [{ pt: 5 }, { pt: -20 }, { pt: 10 }]; // 新しい順（古い順では 10, −20, 5）
    assert.deepEqual(ptSeries(list), [0, 10, -10, -5]);
  });
  test("対局が無ければ 0 だけ", () => {
    assert.deepEqual(ptSeries([]), [0]);
  });
});

describe("niceTicks（pt の推移の目盛り）", () => {
  test("1・2・5×10^k の刻みで範囲を広げ、0 を目盛りに含める", () => {
    assert.deepEqual(niceTicks(-12, 37), { lo: -20, hi: 40, step: 20, ticks: [-20, 0, 20, 40] });
    assert.deepEqual(niceTicks(0, 5).ticks, [0, 2, 4, 6]);
    assert.deepEqual(niceTicks(-250, 0).ticks, [-300, -200, -100, 0]);
  });
  test("幅が 0 でも範囲を作り、小数の刻みも誤差なく出す", () => {
    assert.deepEqual(niceTicks(0, 0).ticks, [-1, -0.5, 0, 0.5, 1]);
    assert.deepEqual(niceTicks(0, 0.6).ticks, [0, 0.2, 0.4, 0.6]);
  });
});

describe("playerGames", () => {
  test("そのプレイヤーが出た対局だけを、席・順位・pt 付きで返す", () => {
    const g1 = game("g1", ["a", "b", "c", "d"], ron(0, 1, 5, 30));
    const g2 = game("g2", ["b", "a", "c", "d"], tsumo(1, 5, 30));
    const g3 = game("g3", ["b", "e", "c", "d"], tsumo(0, 1, 30));
    const list = playerGames([g3, g2, g1], "a");
    assert.deepEqual(list.map((x) => x.game.id), ["g2", "g1"]);
    assert.deepEqual(list.map((x) => x.seat), [1, 0]);
    assert.deepEqual(list.map((x) => x.rank), [0, 0]);
    assert.equal(list[1].points, 25000 + 12000);
    assert.equal(list[0].agari, 1);
    assert.equal(list[0].effective, 1);
    assert.deepEqual(playerGames([g1], "zzz"), []);
  });
});

describe("sessionGroups", () => {
  const at = (id, start, end) => ({ id, startedAt: start, endedAt: end });
  test("前の対局の終わりから次の開始まで 3時間以内なら同じまとまり。新しい順に返す", () => {
    const games = [
      at("g4", "2026-11-02T10:00:00Z", "2026-11-02T11:00:00Z"), // 前から 3時間1分 → 別
      at("g3", "2026-11-01T18:00:00Z", "2026-11-02T06:59:00Z"), // 前から ちょうど 3時間 → 同じ（日付をまたぐ）
      at("g2", "2026-11-01T13:00:00Z", "2026-11-01T15:00:00Z"),
      at("g1", "2026-11-01T12:00:00Z", "2026-11-01T14:00:00Z"), // g2 と重なる
    ];
    const groups = sessionGroups(games);
    assert.deepEqual(groups.map((g) => g.map((x) => x.id)), [["g4"], ["g3", "g2", "g1"]]);
  });
  test("終わりはそれまでの最も遅い終局で測る", () => {
    const games = [
      at("g3", "2026-11-01T17:30:00Z", "2026-11-01T18:00:00Z"), // g1 の終わり 15:00 から 2.5時間
      at("g2", "2026-11-01T11:00:00Z", "2026-11-01T11:30:00Z"),
      at("g1", "2026-11-01T10:00:00Z", "2026-11-01T15:00:00Z"),
    ];
    assert.deepEqual(sessionGroups(games).map((g) => g.map((x) => x.id)), [["g3", "g2", "g1"]]);
  });
  test("開始が無ければ終局を使い、日時の無い対局は 1つでまとまりにする", () => {
    const games = [at("g2", undefined, "2026-11-01T14:00:00Z"), at("g1", "2026-11-01T12:00:00Z", undefined), at("gx", undefined, undefined)];
    assert.deepEqual(sessionGroups(games).map((g) => g.map((x) => x.id)), [["gx"], ["g2", "g1"]]);
    assert.deepEqual(sessionGroups([]), []);
  });
});

describe("combineGames", () => {
  test("選んだ対局の収支を合算し、席の違う同じプレイヤーをまとめる", () => {
    const g1 = game("g1", ["a", "b", "c", "d"], ron(0, 1, 4, 30), ron(0, 2, 4, 30), { t: "end" });
    const g2 = game("g2", ["b", "a", "d", "c"], ron(0, 1, 4, 30), { t: "end" });
    const { players, transfers } = combineGames([g1, g2]);
    assert.deepEqual(players.map((p) => p.playerId).sort(), ["a", "b", "c", "d"]);
    for (const p of players) assert.equal(p.games, 2);
    // 収支の多い順。合計は 0（ゼロサム）
    assert.deepEqual(
      players.map((p) => p.yen),
      [...players.map((p) => p.yen)].sort((x, y) => y - x),
    );
    assert.equal(players.reduce((a, p) => a + p.yen, 0), 0);
    // 各対局の合算値と一致する
    const expect = new Map();
    for (const g of [g1, g2]) {
      for (const s of gameStats(g).seats) expect.set(s.playerId, (expect.get(s.playerId) || 0) + s.yen);
    }
    for (const p of players) assert.equal(p.yen, expect.get(p.playerId));
    // 支払いは受取と支払を突き合わせ、卓外は出ない
    assert.ok(transfers.length > 0);
    for (const t of transfers) assert.ok(t.from !== null && t.to !== null);
    const net = new Array(players.length).fill(0);
    for (const t of transfers) {
      net[t.to] += t.amount;
      net[t.from] -= t.amount;
    }
    assert.deepEqual(net, players.map((p) => p.yen));
  });

  test("範囲の成績としてトップ・有効局・和了・放銃・リーチ・副露・最高打点を合算する", () => {
    // g1: 親の a が b から 12000（満貫）、c がリーチして d から 2000（2翻40符）。a がトップ
    const g1 = game("g1", ["a", "b", "c", "d"], ron(0, 1, 5, 0), riichi(2), ron(2, 3, 2, 40), { t: "end" });
    // g2（席替え）: a が副露してから c に放銃（3900）。チョンボの局は数えない
    const g2 = game("g2", ["b", "a", "d", "c"], meld(1), ron(3, 1, 3, 30), riichi(0), chombo(2), { t: "end" });
    const byId = Object.fromEntries(combineGames([g1, g2]).players.map((p) => [p.playerId, p]));
    const pick = (p) => ({ top: p.top, effective: p.effective, agari: p.agari, houju: p.houju, riichi: p.riichi, meld: p.meld, maxAgari: p.maxAgari });
    const g2top = gameStats(g2).seats.find((s) => s.rank === 0).playerId;
    assert.equal(g2top, "c");
    assert.deepEqual(pick(byId.a), { top: 1, effective: 3, agari: 1, houju: 1, riichi: 0, meld: 1, maxAgari: 12000 });
    assert.deepEqual(pick(byId.b), { top: 0, effective: 3, agari: 0, houju: 1, riichi: 0, meld: 0, maxAgari: null });
    assert.deepEqual(pick(byId.c), { top: 1, effective: 3, agari: 2, houju: 0, riichi: 1, meld: 0, maxAgari: 3900 });
    assert.deepEqual(pick(byId.d), { top: 0, effective: 3, agari: 0, houju: 1, riichi: 0, meld: 0, maxAgari: null });
  });

  test("対局が無ければ空", () => {
    assert.deepEqual(combineGames([]), { players: [], transfers: [] });
  });
});

// ---- チップ収支（§8.5 通算チップ） ------------------------------------------------

describe("チップ収支", () => {
  const CH = makeRule({ chips: true, chipRate: 100 });
  const wc = (who, han, fu, chips) => ({ who, han, fu, yakumanCount: 0, sekinin: null, chips });
  function chipGame(id, seats, ...events) {
    let list = [];
    for (const e of events) list = appendEvent(list, e, CH);
    return { id, rule: CH, seats, events: list, settlement: null };
  }
  test("gameStats は精算のチップ枚数を席ごとに持つ", () => {
    const g = chipGame("g1", ["a", "b", "c", "d"], { t: "agari", tsumo: true, from: null, winners: [wc(1, 3, 30, 1)] });
    const { seats } = gameStats(g);
    assert.deepEqual(seats.map((s) => s.chipSum), [-1, 3, -1, -1]);
    // チップ無しのルールでは 0
    assert.deepEqual(gameStats(game("g2", ["a", "b", "c", "d"], tsumo(1, 3, 30))).seats.map((s) => s.chipSum), [0, 0, 0, 0]);
  });
  test("aggregate は対局と繰越のチップを足し込む", () => {
    const g1 = chipGame("g1", ["a", "b", "c", "d"], { t: "agari", tsumo: true, from: null, winners: [wc(1, 3, 30, 1)] });
    const g2 = chipGame("g2", ["b", "a", "c", "d"], { t: "agari", tsumo: false, from: 2, winners: [wc(0, 3, 30, 2)] });
    const carry = [{ playerId: "a", playerCount: 4, games: 1, rankDist: [1, 0, 0, 0], pointsSum: 0, ptSum: 0, yenSum: 0, chipSum: 5 }];
    const m = aggregate([g1, g2], carry);
    assert.equal(derive(m.get("a")).chipSum, -1 + 0 + 5);
    assert.equal(derive(m.get("b")).chipSum, 3 + 2);
    assert.equal(derive(m.get("c")).chipSum, -1 - 2);
  });
  test("combineGames はチップも合算する", () => {
    const g1 = chipGame("g1", ["a", "b", "c", "d"], { t: "agari", tsumo: true, from: null, winners: [wc(1, 3, 30, 1)] }, { t: "end" });
    const { players } = combineGames([g1]);
    const byId = Object.fromEntries(players.map((p) => [p.playerId, p.chips]));
    assert.deepEqual(byId, { a: -1, b: 3, c: -1, d: -1 });
  });
});
