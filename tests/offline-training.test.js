import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { createTrainingMode } from '../src/training-mode.js';
import { createWorkoutStorage } from '../src/storage/workout-storage.js';

globalThis.IDBKeyRange = IDBKeyRange;
globalThis.document = { dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

function createMode({ storage, auth, saveSet, reconcileSet }) {
  let id = 0;
  return createTrainingMode({
    db: { collection: () => ({ doc: () => ({ id: `stable-${++id}` }) }) },
    auth,
    storage,
    prepareSet: async () => undefined,
    saveSet,
    reconcileSet,
    onError() {},
  });
}

test('offline multi-exercise sessions survive restart and reconcile before idempotent retry', async () => {
  globalThis.localStorage = new MemoryStorage();
  const auth = { currentUser: { uid: 'alice' } };
  const storage = createWorkoutStorage({ indexedDB, localStorage: globalThis.localStorage, databaseName: `offline-${randomUUID()}` });
  const remote = new Map();
  const attempts = [];
  let online = false;
  const saveSet = async ({ uid, set, snapshot, kind }) => {
    attempts.push({ uid, id: set.firestoreId, kind });
    if (!online) throw Object.assign(new Error('connection lost'), { code: 'unavailable' });
    if (kind === 'delete') remote.delete(set.firestoreId);
    else remote.set(set.firestoreId, snapshot);
  };
  const reconcileSet = async ({ uid, set, snapshot }) => {
    const existing = remote.get(set.firestoreId);
    if (!existing) return 'not-applied';
    if (existing.exercise !== snapshot.exercise || existing.date !== snapshot.date || existing.weight !== snapshot.weight || existing.repetitions !== snapshot.repetitions || (existing.rpe ?? null) !== (snapshot.rpe ?? null)) return 'conflict';
    return true;
  };

  let mode = createMode({ storage, auth, saveSet, reconcileSet });
  await mode.start('squat');
  const squat = mode.addSet();
  mode.updateSet(squat.id, { weight: '50', repetitions: '8' });
  mode.setExercise('press');
  const press = mode.addSet();
  mode.updateSet(press.id, { weight: '30', repetitions: '10' });
  const stableIds = [squat.firestoreId, press.firestoreId];

  await assert.rejects(mode.flush(), /connection lost/);
  assert.equal(mode.status(squat), 'Pending synchronization');
  const interruptedDraft = await storage.getDraft('alice', 'training');
  assert.deepEqual(interruptedDraft.sets.map((set) => set.boundExercise), ['squat', 'press']);
  assert.equal(interruptedDraft.sets[0].phase, 'uncertain');
  assert.equal(interruptedDraft.sets[0].firestoreId, stableIds[0]);
  mode.reset();

  mode = createMode({ storage, auth, saveSet, reconcileSet });
  await mode.start();
  assert.deepEqual(mode.state.sets.map((set) => set.boundExercise), ['squat', 'press']);
  assert.equal(mode.status(mode.state.sets[0]), 'Pending synchronization');
  assert.deepEqual(mode.state.sets.map((set) => set.firestoreId), stableIds);
  online = true;
  await mode.flush();

  assert.equal(remote.size, 2);
  assert.deepEqual([...remote.keys()].sort(), stableIds.sort());
  assert.deepEqual(mode.state.sets.map((set) => mode.status(set)), ['Saved to Firebase', 'Saved to Firebase']);
  assert.equal(attempts.filter((attempt) => attempt.kind === 'create' && attempt.id === stableIds[0]).length, 2);
  await mode.finish();
  assert.equal(await storage.getDraft('alice', 'training'), null);
  assert.deepEqual(await storage.listOperations('alice'), []);
  mode.reset();
});
