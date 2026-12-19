export function getDefaultRestDuration() {
  const duration = Number(localStorage.getItem('gymJournal:restDuration'));
  return [60, 90, 120, 180].includes(duration) ? duration : 90;
}

export function createTrainingMode({ db, auth, getExercises, getPreviousSession, calculateMetrics, prepareSet = async () => undefined, saveSet, reconcileSet, onChange, onError }) {
  const emptyState = () => ({ active: false, exercise: '', exercises: [], date: '', sets: [], timer: { startedAt: 0, duration: 90, paused: false, pausedAt: 0, elapsedBeforePause: 0 } });
  const state = emptyState();
  let owner = null;
  let generation = 0;
  let autosaveTimer = null;
  let timerId = null;
  let saving = null;
  const key = (uid) => `gymJournal:trainingDraft:${uid}`;
  const current = (uid, token) => owner === uid && generation === token && auth.currentUser?.uid === uid;
  const notify = () => onChange?.(state);
  const persist = () => {
    if (!owner || auth.currentUser?.uid !== owner) throw new Error('The signed-in account changed. Your draft was not saved.');
    try { localStorage.setItem(key(owner), JSON.stringify({ ...state, owner })); }
    catch (_) { throw new Error('Could not save the draft on this device. Check browser storage before saving.'); }
  };
  const report = (error) => { onError?.(error); notify(); };
  const persistSafely = () => { try { persist(); return true; } catch (error) { report(error); return false; } };
  const snapshot = (set) => ({ exercise: set.boundExercise || state.exercise, date: set.boundDate || state.date, weight: Number(set.weight), repetitions: Number(set.repetitions), rpe: set.rpe === '' || set.rpe == null ? null : Number(set.rpe) });
  const valid = (set) => {
    const value = snapshot(set);
    return set.weight !== '' && set.repetitions !== '' && value.exercise && Number.isFinite(value.weight) && value.weight >= 0 && value.weight <= 10000 && Number.isInteger(value.repetitions) && value.repetitions > 0 && value.repetitions <= 1000 && (value.rpe === null || (Number.isFinite(value.rpe) && value.rpe >= 0 && value.rpe <= 10));
  };
  const same = (a, b) => !!a && !!b && ['exercise', 'date', 'weight', 'repetitions', 'rpe'].every((field) => a[field] === b[field]);
  const status = (set) => {
    if (set.phase === 'saving') return 'Saving';
    if (set.phase === 'deleting') return 'Deleting';
    if (['error', 'uncertain', 'legacy', 'conflict'].includes(set.phase)) return 'Error';
    if (valid(set) && set.confirmed && same(set.confirmed, snapshot(set))) return 'Saved';
    return 'Unsaved';
  };
  const scheduleSave = () => {
    clearTimeout(autosaveTimer);
    if (!persistSafely()) return;
    notify();
    const uid = owner, token = generation;
    autosaveTimer = setTimeout(() => { flush().catch((error) => { if (current(uid, token)) report(error); }); }, 650);
  };
  const reset = () => {
    clearTimeout(autosaveTimer); clearInterval(timerId);
    generation += 1; owner = null; saving = null;
    Object.assign(state, emptyState()); notify();
  };
  const load = (uid) => {
    let value;
    try { value = JSON.parse(localStorage.getItem(key(uid)) || 'null'); }
    catch (_) { throw new Error('The training draft could not be read from this device.'); }
    if (!value) return;
    if (value.owner && value.owner !== uid) throw new Error('The training draft belongs to a different account.');
    Object.assign(state, emptyState(), value, { timer: { ...emptyState().timer, ...value.timer } });
    state.exercises = Array.isArray(value.exercises) ? [...new Set(value.exercises.filter(Boolean))] : [];
    state.sets = Array.isArray(value.sets) ? value.sets.map((set) => {
      const restored = { ...set, phase: set.phase === 'saving' ? 'uncertain' : (set.phase || (set.firestoreId ? 'uncertain' : 'legacy')) };
      if (!restored.firestoreId) restored.phase = 'legacy';
      if (restored.firestoreId && !set.phase && !set.pending) {
        const legacySnapshot = snapshot(restored);
        if (legacySnapshot.rpe === null) legacySnapshot.rpe = 0;
        restored.pending = { kind: 'create', snapshot: legacySnapshot };
      }
      restored.boundExercise ||= restored.confirmed?.exercise || restored.pending?.snapshot?.exercise || value.exercise || '';
      restored.boundDate ||= restored.confirmed?.date || restored.pending?.snapshot?.date || value.date || '';
      if (restored.boundExercise && !state.exercises.includes(restored.boundExercise)) state.exercises.push(restored.boundExercise);
      if ((restored.rpe === '' || restored.rpe == null) && (restored.confirmed?.rpe === 0 || restored.pending?.snapshot?.rpe === 0)) restored.rpe = '0';
      return restored;
    }) : [];
  };
  const refreshTimer = () => {
    const { startedAt, duration, paused, elapsedBeforePause } = state.timer;
    const elapsed = paused ? elapsedBeforePause : Math.floor((Date.now() - startedAt) / 1000);
    const remaining = startedAt ? Math.max(0, duration - elapsed) : 0;
    document.dispatchEvent(new CustomEvent('gymjournal:timer', { detail: { remaining, paused, started: Boolean(startedAt) } }));
  };
  const startTimer = () => {
    clearInterval(timerId);
    refreshTimer();
    timerId = setInterval(refreshTimer, 500);
  };
  const start = (exercise = '') => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Please log in first.');
    if (owner !== uid) {
      reset(); owner = uid;
      try { load(uid); } catch (error) { reset(); throw error; }
    }
    if (!state.date) state.timer.duration = getDefaultRestDuration();
    const today = new Date();
    const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    state.active = true; state.exercise ||= exercise; state.date ||= localDate;
    if (state.exercise && !state.exercises.includes(state.exercise)) state.exercises.push(state.exercise);
    persist(); startTimer(); notify();
    document.dispatchEvent(new CustomEvent('gymjournal:training-start', { detail: { ...state } }));
  };
  const addSet = (values = {}) => {
    const set = { id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`, firestoreId: db.collection('workouts').doc().id, boundExercise: state.exercise || '', boundDate: state.date || '', weight: values.weight ?? '', repetitions: values.repetitions ?? '', rpe: Object.hasOwn(values, 'rpe') ? (values.rpe == null ? '' : values.rpe) : '8', suggestion: values.suggestion || null, setPosition: values.setPosition || null, startedAt: 0, phase: 'unsaved' };
    state.sets.push(set); scheduleSave(); return set;
  };
  const setExercise = (exercise) => {
    state.exercise = exercise;
    if (exercise && !state.exercises.includes(exercise)) state.exercises.push(exercise);
    state.sets.forEach((set) => { if (exercise && !set.boundExercise) { set.boundExercise = exercise; set.boundDate ||= state.date; } });
    scheduleSave();
  };
  const updateSet = (id, patch) => {
    const set = state.sets.find ( (item) => item.id === id); if (!set) return;
    Object.assign(set, patch);
    if (state.exercise && (set.weight !== '' || set.repetitions !== '')) { set.boundExercise ||= state.exercise; set.boundDate ||= state.date; }
    if (!set.startedAt && Object.values(patch).some((value) => value !== '')) { set.startedAt = Date.now(); state.timer.startedAt = set.startedAt; state.timer.duration = getDefaultRestDuration(); state.timer.paused = false; state.timer.elapsedBeforePause = 0; refreshTimer(); }
    if (set.phase === 'error' && !set.pending) set.phase = 'unsaved';
    scheduleSave();
  };
  const discardSet = (id) => {
    const set = state.sets.find((item) => item.id === id);
    if (!set || set.phase === 'saving') throw new Error('Wait for the current save before discarding this row.');
    state.sets = state.sets.filter((item) => item.id !== id); persist(); notify();
  };
  const removeSet = async (id, deleteSavedSet) => {
    const uid = owner, token = generation;
    const set = state.sets.find((item) => item.id === id);
    if (!set) return;
    if (set.phase === 'saving') throw new Error('This set is still saving. Wait for confirmation before deleting it.');
    if (set.phase === 'legacy') throw new Error('This recovery row has no stable document ID. Keep it until you verify it in workout history.');
    if (set.phase === 'uncertain') {
      if (!set.pending) throw new Error('This uncertain row has no recovery snapshot. Keep it and verify workout history before removing it.');
      const reconciled = await reconcileSet({ uid, set, snapshot: set.pending.snapshot });
      if (!current(uid, token)) throw new Error('The signed-in account changed.');
      if (!reconciled) throw new Error('This save is still unconfirmed. Keep the recovery row and check workout history before retrying.');
      set.confirmed = set.pending.snapshot; set.pending = null; set.phase = 'unsaved';
    }
    const mustDeleteRemote = Boolean(set.confirmed) || set.phase === 'deleting';
    if (mustDeleteRemote) {
      if (!set.confirmed || typeof deleteSavedSet !== 'function') throw new Error('This saved set cannot be safely deleted right now.');
      const expected = set.confirmed;
      set.pending = { kind: 'delete', snapshot: expected };
      set.phase = 'deleting';
      if (!persistSafely()) throw new Error('Could not save the deletion recovery state. The set was not deleted.');
      set.deleteRunning = true;
      notify();
      try { await deleteSavedSet({ uid, set, snapshot: expected }); }
      catch (error) { set.deleteRunning = false; if (current(uid, token)) { set.phase = 'deleting'; persistSafely(); notify(); } throw error; }
      if (!current(uid, token)) throw new Error('The signed-in account changed.');
    } else if (set.pending) {
      throw new Error('This set has a pending save. Reconcile it before deleting the recovery row.');
    }
    state.sets = state.sets.filter((item) => item.id !== id);
    persistSafely(); notify();
  };
  const flush = () => {
    if (saving) return saving;
    const uid = owner, token = generation;
    const run = async () => {
      if (!current(uid, token)) throw new Error('The signed-in account changed.');
      for (const set of state.sets) {
        if (!current(uid, token)) throw new Error('The signed-in account changed.');
        if (set.phase === 'legacy') throw new Error('A legacy row has no stable ID and cannot be retried safely. Check history before discarding it.');
        if (set.phase === 'conflict') throw new Error('This set changed in the workout editor. Check history before discarding this draft row.');
        if (set.phase === 'uncertain') {
          if (!set.pending) throw new Error('A previous save cannot be verified automatically. Your draft has been kept.');
          const result = await reconcileSet({ uid, set, snapshot: set.pending.snapshot });
          if (!current(uid, token)) throw new Error('The signed-in account changed.');
          if (!result) throw new Error('A previous save is unconfirmed. Your draft is retained; check your connection and workout history.');
          set.confirmed = set.pending.snapshot; set.pending = null; set.phase = 'unsaved'; persistSafely(); notify();
        }
        if (!valid(set) || same(set.confirmed, snapshot(set))) continue;
        const value = snapshot(set);
        const kind = set.confirmed ? 'update' : 'create';
        let prepared;
        try { prepared = await prepareSet({ uid, set, snapshot: value, kind }); }
        catch (error) { if (current(uid, token)) { set.phase = 'error'; persistSafely(); } throw error; }
        if (!current(uid, token)) throw new Error('The signed-in account changed.');
        if (!state.sets.includes(set)) continue;
        set.boundExercise ||= value.exercise; set.boundDate ||= value.date;
        set.pending = { kind, snapshot: value }; set.phase = 'saving';
        try { persist(); } catch (error) { set.pending = null; set.phase = 'error'; notify(); throw error; }
        notify();
        try { await saveSet({ uid, set, snapshot: value, kind, prepared }); }
        catch (error) {
          if (!current(uid, token)) throw new Error('The signed-in account changed.');
          if (error?.code === 'conflict') { set.phase = 'conflict'; set.pending = null; }
          else if (error?.beforeWrite || error?.code === 'permission-denied' || error?.code === 'invalid-argument') { set.phase = 'error'; set.pending = null; }
          else set.phase = 'uncertain';
          persistSafely(); notify(); throw error;
        }
        if (!current(uid, token)) throw new Error('The signed-in account changed.');
        set.confirmed = value; set.pending = null; set.phase = 'unsaved'; persistSafely(); notify();
      }
    };
    const promise = run();
    const wrapped = promise.finally(() => {
      if (saving === wrapped) {
        saving = null;
        if (current(uid, token) && state.active && state.sets.some((set) => !['error', 'uncertain', 'legacy', 'conflict'].includes(set.phase) && valid(set) && !same(set.confirmed, snapshot(set)))) scheduleSave();
      }
    });
    saving = wrapped;
    return wrapped;
  };
  const finish = async () => {
    const uid = owner, token = generation;
    clearTimeout(autosaveTimer);
    if (!state.sets.length) throw new Error('No sets have been created yet. Add a set before finishing your workout.');
    if (state.sets.some((set) => !valid(set))) throw new Error('Some sets are incomplete. Complete or remove those rows before finishing.');
    await flush();
    if (!current(uid, token)) throw new Error('The signed-in account changed.');
    if (state.sets.some((set) => valid(set) && status(set) === 'Unsaved')) await flush();
    if (!current(uid, token)) throw new Error('The signed-in account changed.');
    clearTimeout(autosaveTimer);
    if (state.sets.some((set) => status(set) !== 'Saved')) throw new Error('Some sets are pending, unconfirmed, or unsaved. Your draft has been kept.');
    state.active = false; persist(); clearInterval(timerId);
    try { localStorage.removeItem(key(owner)); } catch (_) { throw new Error('The saved draft could not be cleared on this device.'); }
    Object.assign(state, emptyState()); notify(); document.dispatchEvent(new CustomEvent('gymjournal:training-finish'));
  };
  const leave = async () => {
    clearTimeout(autosaveTimer);
    persist();
    const uid = owner, token = generation;
    state.active = false; persist(); clearInterval(timerId); notify();
    const pending = flush();
    pending.catch((error) => { if (current(uid, token)) report(error); });
    document.dispatchEvent(new CustomEvent('gymjournal:training-leave'));
  };
  const pause = () => { if (!state.timer.startedAt) return; state.timer.paused = !state.timer.paused; if (state.timer.paused) state.timer.elapsedBeforePause = Math.min(state.timer.duration, Math.floor((Date.now() - state.timer.startedAt) / 1000)); else state.timer.startedAt = Date.now() - state.timer.elapsedBeforePause * 1000; persistSafely(); refreshTimer(); };
  const addRest = (seconds) => { if (!state.timer.startedAt) return; state.timer.duration += seconds; persistSafely(); refreshTimer(); };
  return { state, start, addSet, updateSet, setExercise, discardSet, removeSet, finish, leave, pause, addRest, refreshTimer, flush, reset, status, getPreviousSession, getExercises, calculateMetrics };
}
