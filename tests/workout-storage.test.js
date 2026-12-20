import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { createWorkoutStorage } from '../src/storage/workout-storage.js';

globalThis.IDBKeyRange = IDBKeyRange;

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

function createStorage(options = {}) {
  return createWorkoutStorage({ indexedDB, localStorage: new MemoryStorage(), databaseName: `workouts-${randomUUID()}`, ...options });
}

const legacyTrainingKey = (uid) => `gymJournal:trainingDraft:${uid}`;
const legacyManualKey = (uid) => `gymJournal:workoutIntent:${uid}`;

test('migrates existing single-exercise and multi-exercise drafts only after verification', async () => {
  const localStorage = new MemoryStorage();
  const training = { active: true, owner: 'alice', exercise: 'squat', date: '2026-12-20', weight: '50', repetitions: '8', rpe: '8', timer: { duration: 120 } };
  const manual = { phase: 'saving', entries: [{ id: 'local-set', firestoreId: 'stable-set', exercise: 'squat' }, { id: 'local-drop', firestoreId: 'stable-drop', exercise: 'press', setType: 'drop' }] };
  localStorage.setItem(legacyTrainingKey('alice'), JSON.stringify(training));
  localStorage.setItem(legacyManualKey('alice'), JSON.stringify(manual));
  localStorage.setItem(legacyTrainingKey('bob'), JSON.stringify({ owner: 'bob', sets: [] }));
  const storage = createStorage({ localStorage });

  const result = await storage.migrateLegacyUser('alice');

  assert.deepEqual(result, { migrated: ['training', 'manual'], conflicts: [] });
  assert.deepEqual(await storage.getDraft('alice', 'training'), training);
  assert.deepEqual(await storage.getDraft('alice', 'manual'), manual);
  assert.equal(localStorage.getItem(legacyTrainingKey('alice')), null);
  assert.equal(localStorage.getItem(legacyManualKey('alice')), null);
  assert.equal(localStorage.getItem(legacyTrainingKey('bob')), JSON.stringify({ owner: 'bob', sets: [] }));
  assert.equal(await storage.getDraft('bob', 'training'), null);
});

test('keeps malformed, mismatched-owner, and conflicting legacy records untouched', async () => {
  const localStorage = new MemoryStorage();
  localStorage.setItem(legacyTrainingKey('alice'), '{broken');
  localStorage.setItem(legacyManualKey('alice'), JSON.stringify({ owner: 'bob', entries: [] }));
  const storage = createStorage({ localStorage });
  await storage.putDraft('alice', 'manual', { phase: 'unsaved', entries: [{ id: 'new-local-row' }] });
  const conflicting = { phase: 'unsaved', entries: [{ id: 'old-local-row' }] };
  localStorage.setItem(legacyManualKey('alice'), JSON.stringify(conflicting));

  const result = await storage.migrateLegacyUser('alice');

  assert.deepEqual(result.migrated, []);
  assert.deepEqual(result.conflicts.sort(), [legacyManualKey('alice'), legacyTrainingKey('alice')].sort());
  assert.equal(localStorage.getItem(legacyTrainingKey('alice')), '{broken');
  assert.deepEqual(JSON.parse(localStorage.getItem(legacyManualKey('alice'))), conflicting);
  assert.deepEqual(await storage.getDraft('alice', 'manual'), { phase: 'unsaved', entries: [{ id: 'new-local-row' }] });
});

test('keeps per-user drafts and rebuilds the operation index without stale rows', async () => {
  const storage = createStorage();
  const draft = {
    exercise: 'squat', date: '2026-12-20',
    sets: [
      { id: 'row-a', firestoreId: 'set-a', boundExercise: 'squat', boundDate: '2026-12-20', weight: '50', repetitions: '8', rpe: '8', pending: { kind: 'create', snapshot: { exercise: 'squat' } } },
      { id: 'row-b', firestoreId: 'set-b', boundExercise: 'press', boundDate: '2026-12-20', weight: '30', repetitions: '10', rpe: '7', confirmed: { exercise: 'press', date: '2026-12-20', weight: 30, repetitions: 10, rpe: 7 } },
    ],
  };
  await storage.putDraft('alice', 'training', draft);
  await storage.putDraft('bob', 'training', { owner: 'bob', sets: [{ id: 'bob-row', firestoreId: 'bob-set' }] });

  assert.deepEqual(await storage.getDraft('alice', 'training'), draft);
  assert.deepEqual((await storage.listOperations('alice')).map(({ firestoreId, status }) => [firestoreId, status]).sort(), [['set-a', 'pending'], ['set-b', 'confirmed']]);
  await storage.putDraft('alice', 'training', { exercise: 'squat', sets: [{ id: 'row-c', firestoreId: 'set-c', phase: 'error' }] });
  assert.deepEqual((await storage.listOperations('alice')).map(({ firestoreId, status }) => [firestoreId, status]), [['set-c', 'error']]);
  assert.equal((await storage.listOperations('bob')).length, 1);
});

test('history edit and deletion intents share the durable operation store and survive draft updates', async () => {
  const storage = createStorage();
  const operation = { uid: 'alice', firestoreId: 'stable-history-id', source: 'history', operationKind: 'update', status: 'pending', intent: { expected: { weight: 60 }, desired: { weight: 62.5 } } };
  await storage.putOperation(operation);
  await storage.putDraft('alice', 'training', { sets: [{ id: 'row', firestoreId: 'training-id', phase: 'local' }] });
  assert.deepEqual((await storage.listOperations('alice')).filter((entry) => entry.source === 'history').map((entry) => [entry.firestoreId, entry.status]), [['stable-history-id', 'pending']]);
  await storage.putOperation({ ...operation, operationKind: 'delete', status: 'error' });
  assert.equal((await storage.listOperations('alice')).find((entry) => entry.source === 'history').operationKind, 'delete');
  await storage.deleteOperation('alice', operation.firestoreId);
  assert.equal((await storage.listOperations('alice')).some((entry) => entry.source === 'history'), false);
  assert.equal((await storage.listOperations('bob')).length, 0);
});

test('separate storage clients observe durable records from concurrent tabs', async () => {
  const databaseName = `workouts-tabs-${randomUUID()}`;
  const firstTab = createWorkoutStorage({ indexedDB, localStorage: new MemoryStorage(), databaseName });
  const secondTab = createWorkoutStorage({ indexedDB, localStorage: new MemoryStorage(), databaseName });

  await Promise.all([
    firstTab.putDraft('alice', 'training', { exercise: 'squat', sets: [{ id: 'alice-row', firestoreId: 'alice-set' }] }),
    secondTab.putDraft('bob', 'manual', { phase: 'saving', entries: [{ id: 'bob-row', firestoreId: 'bob-set' }] }),
  ]);

  assert.equal((await secondTab.getDraft('alice', 'training')).sets[0].firestoreId, 'alice-set');
  assert.equal((await firstTab.getDraft('bob', 'manual')).entries[0].firestoreId, 'bob-set');
  assert.equal((await firstTab.listOperations('alice'))[0].uid, 'alice');
  assert.equal((await secondTab.listOperations('bob'))[0].uid, 'bob');
});

test('upgrades an existing IndexedDB draft schema without losing records', async () => {
  const databaseName = `workouts-v1-${randomUUID()}`;
  const request = indexedDB.open(databaseName, 1);
  request.onupgradeneeded = () => {
    const database = request.result;
    database.createObjectStore('drafts', { keyPath: 'key' });
    const operations = database.createObjectStore('operations', { keyPath: 'id' });
    operations.createIndex('uid', 'uid', { unique: false });
  };
  const oldDatabase = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const transaction = oldDatabase.transaction('drafts', 'readwrite');
  transaction.objectStore('drafts').put({ key: 'alice:training', uid: 'alice', kind: 'training', value: { exercise: 'squat', sets: [] } });
  await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error); });
  oldDatabase.close();

  const storage = createWorkoutStorage({ indexedDB, localStorage: new MemoryStorage(), databaseName });
  assert.deepEqual(await storage.getDraft('alice', 'training'), { exercise: 'squat', sets: [] });
  await storage.putDraft('alice', 'training', { exercise: 'squat', sets: [{ id: 'local-row', firestoreId: 'set-id' }] });
  assert.equal((await storage.listOperations('alice'))[0].firestoreId, 'set-id');
});

test('uses an explicitly weaker localStorage fallback when IndexedDB is unavailable', async () => {
  const localStorage = new MemoryStorage();
  localStorage.setItem(legacyTrainingKey('alice'), JSON.stringify({ exercise: 'squat', sets: [] }));
  const storage = createWorkoutStorage({ indexedDB: null, localStorage, databaseName: `fallback-${randomUUID()}` });

  assert.equal(storage.indexedDbAvailable, false);
  assert.deepEqual(await storage.migrateLegacyUser('alice'), { migrated: [], conflicts: [], fallback: true });
  assert.deepEqual(await storage.getDraft('alice', 'training'), { exercise: 'squat', sets: [] });
  await storage.putDraft('bob', 'manual', { phase: 'saving', entries: [{ id: 'bob-row', firestoreId: 'bob-set' }] });
  await storage.putOperation({ uid: 'bob', firestoreId: 'bob-history', source: 'history', operationKind: 'delete', status: 'pending', intent: { expected: { weight: 10 } } });
  assert.equal((await storage.listOperations('bob')).length, 2);
  assert.equal(await storage.getDraft('alice', 'manual'), null);
  await storage.clearUserData('bob');
  assert.equal(await storage.getDraft('bob', 'manual'), null);
  assert.equal((await storage.listOperations('bob')).length, 0);
});

test('reports quota failures without claiming a local save', async () => {
  const localStorage = new MemoryStorage();
  localStorage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  const storage = createWorkoutStorage({ indexedDB: null, localStorage });

  await assert.rejects(storage.putDraft('alice', 'training', { sets: [] }), /out of storage.*not sent/i);
});

test('clears only the selected account recovery data', async () => {
  const localStorage = new MemoryStorage();
  localStorage.setItem('gymJournal:restDuration', '180');
  const storage = createStorage({ localStorage });
  await storage.putDraft('alice', 'training', { sets: [{ id: 'a', firestoreId: 'a-id', phase: 'error' }] });
  await storage.putDraft('bob', 'manual', { phase: 'saving', entries: [{ id: 'b', firestoreId: 'b-id' }] });

  await storage.clearUserData('alice');

  assert.equal(await storage.getDraft('alice', 'training'), null);
  assert.equal((await storage.listOperations('alice')).length, 0);
  assert.ok(await storage.getDraft('bob', 'manual'));
  assert.equal(localStorage.getItem('gymJournal:restDuration'), '180');
});
