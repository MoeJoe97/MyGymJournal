import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTrainingMode } from '../src/training-mode.js';
import { acquireWorkoutLock } from '../src/workout-lock.js';

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

globalThis.document = { dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness({ storage = new MemoryStorage(), auth = { currentUser: { uid: 'alice' } }, prepareSet, saveSet, reconcileSet } = {}) {
  globalThis.localStorage = storage;
  let nextId = 0;
  const writes = [];
  const documents = new Map();
  const db = { collection: () => ({ doc: () => ({ id: `stable-${++nextId}` }) }) };
  const mode = createTrainingMode({ db, auth, prepareSet, saveSet: saveSet || (async (operation) => { writes.push(operation); documents.set(operation.set.firestoreId, operation.snapshot); }), reconcileSet: reconcileSet || (async ({ set, snapshot }) => JSON.stringify(documents.get(set.firestoreId)) === JSON.stringify(snapshot)), onError() {} });
  return { mode, storage, auth, writes, documents };
}

function complete(mode) {
  const row = mode.addSet();
  mode.updateSet(row.id, { weight: '50', repetitions: '8' });
  return row;
}

test('rapid saves use one durable ID and wait for confirmation', async () => {
  const pending = deferred(), calls = [];
  const h = harness({ saveSet: (operation) => { calls.push(operation); return pending.promise; } });
  h.mode.start('squat'); const row = complete(h.mode);
  const savedDraft = JSON.parse(h.storage.getItem('gymJournal:trainingDraft:alice'));
  assert.equal(savedDraft.sets[0].firestoreId, row.firestoreId);
  const one = h.mode.flush(), two = h.mode.flush();
  await Promise.resolve();
  assert.equal(one, two); assert.equal(calls.length, 1); assert.equal(h.mode.status(row), 'Pending synchronization');
  pending.resolve(); await one;
  assert.equal(h.mode.status(row), 'Saved to Firebase'); assert.equal(calls[0].set.firestoreId, row.firestoreId);
  h.mode.reset();
});

test('edits during and after a save update the original document', async () => {
  const first = deferred(), calls = [];
  const h = harness({ saveSet: (operation) => { calls.push({ ...operation, snapshot: { ...operation.snapshot } }); return calls.length === 1 ? first.promise : Promise.resolve(); } });
  h.mode.start('squat'); const row = complete(h.mode);
  const initial = h.mode.flush(); h.mode.updateSet(row.id, { weight: '60' });
  first.resolve(); await initial;
  assert.equal(h.mode.status(row), 'Unsaved');
  await h.mode.flush();
  assert.deepEqual(calls.map((call) => call.kind), ['create', 'update']);
  assert.equal(calls[0].set.firestoreId, calls[1].set.firestoreId);
  assert.equal(calls[1].snapshot.weight, 60); assert.equal(h.mode.status(row), 'Saved to Firebase');
  h.mode.reset();
});

test('reload during an interrupted save keeps identity and does not create again', async () => {
  const wait = deferred(), h = harness({ saveSet: () => wait.promise });
  h.mode.start('squat'); const row = complete(h.mode); const inFlight = h.mode.flush().catch(() => {});
  await Promise.resolve();
  const saved = h.storage.getItem('gymJournal:trainingDraft:alice'); h.mode.reset();
  const restored = harness({ storage: h.storage, reconcileSet: async () => false });
  restored.mode.start();
  assert.equal(restored.mode.state.sets[0].firestoreId, row.firestoreId);
  assert.equal(restored.mode.status(restored.mode.state.sets[0]), 'Pending synchronization');
  await assert.rejects(restored.mode.flush(), /unconfirmed/);
  assert.equal(restored.writes.length, 0); assert.ok(saved);
  restored.mode.reset(); wait.resolve(); await inFlight;
});

test('reload recognizes a matching committed write without a duplicate', async () => {
  const wait = deferred(), h = harness({ saveSet: () => wait.promise });
  h.mode.start('squat'); const row = complete(h.mode); const inFlight = h.mode.flush().catch(() => {}); await Promise.resolve(); h.mode.reset();
  const restored = harness({ storage: h.storage, reconcileSet: async () => true });
  restored.mode.start(); await restored.mode.flush();
  assert.equal(restored.mode.state.sets[0].firestoreId, row.firestoreId);
  assert.equal(restored.mode.status(restored.mode.state.sets[0]), 'Saved to Firebase'); assert.equal(restored.writes.length, 0);
  restored.mode.reset(); wait.resolve(); await inFlight;
});

test('partial drafts survive leave, restart and account switching', async () => {
  const h = harness(); h.mode.start('squat'); const row = h.mode.addSet(); h.mode.updateSet(row.id, { weight: '12' }); await h.mode.leave(); h.mode.reset();
  h.auth.currentUser = { uid: 'bob' }; h.mode.start('press'); assert.equal(h.mode.state.sets.length, 0); h.mode.reset();
  h.auth.currentUser = { uid: 'alice' }; h.mode.start(); assert.equal(h.mode.state.sets[0].weight, '12');
  await assert.rejects(h.mode.finish(), /incomplete/);
  assert.ok(h.storage.getItem('gymJournal:trainingDraft:alice')); h.mode.reset();
});

test('network errors retain the pending intent and are not reported as saved', async () => {
  const h = harness({ saveSet: async () => { throw Object.assign(new Error('network interrupted'), { code: 'unavailable' }); } });
  h.mode.start('squat'); const row = complete(h.mode);
  await assert.rejects(h.mode.flush(), /network interrupted/);
  assert.equal(h.mode.status(row), 'Pending synchronization');
  const draft = JSON.parse(h.storage.getItem('gymJournal:trainingDraft:alice'));
  assert.equal(draft.sets[0].phase, 'uncertain'); assert.equal(draft.sets[0].firestoreId, row.firestoreId);
  h.mode.reset();
});

test('storage failure prevents Firestore writes', async () => {
  const storage = new MemoryStorage(); let fail = false;
  const original = storage.setItem.bind(storage); storage.setItem = (...args) => { if (fail) throw new Error('quota'); original(...args); };
  const h = harness({ storage }); h.mode.start('squat'); const row = complete(h.mode); fail = true;
  await assert.rejects(h.mode.flush(), /draft on this device/); assert.equal(h.writes.length, 0); assert.notEqual(h.mode.status(row), 'Saved to Firebase'); h.mode.reset();
});

test('legacy drafts retain existing IDs and reconcile before writing', async () => {
  const storage = new MemoryStorage();
  storage.setItem('gymJournal:trainingDraft:alice', JSON.stringify({ active: false, exercise: 'squat', date: '2026-05-01', sets: [{ id: 'old-row', firestoreId: 'old-firestore-id', weight: '20', repetitions: '4', rpe: '' }] }));
  const h = harness({ storage, reconcileSet: async ({ set }) => set.firestoreId === 'old-firestore-id' });
  h.mode.start(); await h.mode.flush();
  assert.equal(h.mode.state.sets[0].firestoreId, 'old-firestore-id');
  assert.equal(h.mode.status(h.mode.state.sets[0]), 'Saved to Firebase'); assert.equal(h.writes.length, 0); h.mode.reset();
});

test('complete inputs without an exercise are not saved', async () => {
  const h = harness(); h.mode.start(); const row = complete(h.mode); await h.mode.flush();
  assert.equal(h.mode.status(row), 'Unsaved'); assert.equal(h.writes.length, 0);
  await assert.rejects(h.mode.finish(), /incomplete/); h.mode.reset();
});

test('unreadable drafts are not overwritten on a second start', () => {
  const storage = new MemoryStorage(); storage.setItem('gymJournal:trainingDraft:alice', '{broken');
  const h = harness({ storage });
  assert.throws(() => h.mode.start('squat'), /could not be read/);
  assert.throws(() => h.mode.start('squat'), /could not be read/);
  assert.equal(storage.getItem('gymJournal:trainingDraft:alice'), '{broken'); h.mode.reset();
});

test('account switching prevents an old save finishing the new session', async () => {
  const pending = deferred(), h = harness({ saveSet: () => pending.promise });
  h.mode.start('squat'); complete(h.mode); const finish = h.mode.finish();
  h.auth.currentUser = { uid: 'bob' }; h.mode.reset(); h.mode.start('press');
  pending.resolve(); await assert.rejects(finish, /account changed/);
  assert.equal(h.mode.state.exercise, 'press'); assert.ok(h.storage.getItem('gymJournal:trainingDraft:alice')); h.mode.reset();
});

test('pre-write failures can be retried without an uncertain intent', async () => {
  let attempt = 0;
  const h = harness({ prepareSet: async () => { if (!attempt++) throw new Error('offline before write'); } });
  h.mode.start('squat'); const row = complete(h.mode);
  await assert.rejects(h.mode.flush(), /offline before write/);
  assert.equal(row.pending, undefined); assert.equal(row.phase, 'error');
  await h.mode.flush(); assert.equal(h.mode.status(row), 'Saved to Firebase'); assert.equal(h.writes.length, 1); h.mode.reset();
});

test('a confirmed rejection can be corrected and retried with the same ID', async () => {
  let attempt = 0;
  const h = harness({ saveSet: async () => { if (!attempt++) throw Object.assign(new Error('rejected'), { code: 'permission-denied' }); } });
  h.mode.start('squat'); const row = complete(h.mode); const id = row.firestoreId;
  await assert.rejects(h.mode.flush(), /rejected/); assert.equal(row.phase, 'error'); assert.deepEqual(row.pending, { kind: 'create', snapshot: { exercise: 'squat', date: h.mode.state.date, weight: 50, repetitions: 8, rpe: 8 } });
  await assert.rejects(h.mode.flush(), /rejected by Firebase/);
  h.mode.updateSet(row.id, { weight: '55' }); assert.equal(row.pending, null); await h.mode.flush();
  assert.equal(row.firestoreId, id); assert.equal(h.mode.status(row), 'Saved to Firebase'); h.mode.reset();
});

test('post-commit storage failure keeps the in-memory confirmation', async () => {
  const storage = new MemoryStorage(); let fail = false;
  const original = storage.setItem.bind(storage); storage.setItem = (...args) => { if (fail) throw new Error('quota'); original(...args); };
  const h = harness({ storage, saveSet: async () => { fail = true; } });
  h.mode.start('squat'); const row = complete(h.mode); await h.mode.flush();
  assert.equal(h.mode.status(row), 'Saved to Firebase'); assert.equal(row.pending, null); h.mode.reset();
});

test('switching exercises keeps each row bound and preserves saved IDs', async () => {
  const h = harness(); h.mode.start('squat'); const squat = h.mode.addSet();
  h.mode.updateSet(squat.id, { weight: '30', repetitions: '8' }); await h.mode.flush();
  const originalId = squat.firestoreId;
  h.mode.setExercise('press'); const press = h.mode.addSet();
  h.mode.updateSet(press.id, { weight: '20', repetitions: '10', rpe: '0' }); await h.mode.flush();
  h.mode.setExercise('squat'); h.mode.updateSet(squat.id, { repetitions: '9' }); await h.mode.flush();
  assert.equal(squat.firestoreId, originalId); assert.equal(h.writes.at(-1).snapshot.exercise, 'squat');
  assert.equal(h.writes.find((write) => write.snapshot.exercise === 'press').snapshot.rpe, 0);
  assert.equal(press.boundExercise, 'press'); h.mode.reset();
});

test('multi-exercise drafts restore saved and incomplete rows under their original exercises', async () => {
  const h = harness(); h.mode.start('squat'); const first = complete(h.mode); await h.mode.flush();
  h.mode.setExercise('press'); const partial = h.mode.addSet(); h.mode.updateSet(partial.id, { weight: '12' });
  await h.mode.leave(); h.mode.reset(); h.mode.start();
  assert.deepEqual(h.mode.state.sets.map(row => [row.boundExercise, row.firestoreId]), [['squat', first.firestoreId], ['press', partial.firestoreId]]);
  assert.equal(h.mode.status(h.mode.state.sets[0]), 'Saved to Firebase');
  await assert.rejects(h.mode.finish(), /incomplete/); h.mode.reset();
});

test('out-of-range RPE cannot be saved, and legacy zero remains zero', async () => {
  const h = harness(); h.mode.start('squat'); const row = complete(h.mode);
  h.mode.updateSet(row.id, { rpe: '11' }); await h.mode.flush();
  assert.equal(h.writes.length, 0); await assert.rejects(h.mode.finish(), /incomplete/);
  h.mode.updateSet(row.id, { rpe: '0' }); await h.mode.flush(); h.mode.reset(); h.mode.start();
  assert.equal(h.mode.state.sets[0].rpe, '0'); assert.equal(h.mode.status(h.mode.state.sets[0]), 'Saved to Firebase'); h.mode.reset();
});

test('selecting an exercise binds an existing partial row across switches', () => {
  const h = harness(); h.mode.start(); const row = h.mode.addSet();
  h.mode.updateSet(row.id, { weight: '30' }); h.mode.setExercise('press');
  h.mode.setExercise('squat'); assert.equal(row.boundExercise, 'press');
  assert.equal(row.weight, '30'); h.mode.reset();
});

test('blank and zero RPE remain distinct and survive later edits', async () => {
  const h = harness(); h.mode.start('squat'); const row = h.mode.addSet({ rpe: null });
  h.mode.updateSet(row.id, { weight: '50', repetitions: '8' });
  await h.mode.flush(); assert.equal(h.writes.at(-1).snapshot.rpe, null);
  h.mode.updateSet(row.id, { rpe: '0' }); await h.mode.flush();
  assert.equal(h.writes.at(-1).snapshot.rpe, 0);
  h.mode.updateSet(row.id, { repetitions: '9' }); await h.mode.flush();
  assert.equal(h.writes.at(-1).snapshot.rpe, 0); h.mode.reset();
});

test('leaving starts autosave without waiting for server confirmation', async () => {
  const pending = deferred(), calls = [];
  const h = harness({ saveSet: (operation) => { calls.push(operation); return pending.promise; } });
  h.mode.start('squat'); const row = complete(h.mode); await h.mode.leave();
  await Promise.resolve(); assert.equal(calls.length, 1); assert.equal(h.mode.state.active, false);
  assert.equal(row.phase, 'saving'); assert.ok(h.storage.getItem('gymJournal:trainingDraft:alice'));
  pending.resolve(); await h.mode.flush(); assert.equal(h.mode.status(row), 'Saved to Firebase'); h.mode.reset();
});

test('legacy rows without IDs require explicit discard and are never retried', async () => {
  const storage = new MemoryStorage();
  storage.setItem('gymJournal:trainingDraft:alice', JSON.stringify({ exercise: 'squat', date: '2026-05-01', sets: [{ id: 'legacy', weight: '20', repetitions: '4' }] }));
  const h = harness({ storage }); h.mode.start();
  await assert.rejects(h.mode.flush(), /no stable ID/); assert.equal(h.writes.length, 0);
  h.mode.discardSet('legacy'); assert.equal(h.mode.state.sets.length, 0); h.mode.reset();
});

test('conflicts block stale retries until explicitly discarded', async () => {
  const h = harness({ saveSet: async ({ kind }) => { if (kind === 'update') throw Object.assign(new Error('changed elsewhere'), { code: 'conflict' }); } });
  h.mode.start('squat'); const row = complete(h.mode); await h.mode.flush();
  h.mode.updateSet(row.id, { weight: '60' }); await assert.rejects(h.mode.flush(), /changed elsewhere/);
  assert.equal(row.phase, 'conflict'); await assert.rejects(h.mode.flush(), /workout editor/);
  h.mode.discardSet(row.id); h.mode.reset();
});

test('new rests use the device preference, default to 90 seconds, and isolate +30', () => {
  const h = harness();
  h.mode.start('squat');
  assert.equal(h.mode.state.timer.duration, 90);
  const first = h.mode.addSet(); h.mode.updateSet(first.id, { weight: '20' });
  h.mode.addRest(30);
  assert.equal(h.mode.state.timer.duration, 120);
  assert.equal(h.storage.getItem('gymJournal:restDuration'), null);
  h.storage.setItem('gymJournal:restDuration', '180');
  const second = h.mode.addSet(); h.mode.updateSet(second.id, { weight: '30' });
  assert.equal(h.mode.state.timer.duration, 180);
  assert.equal(h.storage.getItem('gymJournal:restDuration'), '180');
  h.mode.reset();
  const next = harness({ storage: h.storage });
  next.mode.start();
  assert.equal(next.mode.state.timer.duration, 180);
  next.mode.reset();
});

test('changing the default preserves a running timer and applies to the next set', () => {
  const h = harness();
  h.mode.start('squat');
  const first = h.mode.addSet(); h.mode.updateSet(first.id, { weight: '20' });
  h.mode.addRest(30);
  const currentTimer = { ...h.mode.state.timer };
  h.storage.setItem('gymJournal:restDuration', '60');
  assert.deepEqual(h.mode.state.timer, currentTimer);
  const next = h.mode.addSet(); h.mode.updateSet(next.id, { weight: '30' });
  assert.equal(h.mode.state.timer.duration, 60);
  assert.equal(h.storage.getItem('gymJournal:restDuration'), '60');
  h.mode.reset();
});

test('the shared rest selector belongs to the timer card, not the home actions', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const homeActions = html.match(/<div class="training-actions">.*?<\/div>/)?.[0];
  const timerCard = html.match(/<div id="restTimerCard".*?<\/select><\/div><\/div>/)?.[0];
  assert.ok(homeActions);
  assert.doesNotMatch(homeActions, /trainingRestDurationSelect|Default rest time/);
  assert.match(timerCard || '', /<label for="trainingRestDurationSelect">/);
  assert.match(timerCard || '', /id="trainingRestDurationSelect"/);
  assert.match(html, /id="restDurationSelect"/);
  assert.equal((html.match(/id="trainingRestDurationSelect"/g) || []).length, 1);
});

test('a running timer continues using timestamps after reload', () => {
  const originalNow = Date.now, originalDocument = globalThis.document;
  let now = 1000000, lastEvent;
  Date.now = () => now;
  globalThis.document = { dispatchEvent(event) { if (event.type === 'gymjournal:timer') lastEvent = event.detail; } };
  const h = harness();
  let restored;
  try {
    h.mode.start('squat');
    const row = h.mode.addSet(); h.mode.updateSet(row.id, { weight: '20' });
    h.mode.addRest(30);
    h.mode.reset(); now += 25000;
    restored = harness({ storage: h.storage }); restored.mode.start();
    assert.equal(lastEvent.remaining, 95);
    assert.equal(restored.mode.state.timer.duration, 120);
  } finally { h.mode.reset(); restored?.mode.reset(); Date.now = originalNow; globalThis.document = originalDocument; }
});

test('a paused draft restores its timer and ignores later preference changes', async () => {
  const h = harness(); h.storage.setItem('gymJournal:restDuration', '60');
  h.mode.start('squat'); const row = h.mode.addSet(); h.mode.updateSet(row.id, { weight: '20' });
  h.mode.addRest(30); h.mode.pause();
  const timer = { ...h.mode.state.timer };
  await h.mode.leave(); h.mode.reset();
  h.storage.setItem('gymJournal:restDuration', '180');
  const restored = harness({ storage: h.storage }); restored.mode.start();
  assert.deepEqual(restored.mode.state.timer, timer);
  restored.mode.pause(); assert.equal(restored.mode.state.timer.paused, false);
  restored.mode.reset();
});

test('timer uses elapsed timestamps across background and pause transitions', () => {
  const originalNow = Date.now, originalDocument = globalThis.document;
  let now = 1000000, lastEvent;
  Date.now = () => now;
  globalThis.document = { dispatchEvent(event) { if (event.type === 'gymjournal:timer') lastEvent = event.detail; } };
  const h = harness();
  try {
    h.mode.start('squat'); assert.equal(lastEvent.started, false);
    const row = h.mode.addSet(); h.mode.updateSet(row.id, { weight: '20' });
    assert.equal(lastEvent.remaining, 90);
    now += 25000; h.mode.refreshTimer(); assert.equal(lastEvent.remaining, 65);
    h.mode.pause(); assert.equal(lastEvent.paused, true);
    now += 60000; h.mode.refreshTimer(); assert.equal(lastEvent.remaining, 65);
    h.mode.addRest(30); assert.equal(lastEvent.remaining, 95);
    h.mode.pause(); assert.equal(lastEvent.paused, false);
    now += 100000; h.mode.refreshTimer(); assert.equal(lastEvent.remaining, 0);
  } finally { h.mode.reset(); Date.now = originalNow; globalThis.document = originalDocument; }
});

test('manual workout RPE defaults to 8 and cached history marks pending writes', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(html, /id="createRpeInput" value="8"/);
  assert.match(app, /orderBy\('timestamp', 'asc'\)\.get\(\)/);
  assert.match(app, /pendingSync: Boolean\(doc\.metadata\?\.hasPendingWrites\)/);
  assert.match(app, /exerciseLogSheet.*classList\.contains\('open'\).*renderExerciseLog\(\)/);
});

test('new sets default to RPE 8, preserve explicit zero and explicit null', async () => {
  const h = harness(); h.mode.start('squat');
  const defaultRow = h.mode.addSet(); assert.equal(defaultRow.rpe, '8');
  h.mode.updateSet(defaultRow.id, { weight: '45', repetitions: '8' }); await h.mode.flush();
  assert.equal(h.writes.at(-1).snapshot.rpe, 8);
  const zero = h.mode.addSet({ rpe: '0' }); h.mode.updateSet(zero.id, { weight: '45', repetitions: '8' }); await h.mode.flush();
  assert.equal(h.writes.at(-1).snapshot.rpe, 0);
  const nullRpe = h.mode.addSet({ rpe: null }); h.mode.updateSet(nullRpe.id, { weight: '45', repetitions: '8' }); await h.mode.flush();
  assert.equal(h.writes.at(-1).snapshot.rpe, null); h.mode.reset();
});

test('authenticated initialization does not reference removed workout suggestion elements', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  for (const removedElement of ['previousSessionCard', 'suggestedSetCard']) {
    assert.doesNotMatch(app, new RegExp(`\\b${removedElement}\\b`));
    assert.doesNotMatch(html, new RegExp(`\\bid=["']${removedElement}["']`));
  }
  assert.match(app, /trainingMode\?\.reset\(\)/);
  assert.match(app, /await syncUiForAuthenticatedUser\(user\)/);
  assert.match(app, /Use previous set values/);
  assert.match(app, /previousSets\[setPosition - 1\]/);
});

test('empty selected exercises are kept in a recovered draft without creating sets', async () => {
  const h = harness(); h.mode.start(); h.mode.setExercise('new-lift');
  await h.mode.leave(); h.mode.reset(); h.mode.start();
  assert.deepEqual(h.mode.state.exercises, ['new-lift']);
  assert.equal(h.mode.state.sets.length, 0); h.mode.reset();
});

test('starting a workout creates no set and empty exercises do not block a confirmed workout', async () => {
  const h = harness(); h.mode.start('squat'); assert.equal(h.mode.state.sets.length, 0);
  h.mode.setExercise('press'); h.mode.setExercise('squat');
  const row = complete(h.mode); await h.mode.flush();
  assert.deepEqual(h.mode.state.exercises, ['squat', 'press']);
  await h.mode.finish(); assert.equal(h.mode.state.active, false); h.mode.reset();
});

test('previous set suggestions are draft-only until explicitly accepted', async () => {
  const h = harness(); h.mode.start('squat');
  const suggestion = { exercise: 'squat', weight: 60, repetitions: 10, rpe: 8 };
  const row = h.mode.addSet({ rpe: '', suggestion });
  assert.equal(row.weight, ''); assert.equal(row.repetitions, ''); assert.equal(row.rpe, '');
  await h.mode.flush(); assert.equal(h.writes.length, 0);
  h.mode.updateSet(row.id, { weight: String(suggestion.weight), repetitions: String(suggestion.repetitions), rpe: String(suggestion.rpe) });
  await h.mode.flush(); assert.equal(h.writes.at(-1).snapshot.weight, 60); h.mode.reset();
});

test('empty and incomplete sets delete locally without Firestore calls', async () => {
  const h = harness(); h.mode.start('squat'); const empty = h.mode.addSet();
  await h.mode.removeSet(empty.id, async () => { throw new Error('must not delete'); });
  const incomplete = h.mode.addSet(); h.mode.updateSet(incomplete.id, { weight: '30' });
  await h.mode.removeSet(incomplete.id, async () => { throw new Error('must not delete'); });
  assert.equal(h.mode.state.sets.length, 0); assert.equal(h.writes.length, 0); h.mode.reset();
});

test('deleting a local row during asynchronous preparation prevents the stale Firestore write', async () => {
  const preparing = deferred();
  const h = harness({ prepareSet: () => preparing.promise });
  h.mode.start('squat'); const row = complete(h.mode);
  const pendingSave = h.mode.flush(); await Promise.resolve();
  await h.mode.removeSet(row.id, async () => {});
  preparing.resolve(1); await pendingSave;
  assert.equal(h.writes.length, 0); assert.equal(h.mode.state.sets.length, 0); h.mode.reset();
});

test('offline deletion persists a stable tombstone and reconciles before server deletion', async () => {
  let remote = null, deleteCalls = 0;
  const h = harness({
    saveSet: async ({ set, snapshot, kind }) => { if (kind === 'delete') { deleteCalls += 1; remote = null; } else remote = { ...snapshot }; },
    reconcileSet: async ({ set, snapshot }) => set.pending?.kind === 'delete' ? (remote ? 'not-applied' : true) : JSON.stringify(remote) === JSON.stringify(snapshot),
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
  try {
    h.mode.start('squat'); const row = complete(h.mode); await h.mode.flush(); const stableId = row.firestoreId;
    await h.mode.removeSet(row.id, async () => { throw new Error('offline deletion must not call Firebase'); });
    assert.equal(row.firestoreId, stableId); assert.equal(row.phase, 'deleting'); assert.equal(h.mode.status(row), 'Pending synchronization'); assert.ok(remote);
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
    await h.mode.flush();
    assert.equal(deleteCalls, 1); assert.equal(remote, null); assert.equal(h.mode.state.sets.length, 0);
  } finally {
    h.mode.reset();
    if (original) Object.defineProperty(globalThis, 'navigator', original); else delete globalThis.navigator;
  }
});

test('confirmed set deletion waits for remote success and keeps the row on failure', async () => {
  const h = harness(); h.mode.start('squat'); const row = complete(h.mode); await h.mode.flush();
  await assert.rejects(h.mode.removeSet(row.id, async () => { throw new Error('permission denied'); }), /permission denied/);
  assert.equal(h.mode.state.sets[0].id, row.id); assert.equal(h.mode.state.sets[0].phase, 'deleting');
  await h.mode.removeSet(row.id, async ({ snapshot }) => { assert.equal(snapshot.exercise, 'squat'); });
  assert.equal(h.mode.state.sets.length, 0); h.mode.reset();
});

test('uncertain rows without snapshots remain recoverable instead of being discarded', async () => {
  const storage = new MemoryStorage();
  storage.setItem('gymJournal:trainingDraft:alice', JSON.stringify({ exercise: 'squat', date: '2026-05-01', sets: [{ id: 'uncertain-row', firestoreId: 'stable-id', boundExercise: 'squat', weight: '20', repetitions: '5', rpe: '8', phase: 'uncertain' }] }));
  const h = harness({ storage }); h.mode.start();
  await assert.rejects(h.mode.removeSet('uncertain-row', async () => {}), /no recovery snapshot/);
  assert.equal(h.mode.state.sets.length, 1); h.mode.reset();
});

test('uncertain set deletion reconciles before removing its recovery intent', async () => {
  const h = harness({ saveSet: async () => { throw Object.assign(new Error('connection lost'), { code: 'unavailable' }); }, reconcileSet: async () => false });
  h.mode.start('squat'); const row = complete(h.mode); await assert.rejects(h.mode.flush());
  await assert.rejects(h.mode.removeSet(row.id, async () => {}), /still unconfirmed/);
  assert.equal(h.mode.state.sets[0].id, row.id); h.mode.reset();
});

test('workout locks refuse another tab and unsupported browsers', async () => {
  let held = false;
  const locks = { request: async (_name, _options, callback) => {
    if (held) return callback(null);
    held = true; try { return await callback({ name: 'lock' }); } finally { held = false; }
  } };
  const release = await acquireWorkoutLock('alice', locks);
  await assert.rejects(acquireWorkoutLock('alice', locks), /another tab/);
  release(); await new Promise((resolve) => setTimeout(resolve, 0));
  const releaseAgain = await acquireWorkoutLock('alice', locks); releaseAgain();
  await assert.rejects(acquireWorkoutLock('alice', {}), /Web Locks/);
});
