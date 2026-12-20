const DATABASE_NAME = 'mygymjournal-workouts';
const DATABASE_VERSION = 2;
const DRAFTS = 'drafts';
const OPERATIONS = 'operations';

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
  });
}

function storageError(error) {
  if (error?.name === 'QuotaExceededError') return new Error('This device is out of storage. Your workout was not sent; free device storage and try again.');
  if (error?.name === 'SecurityError' || error?.name === 'InvalidStateError') return new Error('Secure device storage is unavailable. Your workout was not sent.');
  return new Error('Could not save your workout on this device. Your workout was not sent.');
}

function stableJson(value) {
  return JSON.stringify(value);
}

export function createWorkoutStorage({ indexedDB = globalThis.indexedDB, localStorage = globalThis.localStorage, databaseName = DATABASE_NAME } = {}) {
  let databasePromise;

  function openDatabase() {
    if (!indexedDB?.open) return Promise.reject(new Error('IndexedDB is unavailable in this browser. Local workout recovery cannot be guaranteed.'));
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        let request;
        try { request = indexedDB.open(databaseName, DATABASE_VERSION); }
        catch (error) { reject(storageError(error)); return; }
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(DRAFTS)) database.createObjectStore(DRAFTS, { keyPath: 'key' });
          const operations = database.objectStoreNames.contains(OPERATIONS)
            ? request.transaction.objectStore(OPERATIONS)
            : database.createObjectStore(OPERATIONS, { keyPath: 'id' });
          if (!operations.indexNames.contains('uid')) operations.createIndex('uid', 'uid', { unique: false });
          if (!operations.indexNames.contains('ownerKind')) operations.createIndex('ownerKind', ['uid', 'draftKind'], { unique: false });
        };
        request.onsuccess = () => {
          const database = request.result;
          database.onversionchange = () => { database.close(); databasePromise = null; };
          resolve(database);
        };
        request.onerror = () => reject(storageError(request.error));
        request.onblocked = () => reject(new Error('Close other MyGymJournal tabs to finish opening local workout storage.'));
      }).catch((error) => {
        databasePromise = null;
        throw error;
      });
    }
    return databasePromise;
  }

  const legacyDraftKey = (uid, kind) => `gymJournal:${kind === 'training' ? 'trainingDraft' : 'workoutIntent'}:${uid}`;
  const indexedDbAvailable = Boolean(indexedDB?.open);

  async function getDraft(uid, kind) {
    if (!indexedDbAvailable) {
      try { return JSON.parse(localStorage?.getItem(legacyDraftKey(uid, kind)) || 'null'); }
      catch { throw new Error('The local workout draft could not be read. It has been left unchanged.'); }
    }
    const database = await openDatabase();
    const transaction = database.transaction(DRAFTS, 'readonly');
    const record = await requestResult(transaction.objectStore(DRAFTS).get(`${uid}:${kind}`));
    await transactionDone(transaction);
    return record?.value ?? null;
  }

  async function putDraft(uid, kind, value) {
    if (!uid || !['training', 'manual'].includes(kind)) throw new Error('Invalid workout storage owner or draft type.');
    if (!indexedDbAvailable) {
      try { localStorage?.setItem(legacyDraftKey(uid, kind), JSON.stringify(value)); return; }
      catch (error) { throw storageError(error); }
    }
    try {
      const database = await openDatabase();
      const transaction = database.transaction([DRAFTS, OPERATIONS], 'readwrite');
      transaction.objectStore(DRAFTS).put({ key: `${uid}:${kind}`, uid, kind, value, updatedAt: Date.now() });
      const operations = transaction.objectStore(OPERATIONS);
      const rows = kind === 'training' ? (Array.isArray(value?.sets) ? value.sets : []) : (Array.isArray(value?.entries) ? value.entries : []);
      const existingRequest = operations.index('ownerKind').getAll([uid, kind]);
      existingRequest.onsuccess = () => {
        existingRequest.result.filter((record) => record.source !== 'history').forEach((record) => operations.delete(record.id));
        rows.forEach((row) => {
          const firestoreId = row.firestoreId || row.id;
          if (!firestoreId) return;
          operations.put({
            id: `${uid}:${kind}:${firestoreId}`,
            uid,
            draftKind: kind,
            firestoreId,
            operationKind: row.pending?.kind || (kind === 'manual' ? value.phase : row.phase || 'local'),
            status: kind === 'manual'
              ? value.phase || 'local'
              : row.phase === 'error'
                ? 'error'
                : row.pending
                  ? 'pending'
                : row.confirmed && row.confirmed.exercise === (row.boundExercise || value.exercise) && row.confirmed.date === (row.boundDate || value.date) && row.confirmed.weight === Number(row.weight) && row.confirmed.repetitions === Number(row.repetitions) && row.confirmed.rpe === (row.rpe === '' || row.rpe == null ? null : Number(row.rpe))
                  ? 'confirmed'
                  : row.phase || 'local',
            intent: row.pending?.snapshot || row,
            updatedAt: Date.now(),
          });
        });
      };
      await transactionDone(transaction);
    } catch (error) {
      throw storageError(error);
    }
  }

  async function deleteDraft(uid, kind) {
    if (!indexedDbAvailable) { localStorage?.removeItem(legacyDraftKey(uid, kind)); return; }
    const database = await openDatabase();
    const transaction = database.transaction([DRAFTS, OPERATIONS], 'readwrite');
    transaction.objectStore(DRAFTS).delete(`${uid}:${kind}`);
    const operations = transaction.objectStore(OPERATIONS);
    const existingRequest = operations.index('ownerKind').getAll([uid, kind]);
    existingRequest.onsuccess = () => existingRequest.result.forEach((record) => operations.delete(record.id));
    await transactionDone(transaction);
  }

  const fallbackOperationsKey = (uid) => `gymJournal:workoutOperations:${uid}`;

  async function putOperation(operation) {
    if (!operation?.uid || !operation.firestoreId || operation.source !== 'history' || !['update', 'delete'].includes(operation.operationKind)) throw new Error('Invalid workout recovery operation.');
    const record = { ...operation, id: `${operation.uid}:history:${operation.firestoreId}`, draftKind: 'history', updatedAt: Date.now() };
    if (!indexedDbAvailable) {
      try {
        const current = JSON.parse(localStorage?.getItem(fallbackOperationsKey(record.uid)) || '{}');
        current[record.id] = record;
        localStorage?.setItem(fallbackOperationsKey(record.uid), JSON.stringify(current));
        return;
      } catch (error) { throw storageError(error); }
    }
    try {
      const database = await openDatabase();
      const transaction = database.transaction(OPERATIONS, 'readwrite');
      transaction.objectStore(OPERATIONS).put(record);
      await transactionDone(transaction);
    } catch (error) { throw storageError(error); }
  }

  async function deleteOperation(uid, firestoreId) {
    const id = `${uid}:history:${firestoreId}`;
    if (!indexedDbAvailable) {
      try {
        const current = JSON.parse(localStorage?.getItem(fallbackOperationsKey(uid)) || '{}');
        delete current[id];
        localStorage?.setItem(fallbackOperationsKey(uid), JSON.stringify(current));
      } catch (error) { throw storageError(error); }
      return;
    }
    const database = await openDatabase();
    const transaction = database.transaction(OPERATIONS, 'readwrite');
    transaction.objectStore(OPERATIONS).delete(id);
    await transactionDone(transaction);
  }

  async function listOperations(uid) {
    if (!indexedDbAvailable) {
      const records = [];
      for (const kind of ['training', 'manual']) {
        const value = await getDraft(uid, kind);
        const rows = kind === 'training' ? (value?.sets || []) : (value?.entries || []);
        rows.forEach((row) => { const firestoreId = row.firestoreId || row.id; if (firestoreId) records.push({ uid, firestoreId, draftKind: kind, status: row.pending ? 'pending' : row.confirmed ? 'confirmed' : row.phase || value.phase || 'local' }); });
      }
      try { records.push(...Object.values(JSON.parse(localStorage?.getItem(fallbackOperationsKey(uid)) || '{}'))); } catch { throw new Error('The local workout recovery records could not be read.'); }
      return records;
    }
    const database = await openDatabase();
    const transaction = database.transaction(OPERATIONS, 'readonly');
    const records = await requestResult(transaction.objectStore(OPERATIONS).index('uid').getAll(uid));
    await transactionDone(transaction);
    return records;
  }

  async function clearUserData(uid) {
    if (!indexedDbAvailable) {
      for (const kind of ['training', 'manual']) localStorage?.removeItem(legacyDraftKey(uid, kind));
      localStorage?.removeItem(fallbackOperationsKey(uid));
      return;
    }
    const database = await openDatabase();
    const transaction = database.transaction([DRAFTS, OPERATIONS], 'readwrite');
    const drafts = transaction.objectStore(DRAFTS);
    drafts.delete(`${uid}:training`);
    drafts.delete(`${uid}:manual`);
    const cursorRequest = transaction.objectStore(OPERATIONS).index('uid').openCursor(IDBKeyRange.only(uid));
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (cursor) { cursor.delete(); cursor.continue(); }
    };
    await transactionDone(transaction);
    for (const key of [`gymJournal:trainingDraft:${uid}`, `gymJournal:workoutIntent:${uid}`]) {
      try { localStorage?.removeItem(key); } catch { throw new Error('Local records remain on this device.'); }
    }
  }

  async function migrateLegacyUser(uid) {
    if (!indexedDbAvailable) return { migrated: [], conflicts: [], fallback: true };
    const migrated = [];
    const conflicts = [];
    for (const [kind, legacyKey] of [
      ['training', `gymJournal:trainingDraft:${uid}`],
      ['manual', `gymJournal:workoutIntent:${uid}`],
    ]) {
      let raw;
      try { raw = localStorage?.getItem(legacyKey); }
      catch { throw new Error('Could not read an existing workout draft. It has been left untouched.'); }
      if (!raw) continue;
      let value;
      try { value = JSON.parse(raw); }
      catch { conflicts.push(legacyKey); continue; }
      if (value?.uid && value.uid !== uid || value?.owner && value.owner !== uid) {
        conflicts.push(legacyKey);
        continue;
      }
      const existing = await getDraft(uid, kind);
      if (existing !== null && stableJson(existing) !== stableJson(value)) {
        conflicts.push(legacyKey);
        continue;
      }
      if (existing === null) await putDraft(uid, kind, value);
      const verified = await getDraft(uid, kind);
      if (stableJson(verified) !== stableJson(value)) {
        conflicts.push(legacyKey);
        continue;
      }
      try { localStorage.removeItem(legacyKey); }
      catch { conflicts.push(legacyKey); continue; }
      migrated.push(kind);
    }
    return { migrated, conflicts };
  }

  return Object.freeze({ indexedDbAvailable, getDraft, putDraft, deleteDraft, putOperation, deleteOperation, listOperations, clearUserData, migrateLegacyUser });
}
