import assert from 'node:assert/strict';
import test from 'node:test';
import { pairShotRows } from './pair.js';

const members = [
  { user_id: 'host', slot: 0 },
  { user_id: 'guest-a', slot: 1 },
  { user_id: 'guest-b', slot: 2 },
];

test('orders legacy photos by the slots that actually shot the round', () => {
  const shots = [
    { user_id: 'guest-b', n: 0, path: 'right/round-0.jpg' },
    { user_id: 'guest-a', n: 0, path: 'left/round-0.jpg' },
    { user_id: 'guest-b', n: 1, path: 'right/round-1.jpg' },
  ];
  assert.deepEqual(pairShotRows(shots, members, 2), [
    { left: 'left/round-0.jpg', right: 'right/round-0.jpg' },
    { left: null, right: 'right/round-1.jpg' },
  ]);
});

test('keeps a lone legacy photo from the second slot on the right', () => {
  const shots = [{ user_id: 'guest-a', n: 0, path: 'guest-a/round-0.jpg' }];
  assert.deepEqual(pairShotRows(shots, members, 1), [
    { left: null, right: 'guest-a/round-0.jpg' },
  ]);
});

test('does not move the left photo when a host hides the last legacy right photo', () => {
  const shots = [
    { user_id: 'guest-a', n: 0, path: 'guest-a/round-0.jpg', hidden: false },
    { user_id: 'guest-b', n: 0, path: 'guest-b/round-0.jpg', hidden: true },
  ];
  assert.deepEqual(pairShotRows(shots, members, 1), [
    { left: 'guest-a/round-0.jpg', right: null },
  ]);
});

test('uses the recorded side even when only a later slot has photos', () => {
  const shots = [{ user_id: 'guest-a', n: 0, path: 'guest-a/round-0-left.jpg' }];
  assert.deepEqual(pairShotRows(shots, members, 1), [
    { left: 'guest-a/round-0-left.jpg', right: null },
  ]);
});

test('assigns an older client to the free side when the other recorded its side', () => {
  const shots = [
    { user_id: 'guest-a', n: 0, path: 'guest-a/round-0-right.jpg' },
    { user_id: 'guest-b', n: 0, path: 'guest-b/round-0.jpg' },
  ];
  assert.deepEqual(pairShotRows(shots, members, 1), [
    { left: 'guest-b/round-0.jpg', right: 'guest-a/round-0-right.jpg' },
  ]);
});
