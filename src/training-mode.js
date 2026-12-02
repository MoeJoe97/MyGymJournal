export function createTrainingMode({ db, auth, getExercises, getPreviousSession, calculateMetrics, saveSet, reconcileSet, onChange, onError }) {
  const emptyState = () => ({ active: false, exercise: '', date: '', sets: [], timer: { startedAt: 0, duration: 90, paused: false, pausedAt: 0, elapsedBeforePause: 0 } });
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
  const snapshot = (set) => ({ exercise: set.boundExercise || state.exercise, date: set.boundDate || state.date, weight: Number(set.weight), repetitions: Number(set.repetitions), rpe: set.rpe === '' || set.rpe == null ? 0 : Number(set.rpe) });
  const valid = (set) => {
    const value = snapshot(set);
    return set.weight !== '' && set.repetitions !== '' && value.exercise && Number.isFinite(value.weight) && value.weight >= 0 && value.weight <= 10000 && Number.isInteger(value.repetitions) && value.repetitions > 0 && value.repetitions <= 1000 && Number.isFinite(value.rpe) && value.rpe >= 0 && value.rpe <= 10;
  };
  const same = (a, b) => !!a && !!b && ['exercise', 'date', 'weight', 'repetitions', 'rpe'].every((field) => a[field] === b[field]);
  const status = (set) => {
    if (set.phase === 'saving') return 'Saving';
    if (set.phase === 'error' || set.phase === 'uncertain') return 'Error';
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
    state.sets = Array.isArray(value.sets) ? value.sets.map((set) => {
      const restored = { ...set, phase: set.phase === 'saving' ? 'uncertain' : (set.phase || (set.firestoreId ? 'uncertain' : 'unsaved')) };
      if (restored.firestoreId && !set.phase && !set.pending) restored.pending = { kind: 'create', snapshot: snapshot(restored) };
      return restored;
    }) : [];
  };
  const startTimer = () => {
    clearInterval(timerId);
    timerId = setInterval(() => {
      const remaining = Math.max(0, state.timer.duration - Math.floor((Date.now() - state.timer.startedAt) / 1000));
      document.dispatchEvent(new CustomEvent('gymjournal:timer', { detail: { remaining: state.timer.paused ? state.timer.duration - state.timer.elapsedBeforePause : remaining, paused: state.timer.paused } }));
    }, 500);
  };
  const start = (exercise = '') => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Please log in first.');
    if (owner !== uid) {
      reset(); owner = uid;
      try { load(uid); } catch (error) { reset(); throw error; }
    }
    state.active = true; state.exercise ||= exercise; state.date ||= new Date().toISOString().slice(0, 10);
    state.timer.duration = Number(localStorage.getItem('gymJournal:restDuration') || 90);
    persist(); startTimer(); notify();
    document.dispatchEvent(new CustomEvent('gymjournal:training-start', { detail: { ...state } }));
  };
  const addSet = (values = {}) => {
    const set = { id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`, firestoreId: db.collection('workouts').doc().id, weight: values.weight ?? '', repetitions: values.repetitions ?? '', rpe: values.rpe ?? '', startedAt: 0, phase: 'unsaved' };
    state.sets.push(set); scheduleSave(); return set;
  };
  const setExercise = (exercise) => { state.exercise = exercise; scheduleSave(); };
  const updateSet = (id, patch) => {
    const set = state.sets.find((item) => item.id === id); if (!set) return;
    Object.assign(set, patch);
    if (!set.startedAt && Object.values(patch).some((value) => value !== '')) { set.startedAt = Date.now(); state.timer.startedAt = set.startedAt; state.timer.paused = false; }
    if (set.phase === 'error' && !set.pending) set.phase = 'unsaved';
    scheduleSave();
  };
  const flush = () => {
    if (saving) return saving;
    const uid = owner, token = generation;
    const run = async () => {
      if (!current(uid, token)) throw new Error('The signed-in account changed.');
      for (const set of state.sets) {
        if (!current(uid, token)) throw new Error('The signed-in account changed.');
        if (set.phase === 'uncertain') {
          if (!set.pending) throw new Error('A previous save cannot be verified automatically. Your draft has been kept.');
          const result = await reconcileSet({ uid, set, snapshot: set.pending.snapshot });
          if (!current(uid, token)) throw new Error('The signed-in account changed.');
          if (!result) throw new Error('A previous save is unconfirmed. Your draft is retained; check your connection and workout history.');
          set.confirmed = set.pending.snapshot; set.pending = null; set.phase = 'unsaved'; persist(); notify();
        }
        if (!valid(set) || same(set.confirmed, snapshot(set))) continue;
        const value = snapshot(set);
        if (!set.firestoreId) set.firestoreId = db.collection('workouts').doc().id;
        set.boundExercise ||= value.exercise; set.boundDate ||= value.date;
        const kind = set.confirmed ? 'update' : 'create';
        set.pending = { kind, snapshot: value }; set.phase = 'saving'; persist(); notify();
        try {
          await saveSet({ uid, set, snapshot: value, kind });
          if (!current(uid, token)) throw new Error('The signed-in account changed.');
          set.confirmed = value; set.pending = null; set.phase = 'unsaved'; persist(); notify();
        } catch (error) {
          if (!current(uid, token)) throw new Error('The signed-in account changed.');
          if (error?.code === 'permission-denied' || error?.code === 'invalid-argument') { set.phase = 'error'; set.pending = null; }
          else set.phase = 'uncertain';
          persistSafely(); notify(); throw error;
        }
      }
    };
    const promise = run();
    saving = promise.finally(() => {
      if (saving === wrapped) {
        saving = null;
        if (current(uid, token) && state.active && state.sets.some((set) => set.phase !== 'error' && set.phase !== 'uncertain' && valid(set) && !same(set.confirmed, snapshot(set)))) scheduleSave();
      }
    });
    const wrapped = saving;
    return wrapped;
  };
  const finish = async () => {
    const uid = owner, token = generation;
    clearTimeout(autosaveTimer); await flush();
    if (!current(uid, token)) throw new Error('The signed-in account changed.');
    if (state.sets.some((set) => valid(set) && status(set) === 'Unsaved')) await flush();
    if (!current(uid, token)) throw new Error('The signed-in account changed.');
    clearTimeout(autosaveTimer);
    if (!state.sets.length || state.sets.some((set) => status(set) !== 'Saved')) throw new Error('Some sets are unsaved or incomplete. Your draft has been kept.');
    state.active = false; persist(); clearInterval(timerId);
    try { localStorage.removeItem(key(owner)); } catch (_) { throw new Error('The saved draft could not be cleared on this device.'); }
    Object.assign(state, emptyState()); notify(); document.dispatchEvent(new CustomEvent('gymjournal:training-finish'));
  };
  const leave = async () => { clearTimeout(autosaveTimer); state.active = false; persist(); clearInterval(timerId); notify(); document.dispatchEvent(new CustomEvent('gymjournal:training-leave')); };
  const pause = () => { if (!state.timer.startedAt) return; state.timer.paused = !state.timer.paused; if (state.timer.paused) state.timer.elapsedBeforePause = Math.min(state.timer.duration, Math.floor((Date.now() - state.timer.startedAt) / 1000)); else state.timer.startedAt = Date.now() - state.timer.elapsedBeforePause * 1000; persistSafely(); };
  const addRest = (seconds) => { state.timer.duration += seconds; persistSafely(); };
  return { state, start, addSet, updateSet, setExercise, finish, leave, pause, addRest, flush, reset, status, getPreviousSession, getExercises, calculateMetrics };
}
