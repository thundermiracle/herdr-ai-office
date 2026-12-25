// ai-office-legend: オフィスの右上の「凡例」をクリックすると出る、キャラの見分け方。上から縦に、AI と model（髪の色と
// 小物）、effort（鉢巻きの色）、頭の上の印（火と電球）。絵はオフィスと同じ PNG を、オフィスと同じ大きさ（絵の 1 ピクセル =
// 2 論理 px）で、頭から上着まで（小物が見える所まで）出す。
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, shared } from "herdr";

const IMG = "mods/ai-office/img";
const S = 2; // 絵の 1 ピクセルの大きさ（オフィスの SCALE と同じ）
const SHOW_H = 18; // キャラの絵（18 x 24）の、上から見せる行
const BOX_W = 20; // 絵の枠の幅（キャラは真ん中）
// 頭の上の印の大きさと、キャラの絵の上に出る高さ（ai-office の scene.js の MARKS と同じ）
const MARKS = {
  flame: { img: "fx-flame-0", w: 10, h: 9, lift: 5 },
  flameMax: { img: "fx-flame-max-0", w: 16, h: 16, lift: 11 },
  bulb: { img: "bulb-0", w: 13, h: 13, lift: 13 },
};
// ポップアップの高さ。中身の高さに合わせるポップアップは、はみ出した分が切れてスクロールしないので、高さを決めて
// 中をスクロールさせる（ai-office-skills と同じ）。全部で約 700 あるので、窓が低くても出るよう少し低くする
const HEIGHT = 420;

// [絵の名前（img/char/<名前>-stand.png）, 名前（null は表の otherAi）]。見分け方は表の look の、絵の名前のもの
const LOOKS = [
  ["claude-opus", "opus"],
  ["claude-sonnet", "sonnet"],
  ["claude-haiku", "haiku"],
  ["claude-fable", "fable"],
  ["codex", "Codex"],
  ["other", null],
];
// [鉢巻きの色（img/band/<色>-stand.png。なしは null）, effort]。見分け方は表の band の、effort のもの
const BANDS = [
  [null, "low"],
  ["blue", "medium"],
  ["white", "high"],
  ["red", "xhigh"],
  ["red", "max"],
];
// [鉢巻きの色, 頭の上の印（MARKS）]。名前と見分け方は表の mark の、印のもの
const HEADS = [
  [null, "flame"],
  ["red", "flameMax"],
  [null, "bulb"],
];

// 画面の文（言語ごと。ai-office の text.js と同じ決まりで、表にない言語・文は英語）
const TEXT = {
  en: {
    looksHead: "AI and model (hair color and accessories; Claude Code wears an orange jacket)",
    bandsHead: "Effort (the headband; drawn on sonnet)",
    otherAi: "Other AI",
    look: {
      "claude-opus": "Dark brown hair, glasses, a tie",
      "claude-sonnet": "Brown hair (also when the model isn't known)",
      "claude-haiku": "Blond hair, a green leaf",
      "claude-fable": "Lilac hair, a star pin",
      codex: "Black hair, headphones, a teal jacket",
      other: "A purple jacket",
    },
    band: {
      low: "No headband",
      medium: "A blue headband",
      high: "A white headband",
      xhigh: "A red headband",
      max: "A red headband, and a big flame while editing",
    },
    marksHead: "Over the head (Claude Code with the hook)",
    mark: {
      flame: ["Flame", "Editing files or running commands"],
      flameMax: ["Big flame", "The same, at max effort"],
      bulb: ["Light bulb", "Plan mode"],
    },
  },
  ja: {
    looksHead: "AI と model（髪の色と小物。Claude Code は橙の上着）",
    bandsHead: "effort（鉢巻き。絵は sonnet）",
    otherAi: "ほかの AI",
    look: {
      "claude-opus": "こげ茶の髪・眼鏡・ネクタイ",
      "claude-sonnet": "茶色の髪（model が分からないときも）",
      "claude-haiku": "金髪・若葉",
      "claude-fable": "薄紫の髪・星のピン",
      codex: "黒髪・ヘッドホン・青緑の上着",
      other: "紫の上着",
    },
    band: {
      low: "鉢巻きなし",
      medium: "青の鉢巻き",
      high: "白の鉢巻き",
      xhigh: "赤の鉢巻き",
      max: "赤の鉢巻き、編集中の火が大きい",
    },
    marksHead: "頭の上（フックを入れた Claude Code）",
    mark: {
      flame: ["火", "ファイルの編集・コマンドの実行中"],
      flameMax: ["大きい火", "同じ（effort が max の人）"],
      bulb: ["電球", "プランモード中"],
    },
  },
};

// 今の言語の表: オフィスの上の帯の言語のボタンで選んだもの（shared の ai-office.lang）。OS に合わせるなら、オフィスが調べた
// OS の言語（ai-office.os-lang）
function words() {
  const choice = shared("ai-office.lang");
  return { ...TEXT.en, ...TEXT[choice && choice !== "auto" ? choice : shared("ai-office.os-lang")] };
}


// 頭の上の印のある人は、そのぶんだけ枠を高くして、キャラを下げる（印は頭の後ろに描く）
function icon(look, band, mark) {
  const over = MARKS[mark];
  const top = over?.lift ?? 0;
  const part = (img, w, h, y) => image(`${IMG}/${img}.png`).absolute().left(((BOX_W - w) / 2) * S).top(y * S).w(w * S).h(h * S);
  const layer = (img) => part(img, 18, 24, top);
  return div().relative().flex_none().w(BOX_W * S).h((SHOW_H + top) * S).overflow_hidden()
    .when(Boolean(over), (el) => el.child(part(over.img, over.w, over.h, 0)))
    .child(layer(`char/${look}-stand`))
    .when(Boolean(band), (el) => el.child(layer(`band/${band}-stand`)));
}

export default class Legend extends View {
  render() {
    const t = theme();
    const T = words();
    const head = (text) => div().flex_none().px(12).pt(10).pb(4).text_size(11.5).text_color(t.dim).child(text);
    const row = (look, band, mark, name, how) => h_flex().flex_none().px(10).py(2).gap(10).items_center()
      .child(icon(look, band, mark))
      .child(v_flex().min_w(0)
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(name))
        .child(div().text_size(11).text_color(t.muted).child(how)));
    return v_flex().w_full().h(HEIGHT).text_color(t.foreground)
      .child(v_flex().id("legend-list").flex_1().min_h(0).pb(8).overflow_y_scrollbar()
        .child(head(T.looksHead))
        .children(LOOKS.map(([look, name]) => row(look, null, null, name ?? T.otherAi, T.look[look])))
        .child(head(T.bandsHead))
        .children(BANDS.map(([band, name]) => row("claude-sonnet", band, null, name, T.band[name])))
        .child(head(T.marksHead))
        .children(HEADS.map(([band, mark]) => row("claude-sonnet", band, mark, ...T.mark[mark]))));
  }
}
