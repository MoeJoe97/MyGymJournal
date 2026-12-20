import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWorkoutRecoveryOperation } from '../src/domain/workout-recovery.js';

function fixture({ document = { userId: 'alice', exercise: 'squat', dayKey: '2026-12-20', weight: 60, repetitions: 8, rpe: 8 }, transactionError = null } = {}) {
  let data = document && { ...document }, writes = [], removed = [], saved = [], logs = [];
  const operation = { uid: 'alice', firestoreId: 'stable-id', source: 'history', operationKind: 'update', status: 'pending', intent: { expected: { exercise: 'squat', date: '2026-12-20', weight: 60, repetitions: 8, rpe: 8 }, desired: { exercise: 'squat', date: '2026-12-20', weight: 62.5, repetitions: 8, rpe: 8 } } };
  const db = {
    collection: () => ({ doc: (id) => ({ id }) }),
    runTransaction: async (callback) => {
      if (transactionError) throw transactionError;
      return callback({
        get: async () => ({ exists: Boolean(data), data: () => ({ ...data }) }),
        update: (_ref, patch) => { writes.push(['update', patch]); data = { ...data, ...patch }; },
        delete: () => { writes.push(['delete']); data = null; },
      });
    },
  };
  const storage = {
    putOperation: async (value) => { saved.push(structuredClone(value)); },
    deleteOperation: async (uid, id) => { removed.push([uid, id]); },
  };
  const options = { db, auth: { currentUser: { uid: 'alice' } }, storage, uid: 'alice', operation, matchesSnapshot: (actual, expected) => actual.userId === 'alice' && actual.exercise === expected.exercise && actual.dayKey === expected.date && actual.weight === expected.weight && actual.repetitions === expected.repetitions && actual.rpe === expected.rpe, calculateMetrics: () => ({ e1RM: 80, intensityVolume: 500 }), serverTimestamp: () => 'server-time', onError: (error) => logs.push(error) };
  return { options, operation, get data() { return data; }, writes, removed, saved, logs };
}

test('history edit transaction updates only when the server still matches its base snapshot', async () => {
  const h = fixture();
  assert.equal(await applyWorkoutRecoveryOperation(h.options), 'confirmed');
  assert.equal(h.data.weight, 62.5);
  assert.deepEqual(h.writes[0], ['update', { weight: 62.5, repetitions: 8, rpe: 8, e1RM: 80, intensityVolume: 500, updatedAt: 'server-time' }]);
  assert.deepEqual(h.removed, [['alice', 'stable-id']]);
});

test('already-applied edit is reconciled without writing a duplicate mutation', async () => {
  const h = fixture({ document: { userId: 'alice', exercise: 'squat', dayKey: '2026-12-20', weight: 62.5, repetitions: 8, rpe: 8 } });
  assert.equal(await applyWorkoutRecoveryOperation(h.options), 'confirmed');
  assert.deepEqual(h.writes, []); assert.equal(h.removed.length, 1);
});

test('concurrent server changes become a retained conflict and are never overwritten', async () => {
  const h = fixture({ document: { userId: 'alice', exercise: 'squat', dayKey: '2026-12-20', weight: 70, repetitions: 8, rpe: 8 } });
  assert.equal(await applyWorkoutRecoveryOperation(h.options), 'conflict');
  assert.equal(h.data.weight, 70); assert.deepEqual(h.writes, []); assert.equal(h.saved[0].status, 'conflict'); assert.deepEqual(h.removed, []);
});

test('delete is idempotent for missing records and conditional for changed records', async () => {
  const missing = fixture({ document: null });
  missing.options.operation.operationKind = 'delete'; missing.options.operation.intent = { expected: { exercise: 'squat', date: '2026-12-20', weight: 60, repetitions: 8, rpe: 8 } };
  assert.equal(await applyWorkoutRecoveryOperation(missing.options), 'confirmed'); assert.deepEqual(missing.writes, []); assert.equal(missing.removed.length, 1);

  const changed = fixture({ document: { userId: 'alice', exercise: 'squat', dayKey: '2026-12-20', weight: 65, repetitions: 8, rpe: 8 } });
  changed.options.operation.operationKind = 'delete'; changed.options.operation.intent = { expected: { exercise: 'squat', date: '2026-12-20', weight: 60, repetitions: 8, rpe: 8 } };
  assert.equal(await applyWorkoutRecoveryOperation(changed.options), 'conflict'); assert.equal(changed.data.weight, 65); assert.deepEqual(changed.writes, []); assert.equal(changed.saved[0].status, 'conflict');
});

test('account changes during the transaction stop before any write or record removal', async () => {
  const h = fixture();
  const auth = { currentUser: { uid: 'alice' } };
  h.options.auth = auth;
  h.options.db.runTransaction = async (callback) => callback({
    get: async () => { auth.currentUser = { uid: 'bob' }; return { exists: true, data: () => ({ ...h.data }) }; },
    update: () => h.writes.push(['update']),
    delete: () => h.writes.push(['delete']),
  });
  assert.equal(await applyWorkoutRecoveryOperation(h.options), 'account-changed');
  assert.deepEqual(h.writes, []); assert.deepEqual(h.removed, []); assert.deepEqual(h.saved, []);
});

test('permission rejection retains an actionable recovery record without claiming success', async () => {
  const failure = Object.assign(new Error('permission denied'), { code: 'permission-denied' });
  const h = fixture({ transactionError: failure });
  await assert.rejects(applyWorkoutRecoveryOperation(h.options), /permission denied/);
  assert.equal(h.operation.status, 'error'); assert.equal(h.saved[0].status, 'error'); assert.deepEqual(h.removed, []); assert.deepEqual(h.logs, [failure]);
});
