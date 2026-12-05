import assert from "node:assert/strict";
import test from "node:test";

import {
  REDUCED_MOTION,
  ROWS,
  ROW_WIDTH,
  TILES,
  collectCharacters,
  escapeXml,
  glyphId,
  measure,
  renderTile,
} from "./generate-profile-tiles.mjs";

// Stand-in outlines: every character is a box, spaces are empty. Lets the
// tests render every tile without Python, fonttools, or the fonts.
function fakeGlyphs() {
  const chars = collectCharacters();
  return Object.fromEntries(
    Object.entries(chars).map(([font, text]) => [
      font,
      {
        upm: 1000,
        glyphs: Object.fromEntries(
          [...text].map((char) => [char, char === " " ? { d: "", adv: 250 } : { d: "M0 0H500V700H0Z", adv: 600 }]),
        ),
      },
    ]),
  );
}

test("escapes characters that would break SVG markup", () => {
  assert.equal(escapeXml(`COM's <web> & "app"`), "COM&apos;s &lt;web&gt; &amp; &quot;app&quot;");
});

test("glyph ids are ASCII so they are valid in href fragments", () => {
  assert.equal(glyphId("display", "최"), "display-cd5c");
  assert.equal(glyphId("body", "'"), "body-27");
});

test("measure scales advance widths by font size and tracking", () => {
  const glyphs = { body: { upm: 1000, glyphs: { a: { adv: 500 }, b: { adv: 700 } } } };
  assert.equal(measure(glyphs, "body", "ab", 20), 24);
  assert.equal(measure(glyphs, "body", "ab", 20, 100), 26);
  assert.throws(() => measure(glyphs, "body", "c", 20), /No outline/);
});

test("layout check flags text over reserved art unless it is an overlay", () => {
  const glyphs = { body: { upm: 1000, glyphs: { a: { d: "M0 0H1V1Z", adv: 500 } } } };
  const tile = (overlay) => ({
    file: "probe",
    width: 400,
    height: 200,
    render: (cv) => `${cv.reserve([100, 60, 80, 80])}${cv.text("body", "aaaa", 90, 100, 20, "#000", { overlay })}`,
  });
  assert.deepEqual(renderTile(tile(false), glyphs).overflow, ["aaaa (art)"]);
  assert.deepEqual(renderTile(tile(true), glyphs).overflow, []);
});

test("every tile renders a closed SVG that defines each glyph it uses", () => {
  const glyphs = fakeGlyphs();
  for (const tile of TILES) {
    const { svg } = renderTile(tile, glyphs);
    assert.match(svg, new RegExp(`^<svg [^>]*viewBox="0 0 ${tile.width} ${tile.height}"`), tile.file);
    assert.ok(svg.trimEnd().endsWith("</svg>"), `${tile.file} is not closed`);
    const used = new Set([...svg.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]));
    const defined = new Set([...svg.matchAll(/<path id="([^"]+)"/g)].map((match) => match[1]));
    for (const id of used) assert.ok(defined.has(id), `${tile.file} uses undefined glyph ${id}`);
    assert.doesNotMatch(svg, /<text/, `${tile.file} should outline its text`);
  }
});

test("animated tiles define every motion they use and stop under reduced motion", () => {
  const glyphs = fakeGlyphs();
  let animated = 0;
  for (const tile of TILES) {
    const { svg } = renderTile(tile, glyphs);
    const classes = new Set([...svg.matchAll(/class="([^"]+)"/g)].flatMap((match) => match[1].split(" ")));
    if (!classes.size) {
      assert.doesNotMatch(svg, /<style>/, `${tile.file} has a style but nothing animated`);
      continue;
    }
    animated += 1;
    for (const name of classes) assert.match(svg, new RegExp(`\\.${name} \\{[^}]*animation:`), `${tile.file} has no rule for .${name}`);
    assert.ok(svg.includes(REDUCED_MOTION), `${tile.file} keeps moving with reduced motion`);
  }
  assert.ok(animated >= 10, `only ${animated} tiles move`);
});

test("each README row fills exactly one row width", () => {
  const byFile = new Map(TILES.map((tile) => [tile.file, tile]));
  for (const row of ROWS) {
    const tiles = row.map((file) => byFile.get(file));
    assert.ok(tiles.every(Boolean), `unknown tile in ${row}`);
    assert.equal(tiles.reduce((sum, tile) => sum + tile.width, 0), ROW_WIDTH, row.join(" + "));
    assert.equal(new Set(tiles.map((tile) => tile.height)).size, 1, `${row} mixes heights`);
  }
});

test("every tile appears in the README layout once", () => {
  const placed = ROWS.flat();
  assert.equal(new Set(placed).size, placed.length);
  assert.deepEqual([...placed].sort(), TILES.map((tile) => tile.file).sort());
});
