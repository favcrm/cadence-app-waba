import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshPage } from '../../src/features/waba/paging.ts';

for (const kind of ['conversation', 'message']) {
  const key = row => row.id;
  const page = (ids, cursor) => ({ rows: ids.map(id => ({ id })), cursor });
  test(`${kind}: disjoint fresh head replaces cached window and cursor`, () => {
    assert.deepEqual(refreshPage(page(['old1', 'old2'], 'old-cursor'), 'old-cursor', page(['new1', 'new2'], 'new-cursor'), key), page(['new1', 'new2'], 'new-cursor'));
  });
  test(`${kind}: terminal cached page cannot hide late backfill`, () => {
    assert.deepEqual(refreshPage(page(['a', 'b'], null), null, page(['a', 'b'], 'backfill'), key), page(['a', 'b'], 'backfill'));
  });
  test(`${kind}: overlapping head retains a proven loaded tail`, () => {
    assert.deepEqual(refreshPage(page(['b', 'c', 'd'], 'older'), 'middle', page(['a', 'b'], 'next'), key), page(['a', 'b', 'c', 'd'], 'older'));
  });
  test(`${kind}: an exhausted live window stays open across an unchanged head poll`, () => {
    assert.deepEqual(refreshPage(page(['a', 'b', 'c'], null), 'next', page(['a', 'b'], 'next'), key), page(['a', 'b', 'c'], null));
  });
  test(`${kind}: new activity shifts the head without discarding exhausted history`, () => {
    assert.deepEqual(refreshPage(page(['a', 'b', 'c'], null), 'after-b', page(['new', 'a'], 'after-a'), key), page(['new', 'a', 'b', 'c'], null));
  });
  test(`${kind}: authoritative terminal head clears obsolete tail`, () => {
    assert.deepEqual(refreshPage(page(['b', 'c'], 'older'), 'middle', page(['a', 'b'], null), key), page(['a', 'b'], null));
  });
}
