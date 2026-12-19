import test from 'node:test';
import assert from 'node:assert/strict';
import { newestWorkouts, previousSession } from '../src/domain/workout-history.js';
import { createTabata } from '../src/tabata.js';

test('history sorts day and time newest first with stable legacy order', () => {
  const rows = [
    { id: 'legacy', dayKey: '2026-12-01', exercise: 'squat', timestamp: new Date('2026-12-01T12:00:00Z') },
    { id: 'earlier', dayKey: '2026-12-02', exercise: 'squat', timestamp: new Date('2026-12-02T08:00:00Z') },
    { id: 'newer', dayKey: '2026-12-02', exercise: 'squat', timestamp: new Date('2026-12-02T12:00:00Z') },
    { id: 'today', dayKey: '2026-12-03', exercise: 'squat', timestamp: new Date('2026-12-03T08:00:00Z') },
  ];
  assert.deepEqual(newestWorkouts(rows).map((row) => row.id), ['today', 'newer', 'earlier', 'legacy']);
  assert.deepEqual(previousSession(rows, 'squat', '2026-12-03').map((row) => row.id), ['earlier', 'newer']);
});

test('timer uses elapsed time across pause, background, and completion without trailing rest', () => {
  let now = 0; const phases = [];
  const timer = createTabata({ now: () => now, onPhase: (view) => phases.push(view.phase) });
  assert.equal(timer.start({ work: 20, rest: 10, rounds: 2, sound: true }).phase, 'Work');
  now = 20000; assert.equal(timer.refresh().phase, 'Rest');
  now = 25000; timer.pause(); now = 90000; assert.equal(timer.refresh().remaining, 5);
  timer.resume(); now = 95000; assert.equal(timer.refresh().phase, 'Work');
  now = 115000; assert.equal(timer.refresh().phase, 'Complete');
  assert.deepEqual(phases, ['Rest', 'Work', 'Complete']);
  assert.equal(timer.reset().state, 'ready');
});

test('stored workout day remains authoritative across midnight and timezone differences', () => {
  const rows = [
    { id: 'late', exercise: 'squat', dayKey: '2026-04-01', timestamp: new Date('2026-04-02T00:30:00Z') },
    { id: 'old', exercise: 'squat', dayKey: '2026-03-31', timestamp: new Date('2026-04-01T22:00:00-07:00') },
    { id: 'today', exercise: 'squat', dayKey: '2026-04-02', timestamp: new Date('2026-04-02T06:00:00Z') },
  ];
  assert.deepEqual(previousSession(rows, 'squat', '2026-04-02').map(row => row.id), ['late']);
  assert.deepEqual(newestWorkouts(rows).map(row => row.id), ['today', 'old', 'late']);
});

test('phase callbacks respect sound configuration and reset clears progress', () => {
  let now = 0; const changes = [];
  const timer = createTabata({ now: () => now, onPhase: view => changes.push(view) });
  timer.start({ work: 1, rest: 1, rounds: 2, sound: false }); now = 1000;
  assert.equal(timer.refresh().phase, 'Rest'); assert.equal(changes[0].sound, false);
  assert.equal(timer.reset().state, 'ready');
  timer.start({ work: 1, rest: 1, rounds: 2, sound: true }); now = 2000;
  timer.refresh(); assert.equal(changes.at(-1).sound, true);
});

test('countdown beeps once at 3, 2, and 1 seconds for each active phase', () => {
  let now = 0; const countdown = [], phases = [];
  const timer = createTabata({ now: () => now, onCountdown: (view) => countdown.push([view.phase, view.remaining]), onPhase: (view) => phases.push(view.phase) });
  timer.start({ work: 5, rest: 5, rounds: 2, sound: true });
  now = 2000; timer.refresh(); timer.refresh(); now = 3000; timer.refresh(); now = 4000; timer.refresh();
  assert.deepEqual(countdown, [['Work', 3], ['Work', 2], ['Work', 1]]);
  now = 5000; timer.refresh(); assert.deepEqual(phases, ['Rest']);
  now = 7000; timer.refresh(); now = 8000; timer.refresh(); now = 9000; timer.refresh();
  assert.deepEqual(countdown.slice(-3), [['Rest', 3], ['Rest', 2], ['Rest', 1]]);
  now = 10000; assert.equal(timer.refresh().phase, 'Work');
  now = 15000; assert.equal(timer.refresh().phase, 'Complete');
  assert.equal(phases.at(-1), 'Complete');
});

test('countdown respects pause, disabled sound, and background resume without replay', () => {
  let now = 0; const countdown = [];
  const timer = createTabata({ now: () => now, onCountdown: (view) => countdown.push(view.remaining) });
  timer.start({ work: 8, rest: 2, rounds: 1, sound: true });
  now = 5000; timer.refresh(); assert.deepEqual(countdown, [3]);
  timer.pause(); now = 15000; timer.refresh(); assert.deepEqual(countdown, [3]);
  timer.resume(); timer.refresh(); assert.deepEqual(countdown, [3]);
  now = 16000; timer.refresh({ suppressCountdown: true });
  timer.refresh(); assert.deepEqual(countdown, [3]);
  timer.reset(); now = 20000; timer.start({ work: 4, rest: 1, rounds: 1, sound: false });
  now = 21000; timer.refresh(); now = 22000; timer.refresh(); now = 23000; timer.refresh();
  assert.deepEqual(countdown, [3]);
});

test('timer rejects invalid settings', () => {
  const timer = createTabata();
  assert.throws(() => timer.start({ work: 0, rest: 10, rounds: 8 }), /whole seconds/);
  assert.throws(() => timer.start({ work: 20, rest: 10, rounds: 101 }), /whole seconds/);
});
