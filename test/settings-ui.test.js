// 設定タブ（settings.js）を最小 DOM で描く。null が文字として混ざらないことも見る。

import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSettings } from "../src/ui/settings.js";
import { PRESETS, makeRule } from "../src/rules.js";
import { mockDom } from "./support/dom.js";

function render(isCustom) {
  return renderSettings({
    presets: PRESETS,
    rulesFor: () => makeRule(),
    isCustom: () => isCustom,
    initialPc: 4,
    version: "9.9.9",
    onChange: () => {},
  });
}

test("標準のままなら人数の下に説明を出さない", (t) => {
  mockDom(t);
  const text = render(false).textContent;
  assert.ok(!text.includes("null"), `null が混ざっている: ${text.slice(0, 80)}`);
  assert.ok(!text.includes("undefined"), "undefined が混ざっている");
  assert.ok(!text.includes("標準から変更あり"));
  assert.ok(text.includes("ウマ"), "ウマの節が無い");
  assert.ok(!text.includes("結果関連"), "節の名前が古い");
});

test("標準から変えていればその印だけ出す", (t) => {
  mockDom(t);
  const text = render(true).textContent;
  assert.ok(text.includes("標準から変更あり"));
  assert.ok(!text.includes("null"), "null が混ざっている");
});

test("数値欄を空にしても 0 を保存せず、元の値に戻す", (t) => {
  mockDom(t);
  const saved = [];
  const root = renderSettings({
    presets: PRESETS,
    rulesFor: () => makeRule(),
    isCustom: () => false,
    initialPc: 4,
    version: "9.9.9",
    onChange: (pc, rule) => saved.push(rule),
  });
  const input = root.find((el) => el.tag === "input" && el.type === "number" && el.value === "25000");
  const target = { value: "" };
  input.handlers.change({ target });
  assert.equal(saved.length, 0);
  assert.equal(target.value, "25000");
  target.value = "30000";
  input.handlers.change({ target });
  assert.equal(saved.at(-1).startPoints, 30000);
});

test("項目の小さい説明文は置かず、「?」を押したときだけ説明を出す（§8.9）", (t) => {
  mockDom(t);
  const root = render(false);
  assert.ok(!root.textContent.includes("リーチ棒の受け取り者"));
  assert.ok(!root.textContent.includes("枚数で数える"));
  const mark = root.find((el) => el.matches(".help-mark") && el["aria-label"] === "複数和了の説明");
  assert.ok(mark, "複数和了に「?」が無い");
  const help = root.find((el) => el.matches(".row-help") && el.textContent.includes("頭ハネ"));
  assert.equal(help.hidden, true);
  const event = { prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} };
  mark.handlers.click(event);
  assert.equal(help.hidden, false);
  assert.equal(event.prevented, true, "「?」のタップが入力欄に渡る");
  mark.handlers.click(event);
  assert.equal(help.hidden, true);
});

test("プリセットの削除は確認してから行う（§8.9）", (t) => {
  mockDom(t);
  const presets = [{ id: "a", name: "A", rule: makeRule() }, { id: "b", name: "B", rule: makeRule() }];
  const deleted = [];
  let pending = null;
  const root = renderSettings({
    rulesFor: () => makeRule(), isCustom: () => false, initialPc: 4, version: "9.9.9", onChange: () => {},
    presetsFor: () => presets, selectedId: () => "a",
    onDelete: (pc, id) => { deleted.push(id); return true; },
    confirmDelete: (name, onOk) => { pending = { name, onOk }; },
  });
  root.find((el) => el.tag === "button" && el.textContent === "削除").handlers.click();
  assert.equal(deleted.length, 0, "確認の前に消している");
  assert.equal(pending.name, "A");
  pending.onOk();
  assert.deepEqual(deleted, ["a"]);
});
