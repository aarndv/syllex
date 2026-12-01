import test from "node:test";
import assert from "node:assert/strict";
import { startReview, reveal, mark, restart, retakeMissed } from "../src/utils/reviewSession.ts";

const cards = [1, 2, 3].map((n) => ({ id: String(n), question: `Q${n}`, answer: `A${n}`, tag: null }));

test("unshuffled, shuffled, missed, and replay passes", () => {
  const initial = startReview(cards);
  assert.deepEqual(initial.cards.map((card) => card.id), ["1", "2", "3"]);
  assert.deepEqual(startReview(cards, true, () => 0).cards.map((card) => card.id), ["2", "3", "1"]);
  let pass = mark(reveal(initial), false);
  pass = mark(reveal(pass), true);
  pass = mark(reveal(pass), false);
  assert.equal(pass.complete, true);
  assert.deepEqual(pass.missed.map((card) => card.id), ["1", "3"]);
  assert.deepEqual(retakeMissed(pass).cards.map((card) => card.id), ["1", "3"]);
  assert.equal(restart(pass).missed.length, 0);
  assert.equal(startReview([]).complete, true);
  assert.equal(retakeMissed({ ...pass, missed: [] }).cards.length, 0);
});
