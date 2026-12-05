// シート（和了入力・特殊処理・手動修正・メニュー・終局）。docs/design.md §8.3
//
// すべて確定を押すまで点数を動かさない。確定時に onConfirm(event) を呼ぶだけで、
// イベントの発行と保存は app.js が行う。event に deltas は含めない（app 側で埋める）。
// 各シートは initial（既存イベント）を受け取れる。ログ画面の編集で再利用する。

import { h, clear, append } from "./dom.js";
import { applyEvent, dealerOf, ranksOf } from "../reduce.js";
import { withDeltas } from "../edit.js";
import { isPossibleHanFu } from "../score.js";
import { fmtPoints, fmtDelta, fmtPt, fmtYen, hanName, windName, ABORTIVE_KIND_NAMES } from "./format.js";

// ---- 共通のシート枠 -----------------------------------------------------

/**
 * 画面下からのシート。body に追加する。戻り値の close() で閉じる。
 */
export function openSheet({ title, body, onClose, kind = "sheet", fixed = false }) {
  const overlay = h("div", { class: `overlay overlay-${kind}` });
  const box = h("div", { class: `${kind}${fixed ? " fixed" : ""}`, role: "dialog", "aria-label": title });
  const closeBtn = h("button", { class: "sheet-close", type: "button", onclick: () => close() }, "閉じる");
  const head = h("div", { class: "sheet-head" }, h("div", { class: "sheet-title" }, title), closeBtn);
  box.append(head, body);
  overlay.append(box);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  document.body.append(overlay);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (onClose) onClose();
  }
  if (kind === "sheet") enableSwipeDown(overlay, box, close);
  return { close, overlay, box };
}

/**
 * 下から出すシートを下向きのスワイプで閉じる（§8.1）。
 * シート内のスクロールが先頭にないときと、上向き・横向きに動かし始めたときはスクロールに任せる。
 * body を回して横向きに見せているときは、指の動きを body の座標（シートの下向き）に直して測る。
 */
function enableSwipeDown(overlay, box, close) {
  const START = 8; // これだけ下へ動いたらシートを掴む
  let track = null; // { x, y, t, ax, ay, dragging, last, lastT, v }

  // 画面の座標の移動量を、シートの下向きの成分に直すための単位ベクトル
  function downAxis() {
    const tf = getComputedStyle(document.body).transform;
    if (!tf || tf === "none") return [0, 1];
    const m = new DOMMatrix(tf);
    const len = Math.hypot(m.c, m.d) || 1;
    return [m.c / len, m.d / len];
  }
  // 指を置いた場所からシートまでの間に、先頭までスクロールしていない領域があるか
  function scrolledInside(el) {
    for (let n = el; n && n !== overlay; n = n.parentElement) {
      if (n.scrollTop > 0) return true;
    }
    return false;
  }

  box.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) { track = null; return; }
      const t = e.target;
      if (t.closest("input, select, textarea") || scrolledInside(t)) { track = null; return; }
      const [ax, ay] = downAxis();
      const p = e.touches[0];
      track = { x: p.clientX, y: p.clientY, ax, ay, dragging: false, last: 0, lastT: e.timeStamp, v: 0 };
    },
    { passive: true },
  );

  box.addEventListener(
    "touchmove",
    (e) => {
      if (!track) return;
      const p = e.touches[0];
      const dx = p.clientX - track.x;
      const dy = p.clientY - track.y;
      const down = dx * track.ax + dy * track.ay; // シートの下向き
      const side = Math.abs(-dx * track.ay + dy * track.ax); // シートの横向き
      if (!track.dragging) {
        if (down < -START / 2 || side > START) { track = null; return; } // 上・横はスクロールに任せる
        if (down < START || side > down) return;
        track.dragging = true;
        track.base = down;
        box.style.transition = "none";
        overlay.style.transition = "none";
      }
      e.preventDefault();
      const d = Math.max(0, down - track.base);
      const dt = e.timeStamp - track.lastT;
      if (dt > 0) track.v = (d - track.last) / dt;
      track.last = d;
      track.lastT = e.timeStamp;
      box.style.transform = `translateY(${d}px)`;
      overlay.style.backgroundColor = `rgba(0,0,0,${0.55 * Math.max(0, 1 - d / box.offsetHeight)})`;
    },
    { passive: false },
  );

  function end(e) {
    if (!track) return;
    const { dragging, last, lastT } = track;
    const v = e.timeStamp - lastT > 100 ? 0 : track.v; // 止めてから離したときは弾いたとみなさない
    track = null;
    if (!dragging) return;
    const ease = "transform 0.2s ease-out, background-color 0.2s ease-out";
    box.style.transition = ease;
    overlay.style.transition = ease;
    if (last > Math.min(120, box.offsetHeight * 0.3) || (v > 0.5 && last > 24)) {
      box.style.transform = `translateY(${box.offsetHeight}px)`;
      overlay.style.backgroundColor = "rgba(0,0,0,0)";
      setTimeout(close, 200);
    } else {
      box.style.transform = "";
      overlay.style.backgroundColor = "";
    }
  }
  box.addEventListener("touchend", end);
  box.addEventListener("touchcancel", end);
}

/** 選択ボタンの列。value を選ぶと onSelect(value)。 */
function choice(items, selected, onSelect, { class: cls = "" } = {}) {
  return h(
    "div",
    { class: `choice ${cls}` },
    items.map((it) =>
      h(
        "button",
        {
          type: "button",
          class: `chip${it.value === selected ? " on" : ""}${it.disabled ? " dim" : ""}`,
          disabled: !!it.disabled,
          onclick: () => onSelect(it.value),
        },
        it.label,
      ),
    ),
  );
}

/** 複数選択のトグル列。set を直接書き換えて onChange() を呼ぶ。 */
function toggles(items, set, onChange, { class: cls = "" } = {}) {
  return h(
    "div",
    { class: `choice ${cls}` },
    items.map((it) =>
      h(
        "button",
        {
          type: "button",
          class: `chip${set.has(it.value) ? " on" : ""}${it.disabled ? " dim" : ""}`,
          disabled: !!it.disabled,
          onclick: () => {
            if (set.has(it.value)) set.delete(it.value);
            else set.add(it.value);
            onChange();
          },
        },
        it.label,
      ),
    ),
  );
}

/** 点数移動のプレビュー表（供託・リーチ棒の返却を含めた実際の増減） */
function previewTable({ state, event, rule, names }) {
  const filled = withDeltas(event, state, rule);
  const next = applyEvent(state, filled, rule);
  const n = rule.playerCount;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const d = next.points[i] - state.points[i];
    rows.push(
      h(
        "div",
        { class: `prow-line ${d > 0 ? "plus" : d < 0 ? "minus" : ""}` },
        h("span", { class: "pv-name" }, names[i]),
        h("span", { class: "pv-delta" }, fmtDelta(d)),
        h("span", { class: "pv-after" }, fmtPoints(next.points[i])),
      ),
    );
  }
  return { el: h("div", { class: "preview" }, rows), filled, next };
}

function placeholderPreview({ state, names }) {
  return h(
    "div",
    { class: "preview" },
    names.map((name, i) =>
      h("div", { class: "prow-line" }, h("span", { class: "pv-name" }, name), h("span", { class: "pv-delta" }, "—"), h("span", { class: "pv-after" }, fmtPoints(state.points[i]))),
    ),
  );
}

function seatLabel(i, state, names) {
  return `${windName(i, state.kyoku, state.points.length)} ${names[i]}`;
}

function seatItems(state, names, filter = () => true) {
  const items = [];
  for (let i = 0; i < state.points.length; i++) if (filter(i)) items.push({ value: i, label: seatLabel(i, state, names) });
  return items;
}

function confirmRow(onConfirm, enabled = true) {
  return h(
    "div",
    { class: "sheet-actions" },
    h("button", { type: "button", class: "btn-primary", disabled: !enabled, onclick: onConfirm }, "確定"),
  );
}

// ---- 和了者フォーム（単独・複数で共用） ---------------------------------

const HAN_ITEMS = [
  { value: 1, label: "1" },
  { value: 2, label: "2" },
  { value: 3, label: "3" },
  { value: 4, label: "4" },
  { value: 5, label: "満貫" },
  { value: 6, label: "跳満" },
  { value: 8, label: "倍満" },
  { value: 11, label: "三倍満" },
  { value: 13, label: "数え役満" },
  { value: "yakuman", label: "役満" },
];
const FU_ITEMS = [20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110].map((v) => ({ value: v, label: String(v) }));

/** Winner（イベント）→ フォーム状態 */
function winnerState(who, w = null) {
  const s = { who, han: 1, fu: 30, yakuman: false, yakumanCount: 1, sekininWho: null, sekininCount: 1, chips: 0 };
  if (w) {
    s.chips = w.chips || 0;
    if (w.yakumanCount > 0) {
      s.yakuman = true;
      s.yakumanCount = w.yakumanCount;
      if (w.sekinin) {
        s.sekininWho = w.sekinin.who;
        s.sekininCount = w.sekinin.yakumanCount;
      }
    } else {
      s.han = w.han;
      s.fu = w.fu;
    }
  }
  return s;
}

/** フォーム状態 → Winner */
function winnerFromState(s, rule) {
  return {
    who: s.who,
    han: s.yakuman ? 0 : s.han,
    fu: s.yakuman ? 0 : s.fu,
    yakumanCount: s.yakuman ? s.yakumanCount : 0,
    sekinin:
      s.yakuman && rule.sekinin && s.sekininWho !== null
        ? { who: s.sekininWho, yakumanCount: Math.min(s.sekininCount, s.yakumanCount) }
        : null,
    chips: rule.chips ? s.chips || 0 : 0,
  };
}

/** 関西式（§6.3）か。符を使わない */
function isKansai(rule) {
  return rule.playerCount === 3 && rule.sanmaScoring === "kansai";
}

function winnerSummary(s, rule = null) {
  const chips = s.chips > 0 ? ` チップ${s.chips}枚` : "";
  if (s.yakuman) return ["役満", "ダブル役満", "トリプル役満"][s.yakumanCount - 1] + chips;
  if (s.han >= 5 || (rule && isKansai(rule))) return hanName(s.han) + chips;
  return `${s.fu}符${s.han}翻${chips}`;
}

/**
 * 翻・符・役満の詳細を入力するフォーム。行は常に同じ位置に描画する。
 * 変更のたびに onChange() を呼ぶ（呼び出し側が再描画する）。
 */
function winnerForm({ s, state, rule, names, tsumo, onChange }) {
  const n = rule.playerCount;
  // ありえない翻符（§6.1）は選ばせない。翻やツモ/ロンを変えてありえなくなったら 30符に寄せる
  const possible = (fu) => isPossibleHanFu({ han: s.han, fu, yakumanCount: 0 }, { tsumo, rule });
  if (!s.yakuman && !possible(s.fu)) s.fu = 30;
  const others = [];
  for (let i = 0; i < n; i++) if (i !== s.who) others.push(i);
  const frag = document.createDocumentFragment();

  append(frag,
    h("div", { class: "label" }, "翻"),
    choice(
      HAN_ITEMS,
      s.yakuman ? "yakuman" : s.han,
      (v) => {
        if (v === "yakuman") s.yakuman = true;
        else {
          s.yakuman = false;
          s.han = v;
        }
        onChange();
      },
      { class: "grid5" },
    ),
  );

  const slot = h("div", { class: "slot-detail" });
  if (!s.yakuman) {
    const kansai = isKansai(rule);
    const fuDim = s.han >= 5 || kansai;
    append(slot,
      h("div", { class: "label" }, kansai ? "符（関西式のため不要）" : fuDim ? `符（${hanName(s.han)}のため不要）` : "符"),
      choice(
        FU_ITEMS.map((it) => ({ ...it, disabled: fuDim || !possible(it.value) })),
        fuDim ? undefined : s.fu,
        (v) => {
          s.fu = v;
          onChange();
        },
        { class: "grid4" },
      ),
    );
  } else {
    const sekininOn = rule.sekinin;
    append(slot,
      h("div", { class: "label" }, "役満"),
      h(
        "div",
        { class: "row-inline" },
        h("span", { class: "inline-label" }, "個数"),
        choice(
          [1, 2, 3].map((v) => ({ value: v, label: ["役満", "ダブル", "トリプル"][v - 1] })),
          s.yakumanCount,
          (v) => {
            s.yakumanCount = v;
            if (s.sekininCount > v) s.sekininCount = v;
            onChange();
          },
        ),
      ),
      h(
        "div",
        { class: "row-inline" },
        h("span", { class: "inline-label" }, "包"),
        choice(
          [{ value: null, label: "なし", disabled: !sekininOn }, ...others.map((i) => ({ value: i, label: names[i], disabled: !sekininOn }))],
          sekininOn ? s.sekininWho : undefined,
          (v) => {
            s.sekininWho = v;
            onChange();
          },
        ),
      ),
      h(
        "div",
        { class: "row-inline" },
        h("span", { class: "inline-label" }, "責任分"),
        choice(
          [1, 2, 3].map((v) => ({ value: v, label: String(v), disabled: !sekininOn || s.sekininWho === null || v > s.yakumanCount })),
          sekininOn && s.sekininWho !== null ? s.sekininCount : undefined,
          (v) => {
            s.sekininCount = v;
            onChange();
          },
        ),
      ),
    );
  }
  frag.append(slot);
  if (rule.chips) {
    append(frag,
      h("div", { class: "label" }, "チップ（枚）"),
      choice(
        [0, 1, 2, 3, 4, 5].map((v) => ({ value: v, label: String(v) })),
        s.chips,
        (v) => {
          s.chips = v;
          onChange();
        },
        { class: "grid6" },
      ),
    );
  }
  return frag;
}

function whoLine(seat, state, names, extra = []) {
  const n = state.points.length;
  const dealer = dealerOf(state.kyoku, n);
  return h(
    "div",
    { class: "who-line" },
    seat !== null ? h("span", { class: "who-wind" }, windName(seat, state.kyoku, n)) : null,
    seat !== null ? h("span", { class: "who-name" }, names[seat]) : null,
    seat === dealer ? h("span", { class: "tag" }, "親") : null,
    state.honba > 0 ? h("span", { class: "tag" }, `${state.honba}本場`) : null,
    state.kyotaku > 0 ? h("span", { class: "tag" }, `供託${state.kyotaku}`) : null,
    ...extra,
  );
}

// ---- 和了入力（§8.3、単独）。1画面に1項目ずつ -----------------------------

const YAKUMAN_NAMES = ["役満", "ダブル役満", "トリプル役満"];
const STEP_TITLES = {
  who: "和了者",
  form: "ツモ／ロン",
  from: "放銃者",
  han: "翻",
  fu: "符",
  count: "役満の数",
  pao: "包（責任払い）",
  paoCount: "責任分",
  chips: "チップ（枚）",
};

/**
 * 和了入力シート。seat の和了を入力する。initial に既存の agari イベントを渡せる。
 * 1画面に1項目（ツモ／ロン → 放銃者 → 翻 → 符 → 確認）を出し、選んだら自動で次へ進む。
 * 満貫以上・関西式は符を、ツモは放銃者を飛ばす。役満は符の代わりに 数 → 包 → 責任分。
 * 上の経過（選んだ項目）と確認画面の各項目をタップするとその画面に戻る。選び直したら、まだ選んでいない画面か
 * 確認画面まで進む（選び直しで新しく要るようになった画面は通る）。
 * initial があれば確認画面から開く。selectSeat が真なら「和了者」の項目を出し、和了者を変えられる（ログからの編集・挿入用）。
 */
export function openAgariSheet({ state, rule, names, seat, onConfirm, initial = null, selectSeat = false }) {
  const n = rule.playerCount;
  const w0 = initial && initial.winners.find((w) => w.who === seat);
  const s = winnerState(seat, w0);
  const f = { tsumo: initial ? initial.tsumo : true, from: initial ? initial.from : null };
  const body = h("div", { class: "sheet-body wizard-body" });

  const setSeat = (v) => {
    const prev = seat;
    seat = v;
    s.who = v;
    // 和了者と放銃者・包が重なったら入れ替える（取り違えの修正が1タップで済む）
    if (f.from === v) f.from = prev;
    if (s.sekininWho === v) s.sekininWho = prev;
  };
  const others = () => [...Array(n).keys()].filter((i) => i !== seat);
  // ありえない翻符（§6.1）は選ばせない。翻やツモ／ロンを変えてありえなくなったら 30符に寄せる
  const possible = (fu) => isPossibleHanFu({ han: s.han, fu, yakumanCount: 0 }, { tsumo: f.tsumo, rule });
  const normalize = () => {
    if (!s.yakuman && !possible(s.fu)) s.fu = 30;
    if (s.sekininCount > s.yakumanCount) s.sekininCount = s.yakumanCount;
  };
  const needsFu = () => !s.yakuman && s.han < 5 && !isKansai(rule);
  const pao = () => s.yakuman && rule.sekinin;

  /** 今の入力で通る画面の順 */
  const steps = () => [
    ...(selectSeat ? ["who"] : []),
    "form",
    ...(f.tsumo ? [] : ["from"]),
    "han",
    ...(s.yakuman ? ["count", ...(pao() ? ["pao"] : []), ...(pao() && s.sekininWho !== null && s.yakumanCount > 1 ? ["paoCount"] : [])] : []),
    ...(needsFu() ? ["fu"] : []),
    ...(rule.chips ? ["chips"] : []),
    "confirm",
  ];
  let step = initial ? "confirm" : "form";
  const history = [];
  // 選んだ画面。まだ選んでいない画面では既定値を塗らない（選んだように見せない）
  const chosen = new Set(initial ? steps() : []);
  const sel = (k, v) => (chosen.has(k) ? v : undefined);
  const go = (next) => {
    history.push(step);
    step = next;
    render();
  };
  /**
   * 選んだら次へ。まだ選んでいない画面か、選び直しで新しく要るようになった画面か、確認画面まで進む。
   * 最初は順に進む。戻って選び直したときは、選び済みの画面を飛ばして元いたところへ戻る
   */
  const choose = (mutate) => (v) => {
    const before = steps();
    chosen.add(step);
    mutate(v);
    normalize();
    const list = steps();
    const rest = list.slice(list.indexOf(step) + 1);
    go(rest.find((k) => k === "confirm" || !chosen.has(k) || !before.includes(k) || (k === "from" && f.from === null)));
  };
  const back = () => {
    step = history.pop();
    render();
  };

  function buildEvent() {
    return { t: "agari", tsumo: f.tsumo, from: f.tsumo ? null : f.from, winners: [winnerFromState(s, rule)] };
  }
  const valid = () => f.tsumo || f.from !== null;

  /** 各画面の値の表示（上の経過と確認画面の項目） */
  const valueOf = (k) => {
    switch (k) {
      case "who":
        return names[seat];
      case "form":
        return f.tsumo ? "ツモ" : "ロン";
      case "from":
        return f.from === null ? "—" : `${names[f.from]}から`;
      case "han":
        return s.yakuman ? "役満" : hanName(s.han);
      case "fu":
        return `${s.fu}符`;
      case "count":
        return YAKUMAN_NAMES[s.yakumanCount - 1];
      case "pao":
        return s.sekininWho === null ? "包なし" : `包 ${names[s.sekininWho]}`;
      case "paoCount":
        return `責任分 ${s.sekininCount}`;
      case "chips":
        return `チップ${s.chips}枚`;
      default:
        return "";
    }
  };

  function stepChoice(k) {
    switch (k) {
      case "who":
        return choice(seatItems(state, names), sel(k, seat), choose(setSeat), { class: "grid2 wz-grid" });
      case "form":
        return choice(
          [
            { value: true, label: "ツモ" },
            { value: false, label: "ロン" },
          ],
          sel(k, f.tsumo),
          choose((v) => (f.tsumo = v)),
          { class: "grid2 wz-grid wz-big" },
        );
      case "from":
        return choice(others().map((i) => ({ value: i, label: seatLabel(i, state, names) })), sel(k, f.from), choose((v) => (f.from = v)), { class: "grid1 wz-grid" });
      case "han":
        return choice(
          HAN_ITEMS,
          sel(k, s.yakuman ? "yakuman" : s.han),
          choose((v) => {
            if (v === "yakuman") s.yakuman = true;
            else {
              s.yakuman = false;
              s.han = v;
            }
          }),
          { class: "wz-grid wz-han" },
        );
      case "fu":
        return choice(FU_ITEMS.map((it) => ({ ...it, disabled: !possible(it.value) })), sel(k, s.fu), choose((v) => (s.fu = v)), { class: "wz-grid wz-fu" });
      case "count":
        return choice(YAKUMAN_NAMES.map((label, i) => ({ value: i + 1, label })), sel(k, s.yakumanCount), choose((v) => (s.yakumanCount = v)), { class: "grid1 wz-grid" });
      case "pao":
        return choice(
          [{ value: null, label: "包なし" }, ...others().map((i) => ({ value: i, label: seatLabel(i, state, names) }))],
          sel(k, s.sekininWho),
          choose((v) => (s.sekininWho = v)),
          { class: "grid1 wz-grid" },
        );
      case "paoCount":
        return choice(
          [...Array(s.yakumanCount).keys()].map((i) => ({ value: i + 1, label: `${i + 1}個分` })),
          sel(k, s.sekininCount),
          choose((v) => (s.sekininCount = v)),
          { class: "grid1 wz-grid" },
        );
      case "chips":
        return choice([0, 1, 2, 3, 4, 5].map((v) => ({ value: v, label: String(v) })), sel(k, s.chips), choose((v) => (s.chips = v)), { class: "grid3 wz-grid" });
      default:
        return null;
    }
  }

  function render() {
    clear(body);
    const list = steps();
    // ここまでに選んだものを上に並べる。タップするとその画面に戻る（確認画面は項目の一覧から戻れるので出さない）
    const passed = step === "confirm" ? [] : list.slice(0, list.indexOf(step));
    const nav = h(
      "div",
      { class: "wz-nav" },
      history.length ? h("button", { type: "button", class: "btn-flat wz-back", onclick: back }, "戻る") : null,
      h(
        "div",
        { class: "wz-crumbs" },
        passed.map((k) => h("button", { type: "button", class: "wz-crumb", onclick: () => go(k) }, valueOf(k))),
      ),
    );
    // 進み具合。今の入力で通る画面の数で区切る（選び直しで通る画面が変われば区切りも変わる）。
    // ツモ／ロンを選ぶ前は既定のツモに寄せず、放銃者の画面も数える（ロンを選んで区切りが増えないように）
    const bar = !chosen.has("form") && !list.includes("from") ? [...list.slice(0, list.indexOf("form") + 1), "from", ...list.slice(list.indexOf("form") + 1)] : list;
    const progress = h(
      "div",
      { class: "wz-progress", role: "img", "aria-label": `${bar.length}項目中${bar.indexOf(step) + 1}項目め` },
      bar.map((k) => h("span", { class: `wz-step${k === step ? " now" : chosen.has(k) ? " done" : ""}` })),
    );
    append(body, whoLine(seat, state, names), progress, nav);

    if (step !== "confirm") {
      append(body, h("div", { class: "wz-title" }, STEP_TITLES[step]), stepChoice(step));
      return;
    }

    // 確認: 項目をタップするとその画面へ。プレビューと確定
    const items = h(
      "div",
      { class: "wz-items" },
      list
        .filter((k) => k !== "confirm")
        .map((k) =>
          h(
            "button",
            { type: "button", class: "wz-item", onclick: () => go(k) },
            h("span", { class: "wz-item-label" }, STEP_TITLES[k]),
            h("span", { class: "wz-item-value" }, valueOf(k)),
          ),
        ),
    );
    const side = h("div", { class: "wz-side" });
    if (valid()) {
      const ev = buildEvent();
      const pv = previewTable({ state, event: ev, rule, names });
      const gain = pv.next.points[seat] - state.points[seat];
      append(side,
        h("div", { class: "summary" }, winnerSummary(s, rule), h("span", { class: "summary-gain" }, ` ${fmtDelta(gain)}`)),
        pv.el,
        confirmRow(() => onConfirm(ev)),
      );
    } else {
      append(side, placeholderPreview({ state, names }), confirmRow(null, false));
    }
    append(body, h("div", { class: "wz-confirm" }, items, side));
  }

  render();
  // 高さは中身に合わせる（画面いっぱいにしない。卓面が見えたまま入れられる）
  return openSheet({ title: initial ? "和了の編集" : "和了入力", body });
}

// ---- 複数和了（ダブロン・トリロン） -----------------------------------------

/**
 * 複数和了シート。放銃者と、和了者ごとの翻符を入力する。
 */
export function openMultiRonSheet({ state, rule, names, onConfirm, initial = null }) {
  const n = rule.playerCount;
  let from = initial ? initial.from : null;
  const forms = new Map(); // who → winnerState
  if (initial) for (const w of initial.winners) forms.set(w.who, winnerState(w.who, w));
  const body = h("div", { class: "sheet-body" });

  function buildEvent() {
    const winners = [...forms.values()].sort((a, b) => a.who - b.who).map((s) => winnerFromState(s, rule));
    return { t: "agari", tsumo: false, from, winners };
  }
  // 複数和了なので和了者は 2 人以上。1 人なら通常の和了入力で入れる
  const valid = () => from !== null && forms.size >= 2 && !forms.has(from);

  function render() {
    clear(body);
    append(body,
      whoLine(null, state, names),
      h("div", { class: "label" }, "放銃者"),
      choice(
        seatItems(state, names),
        from,
        (v) => {
          from = v;
          forms.delete(v);
          render();
        },
        { class: "grid2" },
      ),
      h("div", { class: "label" }, "和了者（タップで追加・解除）"),
    );
    for (let i = 0; i < n; i++) {
      if (i === from) continue;
      const on = forms.has(i);
      append(body,
        h(
          "button",
          {
            type: "button",
            class: `chip wide${on ? " on" : ""}`,
            onclick: () => {
              if (on) forms.delete(i);
              else forms.set(i, winnerState(i));
              render();
            },
          },
          seatLabel(i, state, names),
          on ? h("span", { class: "chip-sub" }, ` ${winnerSummary(forms.get(i), rule)}`) : null,
        ),
      );
      if (on) {
        append(body, h("div", { class: "subform" }, winnerForm({ s: forms.get(i), state, rule, names, tsumo: false, onChange: render })));
      }
    }
    if (valid()) {
      const ev = buildEvent();
      const pv = previewTable({ state, event: ev, rule, names });
      append(body, h("div", { class: "summary" }, `${forms.size}人和了`), pv.el, confirmRow(() => onConfirm(ev)));
    } else {
      append(body,
        h("div", { class: "hint" }, from === null ? "放銃者を選んでください" : "和了者を2人以上選んでください（1人なら和了入力で）"),
        placeholderPreview({ state, names }),
        confirmRow(null, false),
      );
    }
  }

  render();
  return openSheet({ title: "複数和了", body });
}

// ---- 流局 ------------------------------------------------------------------

/**
 * 流局系のシートの席ボタン（風・名前・状態の縦並び、1行に全員）。名前は 1行で末尾を省く。
 * set を直接書き換えて onChange() を呼ぶ。sub(i) は状態の文（省略可）。
 */
function seatToggleRow(state, names, set, onChange, sub = null) {
  const n = state.points.length;
  return h(
    "div",
    { class: `choice seat-row seat-row-${n}` },
    names.map((name, i) =>
      h(
        "button",
        {
          type: "button",
          class: `chip tall${set.has(i) ? " on" : ""}`,
          onclick: () => {
            if (set.has(i)) set.delete(i);
            else set.add(i);
            onChange();
          },
        },
        h("span", { class: "chip-wind" }, windName(i, state.kyoku, n)),
        h("span", { class: "chip-name" }, name),
        sub ? h("span", { class: "chip-sub" }, sub(i)) : null,
      ),
    ),
  );
}

/**
 * 流局系のシートの中身を「選ぶ部分」と「結果と確定」に分けて置く。
 * 横向きでは左右 2列にして、スクロールなしで確定ボタンまで収める（縦向きは上下に続けて並べる）。
 */
function splitBody(body, main, side) {
  append(body, h("div", { class: "rk-split" }, h("div", { class: "rk-main" }, main), h("div", { class: "rk-side" }, side)));
}

/** 通常の流局。テンパイ者を選ぶ。 */
export function openRyuukyokuSheet({ state, rule, names, onConfirm, initial = null }) {
  const n = rule.playerCount;
  const tenpai = new Set(initial ? initial.tenpai : []);
  const body = h("div", { class: "sheet-body" });

  function buildEvent() {
    return { t: "ryuukyoku", type: "exhaustive", abortiveKind: null, tenpai: [...tenpai].sort((a, b) => a - b), nagashiBy: [] };
  }

  function render() {
    clear(body);
    const ev = buildEvent();
    const pv = previewTable({ state, event: ev, rule, names });
    const dealer = dealerOf(state.kyoku, n);
    const stays = rule.renchan === "tenpai" && tenpai.has(dealer);
    splitBody(
      body,
      [
        whoLine(null, state, names),
        h("div", { class: "label" }, "テンパイ者（タップで切替）"),
        seatToggleRow(state, names, tenpai, render, (i) => (tenpai.has(i) ? "テンパイ" : "ノーテン")),
      ],
      [h("div", { class: "summary" }, stays ? "親テンパイ: 連荘" : "親流れ", `（${state.honba + 1}本場）`), pv.el, confirmRow(() => onConfirm(ev))],
    );
  }

  render();
  return openSheet({ title: initial ? "流局の編集" : "流局", body });
}

/** 途中流局。種別を選ぶ。点数移動なし、親は連荘。 */
export function openAbortiveSheet({ state, rule, names, onConfirm, initial = null }) {
  // 種別は絞らない（§7）。古い rule に残る abortiveRyuukyoku は見ない
  const kinds = Object.keys(ABORTIVE_KIND_NAMES).map((k) => ({ value: k, label: ABORTIVE_KIND_NAMES[k] }));
  let kind = initial ? initial.abortiveKind : kinds[0].value;
  const body = h("div", { class: "sheet-body" });

  function buildEvent() {
    return { t: "ryuukyoku", type: "abortive", abortiveKind: kind, tenpai: [], nagashiBy: [] };
  }
  function render() {
    clear(body);
    splitBody(
      body,
      [
        whoLine(null, state, names),
        h("div", { class: "label" }, "種別"),
        choice(kinds, kind, (v) => {
          kind = v;
          render();
        }, { class: "grid2 kind-grid" }),
      ],
      [
        h("div", { class: "summary" }, `点数移動なし・親は連荘（${state.honba + 1}本場）`),
        h("div", { class: "hint" }, "供託はそのまま場に残ります"),
        confirmRow(() => onConfirm(buildEvent())),
      ],
    );
  }
  render();
  return openSheet({ title: initial ? "途中流局の編集" : "途中流局", body });
}

/** 流し満貫。成立者と（連荘判定用の）テンパイ者を選ぶ。 */
export function openNagashiSheet({ state, rule, names, onConfirm, initial = null }) {
  const n = rule.playerCount;
  const by = new Set(initial ? initial.nagashiBy : []);
  const tenpai = new Set(initial ? initial.tenpai : []);
  const body = h("div", { class: "sheet-body" });

  function buildEvent() {
    return {
      t: "ryuukyoku",
      type: "nagashi",
      abortiveKind: null,
      tenpai: [...tenpai].sort((a, b) => a - b),
      nagashiBy: [...by].sort((a, b) => a - b),
    };
  }
  function render() {
    clear(body);
    const main = [
      whoLine(null, state, names),
      h("div", { class: "label" }, "流し満貫の成立者"),
      seatToggleRow(state, names, by, render),
      h("div", { class: "label" }, "テンパイ者"),
      seatToggleRow(state, names, tenpai, render),
    ];
    if (by.size > 0) {
      const ev = buildEvent();
      const pv = previewTable({ state, event: ev, rule, names });
      const dealer = dealerOf(state.kyoku, n);
      const stays = rule.renchan === "tenpai" && tenpai.has(dealer);
      splitBody(body, main, [h("div", { class: "summary" }, stays ? "親テンパイ: 連荘" : "親流れ", `（${state.honba + 1}本場）`), pv.el, confirmRow(() => onConfirm(ev))]);
    } else {
      splitBody(body, main, [h("div", { class: "hint" }, "成立者を選んでください"), placeholderPreview({ state, names }), confirmRow(null, false)]);
    }
  }
  render();
  return openSheet({ title: initial ? "流し満貫の編集" : "流し満貫", body });
}

// ---- チョンボ ----------------------------------------------------------------

/** チョンボ。誰がチョンボしたかを選ぶ。manual ルールなら deltas を直接指定する。 */
export function openChomboSheet({ state, rule, names, onConfirm, initial = null }) {
  const n = rule.playerCount;
  let who = initial ? initial.who : null;
  const manual = rule.chomboRule === "manual";
  const deltas = initial && manual && initial.deltas ? initial.deltas.slice() : new Array(n).fill(0);
  const body = h("div", { class: "sheet-body" });

  function buildEvent() {
    const ev = { t: "chombo", who };
    if (manual) ev.deltas = deltas.slice();
    return ev;
  }
  function render() {
    clear(body);
    append(body,
      whoLine(null, state, names),
      h("div", { class: "label" }, "チョンボした人"),
      choice(seatItems(state, names), who, (v) => {
        who = v;
        render();
      }, { class: "grid2" }),
    );
    if (manual) {
      append(body, h("div", { class: "label" }, "点数移動を直接指定"));
      for (let i = 0; i < n; i++) {
        append(body,
          h(
            "div",
            { class: "row-inline" },
            h("span", { class: "inline-label" }, names[i]),
            h(
              "div",
              { class: "choice nowrap" },
              [-1000, -100, 100, 1000].map((d) =>
                h("button", { type: "button", class: "chip", onclick: () => {
                  deltas[i] += d;
                  render();
                } }, fmtDelta(d)),
              ),
            ),
            h("span", { class: "inline-value" }, fmtDelta(deltas[i])),
          ),
        );
      }
    }
    if (who !== null) {
      const ev = buildEvent();
      const pv = previewTable({ state, event: ev, rule, names });
      const riichiBack = state.round.riichi.filter(Boolean).length;
      append(body,
        h("div", { class: "summary" }, "この局はなかったことにする（局・本場は据え置き）"),
        riichiBack > 0 ? h("div", { class: "hint" }, `この局のリーチ棒 ${riichiBack}本は宣言者に戻ります`) : null,
        pv.el,
        confirmRow(() => onConfirm(ev)),
      );
    } else {
      append(body, h("div", { class: "hint" }, "チョンボした人を選んでください"), placeholderPreview({ state, names }), confirmRow(null, false));
    }
  }
  render();
  return openSheet({ title: initial ? "チョンボの編集" : "チョンボ", body });
}

// ---- 特殊終局の入口 ----------------------------------------------------------

/**
 * 特殊終局の種類を選ぶ。onPick(kind) の kind は
 * "ryuukyoku" | "abortive" | "nagashi" | "multiRon" | "chombo" | "adjust"
 */
export function openSpecialMenu({ rule, onPick, title = "特殊終局", withAdjust = true, withAgari = false }) {
  const items = [
    withAgari ? ["agari", "和了（1人）", "ツモ・ロン"] : null,
    ["ryuukyoku", "流局", "テンパイ料と連荘"],
    ["abortive", "途中流局", "九種九牌・四風連打など"],
    rule && rule.nagashiMangan === false ? null : ["nagashi", "流し満貫", "成立者に満貫"],
    ["multiRon", "複数和了", "ダブロン・トリロン"],
    ["chombo", "チョンボ", "罰符を払って局をやり直す"],
    withAdjust ? ["adjust", "手動修正", "点棒とのズレを直す"] : null,
  ].filter(Boolean);
  const body = h("div", { class: "sheet-body" });
  append(body,
    h(
      "div",
      { class: "menu-list" },
      items.map(([kind, label, sub]) =>
        h("button", { type: "button", class: "menu-item", onclick: () => onPick(kind) }, label, h("span", { class: "menu-sub" }, sub)),
      ),
    ),
  );
  return openSheet({ title, body });
}

/**
 * 既存の局末イベントを編集するシートを、イベントの種類に応じて開く。
 */
export function openEventEditor({ event, state, rule, names, onConfirm }) {
  const p = { state, rule, names, onConfirm, initial: event };
  if (event.t === "agari") {
    if (event.tsumo || event.winners.length === 1) return openAgariSheet({ ...p, seat: event.winners[0].who, selectSeat: true });
    return openMultiRonSheet(p);
  }
  if (event.t === "ryuukyoku") {
    if (event.type === "abortive") return openAbortiveSheet(p);
    if (event.type === "nagashi") return openNagashiSheet(p);
    return openRyuukyokuSheet(p);
  }
  if (event.t === "chombo") return openChomboSheet(p);
  throw new Error("編集できないイベント: " + event.t);
}

// ---- 手動修正 -------------------------------------------------------------

/**
 * 対象者を選び、実際の持ち点を直接入力する。差分を adjust イベントとして発行する。onAdjust(seat, delta)
 * チップを使うルールでは「点数／チップ」を切り替えられ、チップは実際の枚数を入れて onAdjust(seat, delta, "chips")。
 */
export function openAdjustSheet({ state, rule, names, onAdjust }) {
  const n = rule.playerCount;
  let seat = null;
  let text = "";
  let mode = "points"; // points | chips
  const body = h("div", { class: "sheet-body" });
  const current = (i) => (mode === "chips" ? (state.chips ? state.chips[i] : 0) : state.points[i]);
  const fmt = (v) => (mode === "chips" ? `${fmtDelta(v)}枚` : fmtPoints(v));

  function parsed() {
    const normalized = String(text).replace(/[,，\s]/g, "");
    if (!normalized) return null;
    const v = Number(normalized);
    return Number.isSafeInteger(v) ? v : null;
  }

  function render() {
    clear(body);
    const v = parsed();
    const delta = seat !== null && v !== null ? v - current(seat) : null;
    const input = h("input", {
      type: "text",
      inputmode: "numeric",
      class: "points-input",
      placeholder: seat === null ? "先に対象者を選ぶ" : mode === "chips" ? "実際の枚数" : "実際の点数",
      value: text,
      disabled: seat === null,
      oninput: (e) => {
        text = e.target.value;
        // 再描画せずに差分表示だけ更新する（入力中のキーボードを閉じない）
        const p = parsed();
        deltaEl.textContent = p === null ? "—" : fmtDelta(p - current(seat));
        confirmBtn.disabled = p === null || p === current(seat);
      },
    });
    const deltaEl = h("span", { class: "inline-value" }, delta === null ? "—" : fmtDelta(delta));
    const confirmBtn = h(
      "button",
      {
        type: "button",
        class: "btn-primary",
        disabled: delta === null || delta === 0,
        onclick: () => (mode === "chips" ? onAdjust(seat, parsed() - current(seat), "chips") : onAdjust(seat, parsed() - current(seat))),
      },
      "確定",
    );
    if (rule.chips) {
      append(body,
        choice(
          [
            { value: "points", label: "点数" },
            { value: "chips", label: "チップ" },
          ],
          mode,
          (m) => {
            mode = m;
            seat = null;
            text = "";
            render();
          },
          { class: "segmented" },
        ),
      );
    }
    append(body,
      h("div", { class: "label" }, "対象者"),
      choice(
        Array.from({ length: n }, (_, i) => ({ value: i, label: `${seatLabel(i, state, names)} ${fmt(current(i))}` })),
        seat,
        (s) => {
          seat = s;
          text = String(current(s));
          render();
          body.querySelector(".points-input")?.select();
        },
        { class: "grid2" },
      ),
      h("div", { class: "label" }, mode === "chips" ? "実際の枚数（手元のチップの収支をそのまま入力）" : "実際の点数（物理点棒の額をそのまま入力）"),
      h("div", { class: "row-inline" }, input, h("span", { class: "inline-label" }, "差分"), deltaEl),
      h("div", { class: "sheet-actions" }, confirmBtn),
    );
  }

  render();
  return openSheet({ title: "手動修正", body });
}

// ---- メニュー ------------------------------------------------------------

export function openMenu({ version, soundOn, onToggleSound, onTestSound, onAdjust, onEndGame, onBackToStart }) {
  const body = h("div", { class: "sheet-body" });
  append(body,
    h(
      "div",
      { class: "menu-list" },
      h(
        "button",
        { type: "button", class: "menu-item", onclick: onToggleSound },
        `効果音: ${soundOn ? "オン" : "オフ"}`,
        h("span", { class: "menu-sub" }, "リーチはチャイム、副露は電子音。タップで切替"),
      ),
      soundOn ? h("button", { type: "button", class: "menu-item", onclick: onTestSound }, "効果音を試す") : null,
      h("button", { type: "button", class: "menu-item", onclick: onAdjust }, "手動修正（点棒とのズレを直す）"),
      h("button", { type: "button", class: "menu-item", onclick: onEndGame }, "対局を終了する（手動終局）"),
      h("button", { type: "button", class: "menu-item", onclick: onBackToStart }, "開始画面へ戻る（対局は保持）"),
    ),
    h("div", { class: "hint" }, `バージョン ${version}`),
  );
  return openSheet({ title: "メニュー", body });
}

// ---- 終局 -----------------------------------------------------------------

/**
 * 終局ダイアログ。順位と持ち点を表示し、保存して終了するか、破棄するかを選ぶ。
 */
export function openOverDialog({ state, rule, names, reason, onSave, onDiscard }) {
  const n = rule.playerCount;
  const ranks = ranksOf(state.points);
  const order = [...Array(n).keys()].sort((a, b) => ranks[a] - ranks[b]);
  const body = h("div", { class: "sheet-body" });
  append(body,
    h("div", { class: "summary" }, reason),
    h(
      "div",
      { class: "preview" },
      order.map((i) =>
        h(
          "div",
          { class: "prow-line" },
          h("span", { class: "pv-name" }, `${ranks[i] + 1}位 ${names[i]}`),
          rule.chips ? h("span", { class: "pv-chips" }, `${fmtDelta(state.chips ? state.chips[i] : 0)}枚`) : null,
          h("span", { class: "pv-after" }, fmtPoints(state.points[i])),
        ),
      ),
    ),
    state.kyotaku > 0 ? h("div", { class: "hint" }, `供託 ${state.kyotaku}本が残っています（${rule.finalKyotaku === "remain" ? "場に残します" : "トップに加算します"}）`) : null,
    h(
      "div",
      { class: "sheet-actions" },
      h("button", { type: "button", class: "btn-primary", onclick: onSave }, "保存して終了"),
    ),
    onDiscard
      ? h("div", { class: "sheet-actions" }, h("button", { type: "button", class: "btn-secondary danger wide", onclick: onDiscard }, "保存せずに終了"))
      : null,
  );
  return openSheet({ title: "終局", body, kind: "dialog" });
}

/** アガリやめの選択（§5.6）。 */
export function openAgariYameDialog({ dealerName, onYame, onContinue }) {
  const body = h("div", { class: "sheet-body" });
  append(body,
    h("div", { class: "summary" }, `オーラスで親（${dealerName}）がトップです`),
    h("div", { class: "hint" }, "アガリやめにしますか？"),
    h(
      "div",
      { class: "sheet-actions two" },
      h("button", { type: "button", class: "btn-secondary", onclick: onContinue }, "続ける"),
      h("button", { type: "button", class: "btn-primary", onclick: onYame }, "やめる（終局）"),
    ),
  );
  return openSheet({ title: "アガリやめ", body, kind: "dialog" });
}

/**
 * 終了した対局のレート（円/pt）を直す（§8.5）。0 以上の数だけ確定できる。今と同じ値なら確定しない。
 */
export function openRateSheet({ rate, onConfirm }) {
  const body = h("div", { class: "sheet-body" });
  let text = String(rate);
  const parsed = () => (/^\d+(\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : null);
  const confirmBtn = h(
    "button",
    {
      type: "button",
      class: "btn-primary",
      disabled: true,
      onclick: () => {
        const v = parsed();
        if (v !== null) onConfirm(v);
      },
    },
    "確定",
  );
  const input = h("input", {
    type: "text",
    inputmode: "decimal",
    class: "points-input",
    value: text,
    oninput: (e) => {
      text = e.target.value;
      const v = parsed();
      confirmBtn.disabled = v === null || v === rate;
    },
  });
  append(body,
    h("div", { class: "label" }, "レート（円/pt）"),
    h("div", { class: "row-inline" }, input),
    h("div", { class: "sheet-actions" }, confirmBtn),
  );
  return openSheet({ title: "レートを変更", body });
}

/**
 * マージの名前の対応（§8.7）。取り込むデータの人ごとに、今のデータの誰に揃えるか、新しい人として足すかを選ぶ。
 * candidates: importCandidates の戻り値。roster: 今のデータの名簿。
 * check(choices) は誤りの文の配列を返す（空なら確定できる）。onConfirm(choices)。
 * 新しく足す人の名前が今のデータや他の候補とかぶるときだけ、その行に名前の入力欄を出す。
 */
export function openImportMapping({ candidates, roster, check, onConfirm }) {
  const body = h("div", { class: "sheet-body" });
  const choices = Object.fromEntries(candidates.map((c) => [c.id, c.target ? { to: c.target } : { to: null, name: c.name }]));
  const existingNames = new Set(roster.map((p) => p.name.trim()));
  const errorsBox = h("div", { class: "hint error map-errors", "aria-live": "polite" });
  const confirmBtn = h(
    "button",
    {
      type: "button",
      class: "btn-primary",
      onclick: () => {
        if (check(choices).length === 0) onConfirm(choices);
      },
    },
    "マージする",
  );
  const refresh = () => {
    const errors = check(choices);
    errorsBox.textContent = errors.join("\n");
    confirmBtn.disabled = errors.length > 0;
  };

  const row = (c) => {
    const collides = existingNames.has(c.name.trim()) || candidates.some((o) => o !== c && o.name.trim() === c.name.trim());
    const nameInput = h("input", {
      type: "text",
      value: c.name,
      autocomplete: "off",
      "aria-label": `${c.name} を足すときの名前`,
      oninput: (e) => {
        choices[c.id] = { to: null, name: e.target.value };
        refresh();
      },
    });
    const nameRow = h("div", { class: "map-name", hidden: !!c.target || !collides }, nameInput);
    const select = h(
      "select",
      {
        "aria-label": `${c.name} を揃える先`,
        onchange: (e) => {
          const to = e.target.value;
          choices[c.id] = to ? { to } : { to: null, name: nameInput.value };
          nameRow.hidden = !!to || !collides;
          refresh();
        },
      },
      h("option", { value: "", selected: !c.target }, "新しく追加"),
      roster.map((p) => h("option", { value: p.id, selected: c.target === p.id }, `${p.name} に揃える`)),
    );
    return h(
      "div",
      { class: "map-row" },
      h("div", { class: "map-head" }, h("b", null, c.name), h("span", { class: "map-sub" }, `対局 ${c.games}件`)),
      select,
      nameRow,
    );
  };

  append(body,
    h("div", { class: "label" }, "取り込むデータの人を、今のデータの誰に揃えるか選んでください"),
    candidates.map(row),
    errorsBox,
    h("div", { class: "sheet-actions" }, confirmBtn),
  );
  refresh();
  return openSheet({ title: "名前の対応", body });
}

/** 確認ダイアログ */
export function openConfirm({ title, message, okLabel = "OK", onOk }) {
  const body = h("div", { class: "sheet-body" });
  let sheet;
  append(body,
    h("div", { class: "summary" }, message),
    h(
      "div",
      { class: "sheet-actions two" },
      h("button", { type: "button", class: "btn-secondary", onclick: () => sheet.close() }, "キャンセル"),
      h(
        "button",
        {
          type: "button",
          class: "btn-primary",
          onclick: () => {
            sheet.close();
            onOk();
          },
        },
        okLabel,
      ),
    ),
  );
  sheet = openSheet({ title, body, kind: "dialog" });
  return sheet;
}

/**
 * 選んだ対局をまとめた収支と支払い（§8.5）。
 * props: { count, players: [{ name, games, pt, yen, chips, rankDist, effective, agari, houju, riichi, meld, maxAgari }],
 *          transfers: [{from,to,amount}], unsettledCount, onMarkSettled }
 * transfers の from / to は players の添字。null は卓外。
 * unsettledCount が 1 以上なら「精算済みにする」を出し、押すと onMarkSettled を呼ぶ。
 */
export function openCombinedSettlement({ count, players, transfers, unsettledCount = 0, onMarkSettled }) {
  const label = (i) => (i === null ? "卓外" : players[i].name);
  const withChips = players.some((p) => p.chips);
  const body = h("div", { class: "sheet-body" });
  append(body,
    h(
      "table",
      { class: "rtable" },
      h("thead", null, h("tr", null, h("th", null, "名前"), h("th", null, "対局"), h("th", null, "pt"), withChips ? h("th", null, "チップ") : null, h("th", null, "収支（円）"))),
      h(
        "tbody",
        null,
        players.map((p) =>
          h(
            "tr",
            null,
            h("td", { class: "name" }, p.name),
            h("td", null, String(p.games)),
            h("td", null, fmtPt(Math.round(p.pt * 10) / 10)),
            withChips ? h("td", null, fmtDelta(p.chips || 0)) : null,
            h("td", { class: p.yen > 0 ? "plus" : p.yen < 0 ? "minus" : "" }, fmtYen(p.yen)),
          ),
        ),
      ),
    ),
    h("div", { class: "summary" }, "支払い"),
    transfers.length
      ? transfers.map((t) => h("div", { class: "transfer" }, h("span", null, `${label(t.from)} → ${label(t.to)}`), h("span", { class: "amt" }, `${t.amount.toLocaleString("ja-JP")}円`)))
      : h("div", { class: "hint" }, "支払いはありません"),
    rangeStats(players),
    unsettledCount > 0 && onMarkSettled
      ? h("div", { class: "sheet-actions" }, h("button", { type: "button", class: "btn-primary", onclick: () => onMarkSettled() }, `精算済みにする（${unsettledCount}対局）`))
      : null,
  );
  return openSheet({ title: `まとめて精算（${count}対局）`, body });
}

/**
 * まとめて精算の範囲の成績（§8.5）。players の並び（収支の多い順）のまま
 * 順位ごとの回数の表と、和了・放銃・リーチ・副露の回数の表を出し、その下に最高打点を出す。
 * 4位の列は誰かが 4位を取ったとき（4人麻雀の対局を含むとき）だけ出す。
 * 成績の項目を持たない players（rankDist が無い）なら何も出さない。
 */
function rangeStats(players) {
  if (players.length === 0 || players.some((p) => !p.rankDist)) return null;
  const kyoku = new Set(players.map((p) => p.effective));
  const title = kyoku.size === 1 ? `成績（${[...kyoku][0]}局）` : "成績";
  const ranks = players.some((p) => p.rankDist[3] > 0) ? 4 : 3;
  const rankCols = Array.from({ length: ranks }, (_, r) => [`${r + 1}位`, (p) => p.rankDist[r]]);
  const kyokuCols = [["和了", "agari"], ["放銃", "houju"], ["リーチ", "riichi"], ["副露", "meld"]].map(([label, key]) => [label, (p) => p[key]]);
  const table = (cls, cols) =>
    h(
      "table",
      { class: `rtable ${cls}` },
      h("thead", null, h("tr", null, h("th", null, "名前"), cols.map(([label]) => h("th", null, label)))),
      h(
        "tbody",
        null,
        players.map((p) => h("tr", null, h("td", { class: "name" }, p.name), cols.map(([, get]) => h("td", null, String(get(p)))))),
      ),
    );
  const best = Math.max(...players.map((p) => p.maxAgari ?? -Infinity));
  const bestNames = players.filter((p) => p.maxAgari === best).map((p) => p.name);
  return [
    h("div", { class: "summary" }, title),
    table("range-ranks", rankCols),
    table("range-stats", kyokuCols),
    best > -Infinity
      ? h("div", { class: "transfer" }, h("span", null, `最高打点 ${bestNames.join("・")}`), h("span", { class: "amt" }, `${fmtPoints(best)}点`))
      : null,
  ];
}

/** 選択肢だけのシート（ログ画面の行操作など）。items: [{ label, sub?, onPick, danger? }] */
export function openActionSheet({ title, items }) {
  const body = h("div", { class: "sheet-body" });
  let sheet;
  append(body,
    h(
      "div",
      { class: "menu-list" },
      items.map((it) =>
        h(
          "button",
          {
            type: "button",
            class: `menu-item${it.danger ? " danger" : ""}`,
            onclick: () => {
              sheet.close();
              it.onPick();
            },
          },
          it.label,
          it.sub ? h("span", { class: "menu-sub" }, it.sub) : null,
        ),
      ),
    ),
  );
  sheet = openSheet({ title, body });
  return sheet;
}
