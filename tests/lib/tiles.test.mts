import assert from "node:assert/strict";
import { test } from "node:test";
import { belowCatalog, tileArea, toSquareMetres, wholeTiles } from "../../lib/tiles.ts";

test("tile area comes from the size in centimetres", () => {
  assert.equal(tileArea("60x60"), 0.36);
  assert.equal(tileArea("30 × 60"), 0.18);
  assert.equal(tileArea("40*40 cm"), 0.16);
  for (const unknown of ["Mixed", "", null, "0x60", "60"]) assert.equal(tileArea(unknown), null);
});

test("pieces and boxes become square metres", () => {
  assert.equal(toSquareMetres(10, "pieces", 0.36, 4), 3.6);
  assert.equal(toSquareMetres(3, "boxes", 0.36, 4), 4.32);
  assert.equal(toSquareMetres(7.5, "m2", 0.36, 4), 7.5);
});

test("a part tile suggests the next whole one", () => {
  assert.deepEqual(wholeTiles(10, 0.36), { pieces: 28, m2: 10.08 });
  assert.equal(wholeTiles(3.6, 0.36), null);
  assert.equal(wholeTiles(10, null), null);
});

test("only prices further below the catalog than the limit are flagged", () => {
  assert.equal(belowCatalog(950, 1000, 5), null);
  assert.equal(belowCatalog(940, 1000, 5), 6);
  assert.equal(belowCatalog(1100, 1000, 5), null);
  assert.equal(belowCatalog(1, null, 5), null);
});
