import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Bento tiles for the profile README.
//
// Every tile is its own SVG so each one can carry its own link. Tiles are laid
// out on a 1200-unit row: README rows place images side by side at widths that
// add up to 100%, and the gutter comes from MARGIN, the transparent edge inside
// every tile. Lettering is embedded as glyph outlines (see outline_text.py), so
// visitors see Black Han Sans and Noto Sans KR without having them installed.
//
// Run `node scripts/generate-profile-tiles.mjs` after editing a tile. It needs
// Python with fonttools and the two fonts installed locally; CI never runs it.

export const MARGIN = 10;
export const ROW_WIDTH = 1200;
const OUTPUT_DIRECTORY = new URL("../assets/tiles/", import.meta.url);
const OUTLINER = fileURLToPath(new URL("./outline_text.py", import.meta.url));

export const FONTS = {
  display: { file: "BlackHanSans-Regular.ttf" },
  body: { file: "NotoSansKR-VariableFont_wght.ttf", wght: 500 },
  bold: { file: "NotoSansKR-VariableFont_wght.ttf", wght: 700 },
};

export const COLORS = {
  violet: "#5B3CF5",
  violetDeep: "#25137A",
  violetSoft: "#D8D0FF",
  lavender: "#ECE8FF",
  ink: "#1C1A2E",
  inkRaised: "#2C2945",
  inkText: "#CFCBE6",
  phosphor: "#7DFFB3",
  wine: "#7C1F3E",
  wineDeep: "#4E0F25",
  wineSoft: "#FFC9D8",
  sky: "#1D74DB",
  skyDeep: "#06305E",
  skySoft: "#D7EBFF",
  sun: "#FFC53D",
  sunDeep: "#3D2400",
  sunSoft: "#FFE7A8",
  mint: "#2EC58C",
  mintDeep: "#04331F",
  mintSoft: "#C9F5E2",
  peach: "#FFD9C2",
  peachDeep: "#5C2A0E",
  rose: "#FFD3DF",
  roseDeep: "#5A1029",
  pink: "#E8457A",
  white: "#FFFFFF",
};
const K = COLORS;

export function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

const round = (value) => Math.round(value * 100) / 100;

export function glyphId(font, char) {
  return `${font}-${char.codePointAt(0).toString(16)}`;
}

export function measure(glyphs, font, text, size, tracking = 0) {
  const set = glyphs[font];
  const chars = [...text];
  let units = tracking * Math.max(chars.length - 1, 0);
  for (const char of chars) {
    const glyph = set.glyphs[char];
    if (!glyph) throw new Error(`No outline for "${char}" in ${font}`);
    units += glyph.adv;
  }
  return (units * size) / set.upm;
}

// Collects the glyphs a tile uses so each outline is defined once in <defs>
// and placed with <use>, and records text boxes for the overflow check.
class Canvas {
  constructor(glyphs, width, height) {
    this.glyphs = glyphs;
    this.width = width;
    this.height = height;
    this.used = new Map();
    this.boxes = [];
    this.reserved = [];
  }

  // Marks the area an illustration covers so the layout check can catch text
  // running into it. Takes [x, y, width, height] rectangles.
  reserve(...rects) {
    for (const [x, y, w, h] of rects) this.reserved.push({ left: x, right: x + w, top: y, bottom: y + h });
    return "";
  }

  // `overlay` is for labels drawn on top of an illustration on purpose.
  text(font, text, x, y, size, fill, options = {}) {
    const { anchor = "start", tracking = 0, rise = null, overlay = false } = options;
    const set = this.glyphs[font];
    const scale = size / set.upm;
    const width = measure(this.glyphs, font, text, size, tracking);
    const left = anchor === "end" ? x - width : anchor === "middle" ? x - width / 2 : x;
    this.boxes.push({ text, left, right: left + width, top: y - size * 0.8, bottom: y + size * 0.15, overlay });

    let cursor = 0;
    let index = 0;
    const uses = [];
    for (const char of text) {
      const glyph = set.glyphs[char];
      if (glyph.d) {
        const id = glyphId(font, char);
        this.used.set(id, glyph.d);
        const motion = rise === null ? "" : ` class="rise" style="animation-delay:${round(rise + index * 0.12)}s"`;
        uses.push(`<use href="#${id}" x="${cursor}"${motion}/>`);
        index += 1;
      }
      cursor += glyph.adv + tracking;
    }
    return `<g fill="${fill}" transform="translate(${round(left)} ${round(y)}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})">${uses.join("")}</g>`;
  }

  lines(font, lines, x, y, size, leading, fill, options) {
    return lines.map((line, index) => this.text(font, line, x, y + index * leading, size, fill, options)).join("\n");
  }

  pill(label, x, top, { bg, fg, size = 18 }) {
    const width = measure(this.glyphs, "bold", label, size) + 34;
    const height = size + 20;
    return `<rect x="${round(x)}" y="${top}" width="${round(width)}" height="${height}" rx="${height / 2}" fill="${bg}"/>
${this.text("bold", label, x + 17, top + height / 2 + size * 0.36, size, fg)}`;
  }

  defs() {
    return [...this.used].map(([id, d]) => `<path id="${id}" d="${d}"/>`).join("\n");
  }

  // Text closer than 20 units to the tile edge, or touching reserved art.
  overflow() {
    const hits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const problems = [];
    for (const box of this.boxes) {
      if (box.left < MARGIN + 20 || box.right > this.width - MARGIN - 20) problems.push(`${box.text} (edge)`);
      if (!box.overlay && this.reserved.some((art) => hits(box, art))) problems.push(`${box.text} (art)`);
    }
    return problems;
  }
}

// ---------------------------------------------------------------- motion

// NetLab's network, as offsets from its first node. The packet animation walks
// PACKET_ROUTE along these edges and rests at PACKET_REST, halfway down 0-2.
const NET_NODES = [
  [0, 0],
  [120, -30],
  [40, 110],
  [150, 90],
];
const NET_EDGES = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 3],
  [1, 2],
];
const PACKET_ROUTE = [0, 1, 3, 2, 0];
const PACKET_REST = [20, 55];

function packetFrames() {
  const leg = 88 / (PACKET_ROUTE.length - 1);
  return PACKET_ROUTE.map((node, index) => {
    const [dx, dy] = NET_NODES[node];
    const arrive = round(index * leg);
    const leave = index === PACKET_ROUTE.length - 1 ? 100 : round(index * leg + 6);
    return `${arrive}%, ${leave}% { transform: translate(${dx}px, ${dy}px); }`;
  }).join(" ");
}

// Animations, keyed by the class that triggers them; shell() embeds the rules a
// tile uses. Every element's own style is the finished drawing and the
// keyframes only move away from it, so with motion reduced (all animation off)
// or in a still frame the tile is complete. Loops idle for most of a cycle and
// use different lengths, so a page of tiles never moves in lockstep.
const MOTION = {
  // Hero name: the letters drop in one after another, once.
  rise: `@keyframes rise { from { opacity: 0; transform: translateY(-140px); } }
.rise { animation: rise 0.7s cubic-bezier(0.2, 0.9, 0.25, 1.15) both; }`,
  // A four-point star looks the same after a quarter turn, so the loop is seamless.
  twinkle: `@keyframes twinkle { 0%, 70% { transform: rotate(0deg) scale(1); } 82% { transform: rotate(45deg) scale(0.6); } 94%, 100% { transform: rotate(90deg) scale(1); } }
.twinkle { transform-box: fill-box; transform-origin: center; animation: twinkle 3.6s ease-in-out infinite both; }`,
  bob: `@keyframes bob { 0%, 55%, 100% { transform: translateY(0) rotate(0deg); } 66% { transform: translateY(-10px) rotate(-6deg); } 78% { transform: translateY(0) rotate(4deg); } 86% { transform: translateY(-3px) rotate(0deg); } 92% { transform: translateY(0) rotate(0deg); } }
.bob { transform-box: fill-box; transform-origin: center bottom; animation: bob 4.4s ease-in-out infinite both; }`,
  // Hidden at rest: the ring only exists while it pulses.
  ping: `@keyframes ping { 0% { opacity: 0.6; transform: scale(1); } 60%, 100% { opacity: 0; transform: scale(1.45); } }
.ping { opacity: 0; transform-box: fill-box; transform-origin: center; animation: ping 2.6s cubic-bezier(0.2, 0.6, 0.3, 1) infinite both; }`,
  type: `@keyframes type { 0%, 6% { opacity: 0; } 8%, 80% { opacity: 1; } 82%, 100% { opacity: 0; } }
.type { animation: type 5s linear infinite both; }`,
  blink: `@keyframes blink { 50% { opacity: 0; } }
.blink { animation: blink 1s steps(1, end) infinite; }`,
  spin: `@keyframes spin { to { transform: rotate(360deg); } }
.spin { transform-box: fill-box; transform-origin: center; animation: spin 18s linear infinite; }`,
  swing: `@keyframes swing { 0%, 50%, 100% { transform: rotate(0deg); } 60% { transform: rotate(-14deg); } 70% { transform: rotate(12deg); } 80% { transform: rotate(-4deg); } 88% { transform: rotate(0deg); } }
.swing { transform-box: fill-box; transform-origin: 50% 85%; animation: swing 3.8s ease-in-out infinite both; }`,
  // Runs on the same 3.8s clock as swing, flashing on the forward stroke.
  signal: `@keyframes signal { 0%, 58%, 100% { opacity: 1; } 66% { opacity: 0.15; } 74% { opacity: 1; } }
.signal { animation: signal 3.8s ease-in-out infinite both; }`,
  sunrise: `@keyframes sunrise { from { transform: translateY(48px); } }
.sunrise { animation: sunrise 2.4s cubic-bezier(0.2, 0.7, 0.2, 1) both; }`,
  scuttle: `@keyframes scuttle { 0%, 60%, 100% { transform: translateX(0) rotate(0deg); } 64% { transform: translateX(-6px) rotate(-8deg); } 68% { transform: translateX(6px) rotate(8deg); } 72% { transform: translateX(-5px) rotate(-6deg); } 76% { transform: translateX(4px) rotate(4deg); } 80% { transform: translateX(0) rotate(0deg); } }
.scuttle { transform-box: fill-box; transform-origin: center; animation: scuttle 3.4s ease-in-out infinite both; }`,
  hop: `@keyframes hop { 0%, 70%, 100% { transform: translateY(0); } 77% { transform: translateY(-12px); } 84% { transform: translateY(0); } 88% { transform: translateY(-3px); } 92% { transform: translateY(0); } }
.hop { animation: hop 4.2s ease-in-out infinite both; }`,
  // Drawn under the nodes, so the packet disappears into each one it reaches.
  packet: `@keyframes packet { ${packetFrames()} }
.packet { transform: translate(${PACKET_REST[0]}px, ${PACKET_REST[1]}px); animation: packet 6.4s ease-in-out infinite both; }`,
  // CHIP-8 draws sprites a row at a time; each row of the 8 is its own group.
  drw: `@keyframes drw { 0%, 4% { opacity: 0; } 5%, 86% { opacity: 1; } 87%, 100% { opacity: 0; } }
.drw { animation: drw 4.8s linear infinite both; }`,
  flutter: `@keyframes flutter { 0%, 100% { transform: skewY(0deg) scaleX(1); } 30% { transform: skewY(-7deg) scaleX(0.94); } 70% { transform: skewY(4deg) scaleX(0.98); } }
.flutter { transform-box: fill-box; transform-origin: left center; animation: flutter 1.9s ease-in-out infinite; }`,
  jump: `@keyframes jump { 0%, 45%, 100% { transform: translateY(0); } 60% { transform: translateY(-11px); } 75% { transform: translateY(0); } }
.jump { animation: jump 1.7s ease-in-out infinite both; }`,
  shoot: `@keyframes shoot { 0%, 50% { opacity: 1; transform: translateX(0); } 60% { opacity: 1; transform: translateX(-8px); } 68% { opacity: 0; transform: translateX(48px); } 70% { opacity: 0; transform: translateX(0); } 82%, 100% { opacity: 1; transform: translateX(0); } }
.shoot { animation: shoot 3.6s ease-in infinite both; }`,
  ring: `@keyframes ring { 0%, 64%, 100% { transform: rotate(0deg); } 67% { transform: rotate(-12deg); } 70% { transform: rotate(12deg); } 73% { transform: rotate(-10deg); } 76% { transform: rotate(10deg); } 79% { transform: rotate(-5deg); } 82% { transform: rotate(0deg); } }
.ring { transform-box: fill-box; transform-origin: center; animation: ring 4s linear infinite both; }`,
  eq: `@keyframes eq { 0%, 100% { transform: scaleY(1); } 50% { transform: scaleY(0.5); } }
.eq { transform-box: fill-box; transform-origin: center bottom; animation: eq 1.8s ease-in-out infinite both; }`,
};

export const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }";

// Wraps artwork in a group that a MOTION rule animates. Always a group: a CSS
// transform would replace an element's own transform attribute, not add to it.
function moving(name, content, { delay = 0, duration = 0 } = {}) {
  const timing = [delay ? `animation-delay:${round(delay)}s` : "", duration ? `animation-duration:${round(duration)}s` : ""]
    .filter(Boolean)
    .join(";");
  return `<g class="${name}"${timing ? ` style="${timing}"` : ""}>${content}</g>`;
}

// The <style> for the motion classes a tile's markup uses.
function motionStyle(body) {
  const names = new Set([...body.matchAll(/class="([^"]+)"/g)].flatMap((match) => match[1].split(" ")));
  if (!names.size) return "";
  const rules = [...names].map((name) => {
    if (!MOTION[name]) throw new Error(`No motion rule for class "${name}"`);
    return MOTION[name];
  });
  return `<style>\n${rules.join("\n")}\n${REDUCED_MOTION}\n</style>\n`;
}

function shell(canvas, { label, bg, body, rx = 36 }) {
  const { width, height } = canvas;
  const inner = { x: MARGIN, y: MARGIN, w: width - MARGIN * 2, h: height - MARGIN * 2 };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(label)}">
<title>${escapeXml(label)}</title>
${motionStyle(body)}<defs>
<clipPath id="frame"><rect x="${inner.x}" y="${inner.y}" width="${inner.w}" height="${inner.h}" rx="${rx}"/></clipPath>
${canvas.defs()}
</defs>
<g clip-path="url(#frame)">
<rect x="${inner.x}" y="${inner.y}" width="${inner.w}" height="${inner.h}" fill="${bg}"/>
${body}
</g>
</svg>
`;
}

// ---------------------------------------------------------------- artwork

const art = {
  sparkle(x, y, r, fill) {
    return `<path d="M${x} ${y - r}C${x + r * 0.16} ${y - r * 0.16} ${x + r * 0.16} ${y - r * 0.16} ${x + r} ${y}C${x + r * 0.16} ${y + r * 0.16} ${x + r * 0.16} ${y + r * 0.16} ${x} ${y + r}C${x - r * 0.16} ${y + r * 0.16} ${x - r * 0.16} ${y + r * 0.16} ${x - r} ${y}C${x - r * 0.16} ${y - r * 0.16} ${x - r * 0.16} ${y - r * 0.16} ${x} ${y - r}Z" fill="${fill}"/>`;
  },

  crown(x, y, fill) {
    return `<path d="M${x} ${y + 44}L${x - 4} ${y}L${x + 22} ${y + 22}L${x + 40} ${y - 6}L${x + 58} ${y + 22}L${x + 84} ${y}L${x + 80} ${y + 44}Z" fill="${fill}"/>
<rect x="${x}" y="${y + 52}" width="80" height="12" rx="6" fill="${fill}"/>`;
  },

  login(cv, x, y) {
    return `<g transform="translate(${x} ${y})">
<rect width="200" height="244" rx="28" fill="${K.wineDeep}"/>
<circle cx="100" cy="64" r="36" fill="${K.wine}"/>
<circle cx="100" cy="54" r="14" fill="${K.wineSoft}"/>
<path d="M74 92a26 22 0 0 1 52 0z" fill="${K.wineSoft}"/>
<rect x="26" y="122" width="148" height="38" rx="19" fill="${K.wine}"/>
${[52, 74, 96, 118].map((cx, i) => moving("type", `<circle cx="${cx}" cy="141" r="5.5" fill="${K.wineSoft}"/>`, { delay: i * 0.3 })).join("")}
${moving("blink", `<rect x="136" y="129" width="3" height="24" rx="1.5" fill="${K.white}"/>`)}
<rect x="26" y="174" width="148" height="40" rx="20" fill="${K.wineSoft}"/>
</g>
${cv.text("bold", "로그인", x + 100, y + 201, 17, K.wineDeep, { anchor: "middle", overlay: true })}
<g transform="translate(${x + 186} ${y + 14})">${moving(
      "spin",
      `${[0, 60, 120, 180, 240, 300].map((deg) => `<ellipse cx="0" cy="-11" rx="6" ry="11" fill="${K.white}" transform="rotate(${deg})"/>`).join("")}<circle r="6" fill="${K.sun}"/>`,
    )}</g>`;
  },

  phone(x, y) {
    const arc = (cx, flip) =>
      `<path d="M${cx} ${y - 34}a${flip * 34} 34 0 0 ${flip > 0 ? 1 : 0} 0 68" stroke="${K.skySoft}" stroke-width="7" stroke-linecap="round" fill="none"/>`;
    const handset = `<g transform="translate(${x} ${y}) rotate(-16)">
<rect x="-34" y="-62" width="68" height="124" rx="16" fill="${K.white}"/>
<rect x="-26" y="-50" width="52" height="90" rx="8" fill="${K.skyDeep}"/>
<circle cx="0" cy="-5" r="12" fill="${K.sun}"/>
<rect x="-10" y="49" width="20" height="5" rx="2.5" fill="${K.skyDeep}"/>
</g>`;
    return `${moving("swing", handset)}
${moving("signal", `${arc(x + 52, 1)}${arc(x - 52, -1)}`)}${moving("signal", `${arc(x + 72, 1)}${arc(x - 72, -1)}`, { delay: 0.1 })}`;
  },

  dawnBug(x, y) {
    const legs = [-12, 0, 12]
      .map(
        (dy) =>
          `<path d="M${x - 14} ${y + dy}l-16 ${dy / 2 - 4}M${x + 14} ${y + dy}l16 ${dy / 2 - 4}" stroke="${K.sunDeep}" stroke-width="5" stroke-linecap="round"/>`,
      )
      .join("");
    const bug = `${legs}
<ellipse cx="${x}" cy="${y}" rx="19" ry="25" fill="${K.sunDeep}"/>
<circle cx="${x}" cy="${y - 30}" r="12" fill="${K.sunDeep}"/>
<path d="M${x - 5} ${y - 40}l-10 -16M${x + 5} ${y - 40}l10 -16" stroke="${K.sunDeep}" stroke-width="4.5" stroke-linecap="round"/>
<path d="M${x} ${y - 20}v42" stroke="${K.sun}" stroke-width="3"/>`;
    // The bug starts fidgeting once the sun is up.
    return `${moving("sunrise", `<circle cx="${x}" cy="${y + 64}" r="74" fill="${K.sunSoft}"/>`)}
<rect x="${x - 110}" y="${y + 62}" width="220" height="6" rx="3" fill="${K.sunDeep}"/>
${moving("scuttle", bug, { delay: 1.6 })}`;
  },

  club(cv, x, y) {
    const people = [
      [56, K.violet],
      [120, K.sky],
      [184, K.sun],
    ];
    return `<g transform="translate(${x} ${y})">
<rect width="240" height="230" rx="26" fill="${K.white}"/>
<circle cx="26" cy="26" r="7" fill="#FF6B6B"/><circle cx="48" cy="26" r="7" fill="${K.sun}"/><circle cx="70" cy="26" r="7" fill="${K.mint}"/>
<rect x="0" y="50" width="240" height="3" fill="${K.lavender}"/>
${people
  .map(([cx, fill], i) =>
    moving(
      "hop",
      `<circle cx="${cx}" cy="104" r="30" fill="${fill}"/><circle cx="${cx}" cy="96" r="11" fill="${K.white}"/><path d="M${cx - 18} 124a18 15 0 0 1 36 0z" fill="${K.white}"/>`,
      { delay: i * 0.14 },
    ),
  )
  .join("")}
<rect x="22" y="152" width="196" height="56" rx="16" fill="${K.violetSoft}"/>
</g>
${cv.text("bold", "신입 부원 모집 중", x + 120, y + 188, 19, K.violetDeep, { anchor: "middle", overlay: true })}`;
  },

  network(x, y) {
    const nodes = NET_NODES;
    const at = ([nx, ny]) => [x + nx, y + ny];
    const lines = NET_EDGES
      .map(([a, b]) => {
        const [x1, y1] = at(nodes[a]);
        const [x2, y2] = at(nodes[b]);
        return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${K.mintDeep}" stroke-width="5" stroke-linecap="round"/>`;
      })
      .join("");
    const dots = nodes
      .map((node, index) => {
        const [cx, cy] = at(node);
        return index === 1
          ? `<rect x="${cx - 26}" y="${cy - 26}" width="52" height="52" rx="12" fill="${K.mintDeep}"/><path d="M${cx - 12} ${cy}h24M${cx} ${cy - 12}v24" stroke="${K.mintSoft}" stroke-width="5" stroke-linecap="round"/>`
          : `<circle cx="${cx}" cy="${cy}" r="24" fill="${K.white}" stroke="${K.mintDeep}" stroke-width="5"/>`;
      })
      .join("");
    // Drawn at the first node and moved to PACKET_REST (or along the route) by
    // the packet rule, between the edges and the nodes so it can slip into them.
    const packet = moving("packet", `<rect x="${x - 12}" y="${y - 9}" width="24" height="18" rx="5" fill="${K.sun}" stroke="${K.mintDeep}" stroke-width="3"/>`);
    return `${lines}${packet}${dots}`;
  },

  chip(x, y) {
    const cell = 12;
    const pins = [];
    for (let i = 0; i < 4; i += 1) {
      const offset = cell * (2 + i * 2);
      pins.push(
        `<rect x="${x + offset}" y="${y}" width="${cell}" height="${cell * 1.5}" fill="${K.phosphor}"/>`,
        `<rect x="${x + offset}" y="${y + cell * 10.5}" width="${cell}" height="${cell * 1.5}" fill="${K.phosphor}"/>`,
        `<rect x="${x}" y="${y + offset}" width="${cell * 1.5}" height="${cell}" fill="${K.phosphor}"/>`,
        `<rect x="${x + cell * 10.5}" y="${y + offset}" width="${cell * 1.5}" height="${cell}" fill="${K.phosphor}"/>`,
      );
    }
    const eight = ["011110", "100001", "011110", "100001", "100001", "011110"]
      .map((row, r) =>
        moving(
          "drw",
          [...row]
            .map((bit, c) =>
              bit === "1" ? `<rect x="${x + cell * (3 + c)}" y="${y + cell * (3 + r)}" width="${cell}" height="${cell}" fill="${K.ink}"/>` : "",
            )
            .join(""),
          { delay: r * 0.12 },
        ),
      )
      .join("");
    return `${pins.join("")}<rect x="${x + cell * 2}" y="${y + cell * 2}" width="${cell * 8}" height="${cell * 8}" fill="${K.phosphor}"/>${eight}`;
  },

  flag(x, y, fill) {
    const squares = [];
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        if ((r + c) % 2 === 0) squares.push(`<rect x="${x + 6 + c * 12}" y="${y + r * 12}" width="12" height="12" fill="${fill}"/>`);
      }
    }
    return `<rect x="${x}" y="${y}" width="5" height="64" rx="2.5" fill="${fill}"/>${moving(
      "flutter",
      `<rect x="${x + 6}" y="${y}" width="48" height="36" fill="none" stroke="${fill}" stroke-width="3"/>${squares.join("")}`,
    )}`;
  },

  // A one-pixel game on the screen: a block hopping on a floor.
  handheld(x, y, fill, screen) {
    return `<rect x="${x}" y="${y}" width="56" height="66" rx="10" fill="${fill}"/><rect x="${x + 8}" y="${y + 8}" width="40" height="26" rx="4" fill="${screen}"/><path d="M${x + 13} ${y + 29}h30" stroke="${fill}" stroke-width="2" stroke-linecap="round"/>${moving(
      "jump",
      `<rect x="${x + 17}" y="${y + 20}" width="8" height="8" rx="1.5" fill="${fill}"/>`,
    )}<path d="M${x + 14} ${y + 50}h14M${x + 21} ${y + 43}v14" stroke="${screen}" stroke-width="4" stroke-linecap="round"/><circle cx="${x + 42}" cy="${y + 50}" r="5" fill="${screen}"/>`;
  },

  bow(x, y, fill) {
    return `<path d="M${x + 10} ${y}a40 40 0 0 1 0 64" stroke="${fill}" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M${x + 10} ${y}v64" stroke="${fill}" stroke-width="2"/>${moving(
      "shoot",
      `<path d="M${x - 8} ${y + 32}h56" stroke="${fill}" stroke-width="4" stroke-linecap="round"/><path d="M${x + 48} ${y + 24}l10 8l-10 8z" fill="${fill}"/>`,
    )}`;
  },

  clock(x, y, fill, face) {
    return moving(
      "ring",
      `<circle cx="${x + 32}" cy="${y + 36}" r="27" fill="${fill}"/><circle cx="${x + 32}" cy="${y + 36}" r="20" fill="${face}"/><path d="M${x + 32} ${y + 36}v-12M${x + 32} ${y + 36}h9" stroke="${fill}" stroke-width="4" stroke-linecap="round"/><circle cx="${x + 10}" cy="${y + 8}" r="9" fill="${fill}"/><circle cx="${x + 54}" cy="${y + 8}" r="9" fill="${fill}"/>`,
    );
  },

  // Negative delays start each bar mid-cycle so they never move together.
  bars(x, y, fill) {
    const timing = [
      [1.6, -0.4],
      [2.1, -1.1],
      [1.3, -0.2],
      [1.9, -0.8],
    ];
    return [30, 52, 20, 64]
      .map((h, i) =>
        moving("eq", `<rect x="${x + i * 15}" y="${y + 64 - h}" width="11" height="${h}" rx="3" fill="${fill}"/>`, {
          duration: timing[i][0],
          delay: timing[i][1],
        }),
      )
      .join("");
  },

  envelope(x, y, fill, line) {
    return `<rect x="${x}" y="${y}" width="64" height="46" rx="8" fill="${fill}"/><path d="M${x + 6} ${y + 8}l26 20l26 -20" stroke="${line}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  },

  camera(x, y, fill) {
    return `<rect x="${x}" y="${y}" width="56" height="56" rx="16" fill="none" stroke="${fill}" stroke-width="5"/><circle cx="${x + 28}" cy="${y + 28}" r="12" fill="none" stroke="${fill}" stroke-width="5"/><circle cx="${x + 43}" cy="${y + 13}" r="3.5" fill="${fill}"/>`;
  },
};

// ---------------------------------------------------------------- hero

function heroName(cv) {
  // The sparkles wait until the name has landed.
  const body = `${cv.reserve([636, 58, 98, 106])}${moving("twinkle", art.sparkle(700, 92, 34, K.sun), { delay: 1.1 })}
${moving("twinkle", art.sparkle(650, 150, 14, K.violetSoft), { delay: 1.9 })}
${cv.text("bold", "안녕하세요, 저는", 62, 102, 30, K.violetSoft)}
${cv.text("display", "최준혁", 56, 282, 176, K.white, { rise: 0.15 })}
${cv.lines("body", ["떠오른 아이디어를 끝까지 만들어서", "누구나 바로 써 볼 수 있게 내놓는 걸 좋아해요."], 62, 350, 26, 40, K.violetSoft)}`;
  return shell(cv, { label: "안녕하세요, 저는 최준혁입니다", bg: K.violet, body });
}

function heroComs(cv) {
  const body = `${cv.pill("2026년 2학기", 44, 44, { bg: K.violet, fg: K.white })}
${cv.reserve([278, 40, 88, 70])}${moving("bob", art.crown(282, 46, K.sun), { delay: 0.8 })}
${cv.text("display", "COM's", 44, 232, 82, K.violetSoft)}
${cv.text("display", "회장", 44, 334, 104, K.white)}
${cv.lines("body", ["광운대학교 중앙", "컴퓨터 학술동아리"], 46, 378, 20, 28, K.inkText)}`;
  return shell(cv, { label: "2026년 2학기 광운대학교 중앙 컴퓨터 학술동아리 COM's 회장", bg: K.ink, body });
}

function heroSchool(cv) {
  const body = `${cv.text("bold", "광운대학교 컴퓨터공학과", 44, 84, 22, K.violetDeep)}
${cv.text("display", "26학번", 42, 172, 70, K.violet)}`;
  return shell(cv, { label: "광운대학교 컴퓨터공학과 26학번", bg: K.lavender, body, rx: 32 });
}

function heroPlay(cv) {
  const body = `${cv.reserve([58, 58, 104, 104])}${moving("ping", `<circle cx="110" cy="110" r="52" fill="none" stroke="${K.sunDeep}" stroke-width="6"/>`)}
<circle cx="110" cy="110" r="52" fill="${K.sunDeep}"/>
<path d="M96 84L136 110L96 136Z" fill="${K.sun}"/>
${cv.text("display", "설치 없이 바로 플레이", 192, 112, 50, K.sunDeep)}
${cv.text("body", "브라우저에서 열리는 프로젝트가 아래에 있어요", 194, 156, 22, K.sunDeep)}`;
  return shell(cv, { label: "설치 없이 바로 플레이할 수 있는 프로젝트가 아래에 있어요", bg: K.sun, body, rx: 32 });
}

// ---------------------------------------------------------------- projects

const LAYOUTS = {
  wide: { width: 800, height: 440, pad: 60, titleSize: 80, titleTop: 200, descSize: 23, descGap: 62, descLead: 38, techSize: 19 },
  narrow: { width: 400, height: 440, pad: 46, titleSize: 52, titleTop: 214, descSize: 21, descGap: 50, descLead: 33, techSize: 18 },
  half: { width: 600, height: 400, pad: 54, titleSize: 70, titleTop: 186, descSize: 22, descGap: 58, descLead: 35, techSize: 18 },
};

function projectTile(spec) {
  return (cv) => {
    const layout = LAYOUTS[spec.size];
    const { pad } = layout;
    const titleSize = spec.titleSize ?? layout.titleSize;
    const titleLead = titleSize * 1.02;
    const lastTitle = layout.titleTop + (spec.title.length - 1) * titleLead;
    const descTop = lastTitle + layout.descGap;
    const body = `${cv.pill(spec.badge, pad, 40, { bg: spec.pillBg, fg: spec.pillFg })}
${cv.reserve(...spec.artBoxes)}${spec.art(cv)}
${cv.lines("display", spec.title, pad - 3, layout.titleTop, titleSize, titleLead, spec.titleColor)}
${cv.lines("body", spec.desc, pad, descTop, layout.descSize, layout.descLead, spec.textColor)}
${cv.text("bold", spec.tech, pad, layout.height - MARGIN - 44, layout.techSize, spec.techColor)}`;
    return shell(cv, { label: `${spec.title.join(" ")}: ${spec.desc.join(" ")}`, bg: spec.bg, body });
  };
}

export const PROJECTS = [
  {
    file: "project-last-login",
    size: "wide",
    bg: K.wine,
    badge: "플레이 가능",
    pillBg: K.wineSoft,
    pillFg: K.wineDeep,
    title: ["마지막 로그인"],
    titleColor: K.white,
    desc: ["고인의 기기와 계정에 남은 기록을 조사하고", "찾아낸 진실을 누구에게 건넬지 정하는 게임"],
    textColor: K.wineSoft,
    tech: "TypeScript  /  브라우저와 Windows",
    techColor: K.white,
    art: (cv) => art.login(cv, 546, 126),
    artBoxes: [[546, 122, 204, 248]],
  },
  {
    file: "project-phonemote",
    size: "narrow",
    bg: K.sky,
    badge: "플레이 가능",
    pillBg: K.skySoft,
    pillFg: K.skyDeep,
    title: ["PhoneMote"],
    titleSize: 46,
    titleColor: K.white,
    desc: ["폰을 휘두르면 화면 속에서", "테니스, 볼링, 활쏘기가 돼요"],
    textColor: K.white,
    tech: "WebRTC  /  모션 센서",
    techColor: K.skySoft,
    art: () => art.phone(270, 104),
    artBoxes: [[164, 70, 212, 68], [216, 34, 108, 140]],
  },
  {
    file: "project-debug-till-dawn",
    size: "narrow",
    bg: K.sun,
    badge: "플레이 가능",
    pillBg: K.sunDeep,
    pillFg: K.sun,
    title: ["DEBUG", "TILL DAWN"],
    titleColor: K.sunDeep,
    desc: ["새벽까지 몰려드는 버그를", "코드로 쓸어 담는 로그라이크"],
    textColor: K.sunDeep,
    tech: "Phaser 3  /  TypeScript",
    techColor: K.sunDeep,
    // The sun sits behind the title on purpose; only the bug and horizon are kept clear.
    art: () => art.dawnBug(300, 80),
    artBoxes: [[190, 24, 200, 124]],
  },
  {
    file: "project-coms-website",
    size: "wide",
    bg: K.lavender,
    badge: "사이트 방문",
    pillBg: K.violet,
    pillFg: K.white,
    title: ["COM's 웹사이트"],
    titleSize: 64,
    titleColor: K.violet,
    desc: ["회장으로 운영하는 광운대 중앙 컴퓨터", "학술동아리의 공지, 회원, 행사 플랫폼"],
    textColor: K.violetDeep,
    tech: "React  /  Spring Boot  /  MySQL",
    techColor: K.violet,
    art: (cv) => art.club(cv, 524, 170),
    artBoxes: [[524, 170, 240, 230]],
  },
  {
    file: "project-netlab",
    size: "half",
    bg: K.mint,
    badge: "바로 실행",
    pillBg: K.mintDeep,
    pillFg: K.mintSoft,
    title: ["NetLab"],
    titleColor: K.mintDeep,
    desc: ["PC와 라우터를 이어 놓고", "패킷이 가는 길을 눈으로 따라가요"],
    textColor: K.mintDeep,
    tech: "TypeScript  /  Vite",
    techColor: K.mintDeep,
    art: () => art.network(396, 96),
    artBoxes: [[372, 40, 198, 190]],
  },
  {
    file: "project-chip8-rs",
    size: "half",
    bg: K.ink,
    badge: "오픈소스",
    pillBg: K.inkRaised,
    pillFg: K.phosphor,
    title: ["chip8-rs"],
    titleColor: K.phosphor,
    desc: ["에뮬레이터 라이브러리 없이 CPU부터", "직접 만든 CHIP-8 에뮬레이터"],
    textColor: K.inkText,
    tech: "Rust",
    techColor: K.phosphor,
    art: () => art.chip(414, 44),
    artBoxes: [[414, 44, 144, 144]],
  },
];

// ---------------------------------------------------------------- lab

// Each lab icon is drawn inside this 66 x 66 slot in the bottom-right corner,
// leaving the full tile width for the title.
const LAB_ICON = { x: 300, y: 146, size: 66 };

function labTile(spec) {
  return (cv) => {
    const { x, y, size } = LAB_ICON;
    const body = `${cv.reserve([x, y, size, size])}${spec.art(x, y)}
${cv.text("display", spec.title, 40, 100, spec.titleSize ?? 36, spec.ink)}
${cv.lines("body", spec.desc, 42, 146, 19, 29, spec.ink)}
${cv.text("bold", spec.tech, 42, 212, 16, spec.ink)}`;
    return shell(cv, { label: `${spec.title}: ${spec.desc.join(" ")}`, bg: spec.bg, body, rx: 30 });
  };
}

export const LAB = [
  {
    file: "lab-kart",
    bg: K.sunSoft,
    ink: K.sunDeep,
    title: "Kart Racer",
    desc: ["인터넷 멀티플레이까지", "되는 3D 카트 레이싱"],
    tech: "Godot 4  /  GDScript",
    art: (x, y) => art.flag(x + 6, y + 1, K.sunDeep),
  },
  {
    file: "lab-sigilweaver",
    bg: K.violetSoft,
    ink: K.violetDeep,
    title: "SIGILWEAVER",
    desc: ["카메라 앞에서 손으로", "인장을 맺는 로그라이트"],
    tech: "Phaser 3  /  MediaPipe",
    art: (x, y) =>
      `${moving("twinkle", art.sparkle(x + 38, y + 30, 28, K.violetDeep), { delay: 0.5, duration: 4.4 })}${moving("twinkle", art.sparkle(x + 10, y + 54, 10, K.violet), { delay: 2.3, duration: 4.4 })}`,
  },
  {
    file: "lab-pocket-console",
    bg: K.skySoft,
    ink: K.skyDeep,
    title: "Pocket Console",
    desc: ["안드로이드 폰을", "휴대용 게임기처럼"],
    tech: "Java  /  Android",
    art: (x, y) => art.handheld(x + 5, y, K.skyDeep, K.skySoft),
  },
  {
    file: "lab-history-heroes",
    bg: K.rose,
    ink: K.roseDeep,
    title: "History Heroes",
    desc: ["역사 인물이 영웅이 되는", "모바일 로그라이크"],
    tech: "Unity 6  /  C#",
    art: (x, y) => art.bow(x + 8, y + 1, K.roseDeep),
  },
  {
    file: "lab-rusty-alarm",
    bg: K.peach,
    ink: K.peachDeep,
    title: "Rusty Alarm",
    desc: ["Compose 화면 아래", "Rust로 짠 알람 로직"],
    tech: "Kotlin  /  Rust",
    art: (x, y) => art.clock(x + 1, y + 2, K.peachDeep, K.peach),
  },
  {
    file: "lab-kwtop",
    bg: K.mintSoft,
    ink: K.mintDeep,
    title: "kwtop",
    desc: ["GPU까지 보여 주는", "터미널 시스템 모니터"],
    tech: "Rust  /  ratatui",
    art: (x, y) => art.bars(x + 5, y + 1, K.mintDeep),
  },
];

// ---------------------------------------------------------------- contact

function contactTile(spec) {
  return (cv) => {
    const body = `${cv.reserve([292, 24, 92, 76])}${spec.art()}
${cv.text("display", spec.title, 40, 78, 38, spec.ink)}
${cv.text("body", spec.detail, 42, 116, 18, spec.sub)}`;
    return shell(cv, { label: `${spec.title}: ${spec.detail}`, bg: spec.bg, body, rx: 28 });
  };
}

export const CONTACT = [
  {
    file: "contact-mail",
    bg: K.violet,
    ink: K.white,
    sub: K.violetSoft,
    title: "메일 보내기",
    detail: "choijunhuk2007@gmail.com",
    art: () => art.envelope(300, 32, K.violetSoft, K.violet),
  },
  {
    file: "contact-instagram",
    bg: K.pink,
    ink: K.white,
    sub: K.rose,
    title: "인스타그램",
    detail: "@jh__k77",
    art: () => art.camera(304, 28, K.white),
  },
  {
    file: "contact-coms",
    bg: K.ink,
    ink: K.white,
    sub: K.inkText,
    title: "COM's 사이트",
    detail: "coms.kw.ac.kr",
    art: () => art.crown(298, 34, K.sun),
  },
];

// ---------------------------------------------------------------- catalogue

export const TILES = [
  { file: "hero-name", width: 800, height: 440, render: heroName },
  { file: "hero-coms", width: 400, height: 440, render: heroComs },
  { file: "hero-school", width: 400, height: 220, render: heroSchool },
  { file: "hero-play", width: 800, height: 220, render: heroPlay },
  ...PROJECTS.map((spec) => ({ file: spec.file, ...pick(LAYOUTS[spec.size]), render: projectTile(spec) })),
  ...LAB.map((spec) => ({ file: spec.file, width: 400, height: 240, render: labTile(spec) })),
  ...CONTACT.map((spec) => ({ file: spec.file, width: 400, height: 150, render: contactTile(spec) })),
];

// README rows: each row's tile widths must add up to ROW_WIDTH.
export const ROWS = [
  ["hero-name", "hero-coms"],
  ["hero-school", "hero-play"],
  ["project-last-login", "project-phonemote"],
  ["project-debug-till-dawn", "project-coms-website"],
  ["project-netlab", "project-chip8-rs"],
  ["lab-kart", "lab-sigilweaver", "lab-pocket-console"],
  ["lab-history-heroes", "lab-rusty-alarm", "lab-kwtop"],
  ["contact-mail", "contact-instagram", "contact-coms"],
];

function pick({ width, height }) {
  return { width, height };
}

export function renderTile(tile, glyphs) {
  const canvas = new Canvas(glyphs, tile.width, tile.height);
  const svg = tile.render(canvas);
  return { svg, overflow: canvas.overflow() };
}

// Every string a tile draws, grouped by font, gathered by rendering each tile
// against a recorder that accepts any character.
export function collectCharacters(tiles = TILES) {
  const chars = { display: new Set(), body: new Set(), bold: new Set() };
  const recorder = new Proxy(
    {},
    {
      get: (_, font) => ({
        upm: 1000,
        glyphs: new Proxy(
          {},
          {
            get: (__, char) => {
              chars[font]?.add(char);
              return { d: "", adv: 500 };
            },
          },
        ),
      }),
    },
  );
  for (const tile of tiles) renderTile(tile, recorder);
  return Object.fromEntries(Object.entries(chars).map(([font, set]) => [font, [...set].join("")]));
}

function loadOutlines(chars) {
  const result = spawnSync("python", [OUTLINER], {
    input: JSON.stringify({ fonts: FONTS, chars }),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  if (result.status !== 0) {
    throw new Error(`outline_text.py failed: ${result.stderr || result.error}`);
  }
  return JSON.parse(result.stdout);
}

async function generate() {
  const glyphs = loadOutlines(collectCharacters());
  await mkdir(OUTPUT_DIRECTORY, { recursive: true });
  const problems = [];
  let bytes = 0;
  for (const tile of TILES) {
    const { svg, overflow } = renderTile(tile, glyphs);
    if (overflow.length) problems.push(`${tile.file}: ${overflow.join(" | ")}`);
    bytes += Buffer.byteLength(svg);
    await writeFile(new URL(`${tile.file}.svg`, OUTPUT_DIRECTORY), svg);
  }
  if (problems.length) throw new Error(`Text too close to a tile edge or its artwork:\n${problems.join("\n")}`);
  console.log(`Wrote ${TILES.length} tiles (${Math.round(bytes / 1024)} KB) to assets/tiles/`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await generate();
}
