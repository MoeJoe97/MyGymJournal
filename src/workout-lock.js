export async function acquireWorkoutLock(uid, locks = globalThis.navigator?.locks) {
  if (!locks?.request) throw new Error('This browser cannot safely coordinate workout drafts across tabs. Use a browser with Web Locks support.');
  let release;
  let ready;
  const acquired = new Promise((resolve, reject) => { ready = { resolve, reject }; });
  const held = new Promise((resolve) => { release = resolve; });
  locks.request(`gymJournal:workout:${uid}`, { ifAvailable: true }, async (lock) => {
    if (!lock) { ready.reject(new Error('Workout editing is open in another tab. Close it there and try again.')); return; }
    ready.resolve();
    await held;
  }).catch((error) => ready.reject(error));
  await acquired;
  return release;
}
