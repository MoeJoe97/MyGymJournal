export function createTabata({ now = () => Date.now(), onChange = () => {}, onPhase = () => {} } = {}) {
  let config = { work: 20, rest: 10, rounds: 8, sound: true };
  let state = 'ready', startAt = 0, elapsed = 0, previousPhase = '';
  const view = () => {
    const ms = state === 'running' ? elapsed + Math.max(0, now() - startAt) : elapsed;
    const cycle = (config.work + config.rest) * 1000;
    const total = (config.rounds * config.work + (config.rounds - 1) * config.rest) * 1000;
    if (ms >= total && state !== 'ready') { state = 'complete'; elapsed = total; return { state, phase: 'Complete', round: config.rounds, remaining: 0, ...config }; }
    const index = Math.min(config.rounds - 1, Math.floor(ms / cycle));
    const within = ms - index * cycle;
    const work = within < config.work * 1000;
    const remaining = Math.ceil(((work ? config.work * 1000 : cycle) - within) / 1000);
    return { state, phase: state === 'ready' ? 'Ready' : work ? 'Work' : 'Rest', round: index + 1, remaining, ...config };
  };
  const refresh = () => { const value = view(); const key = `${value.phase}:${value.round}`; if (state !== 'ready' && key !== previousPhase) { if (previousPhase) onPhase(value); previousPhase = key; } onChange(value); return value; };
  return {
    start(next) { if (state !== 'ready' && state !== 'complete') return; const work = Number(next.work), rest = Number(next.rest), rounds = Number(next.rounds); if (![work, rest, rounds].every(Number.isInteger) || work < 1 || rest < 1 || rounds < 1 || work > 3600 || rest > 3600 || rounds > 100) throw new Error('Enter whole seconds from 1 to 3600 and rounds from 1 to 100.'); config = { work, rest, rounds, sound: Boolean(next.sound) }; elapsed = 0; startAt = now(); previousPhase = ''; state = 'running'; return refresh(); },
    pause() { if (state !== 'running') return; elapsed += Math.max(0, now() - startAt); state = 'paused'; return refresh(); },
    resume() { if (state !== 'paused') return; startAt = now(); state = 'running'; return refresh(); },
    reset() { state = 'ready'; elapsed = 0; previousPhase = ''; return refresh(); },
    refresh,
  };
}

export function setupTabata({ open, close }) {
  const $ = (id) => document.getElementById(id);
  const sheet = $('tabataSheet'), work = $('tabataWork'), rest = $('tabataRest'), rounds = $('tabataRounds'), sound = $('tabataSound');
  let audio = null;
  const timer = createTabata({
    onChange(view) {
      $('tabataPhase').textContent = view.phase;
      $('tabataCountdown').textContent = `${Math.floor(view.remaining / 60)}:${String(view.remaining % 60).padStart(2, '0')}`;
      $('tabataRound').textContent = `Round ${view.round} of ${view.rounds}`;
      sheet.dataset.phase = view.phase.toLowerCase();
      $('tabataStart').hidden = view.state === 'running' || view.state === 'paused';
      $('tabataPause').hidden = view.state !== 'running' && view.state !== 'paused';
      $('tabataPause').textContent = view.state === 'paused' ? 'Resume' : 'Pause';
      [work, rest, rounds, sound].forEach((input) => { input.disabled = view.state === 'running' || view.state === 'paused'; });
    },
    onPhase(view) {
      if (!view.sound || !audio || audio.state !== 'running') return;
      try { const oscillator = audio.createOscillator(), gain = audio.createGain(); oscillator.frequency.value = view.phase === 'Rest' ? 440 : 660; gain.gain.setValueAtTime(0.08, audio.currentTime); gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.18); oscillator.connect(gain); gain.connect(audio.destination); oscillator.start(); oscillator.stop(audio.currentTime + 0.18); } catch (_) { /* Sound is optional when the browser blocks audio. */ }
    },
  });
  $('menuTabata').addEventListener('click', () => open(sheet));
  $('closeTabata').addEventListener('click', () => close(sheet));
  $('tabataStart').addEventListener('click', () => {
    if (sound.checked) { try { const Context = window.AudioContext || window.webkitAudioContext; if (Context) { audio ||= new Context(); audio.resume().catch(() => {}); } } catch (_) {} }
    try { timer.start({ work: work.value, rest: rest.value, rounds: rounds.value, sound: sound.checked }); $('tabataError').textContent = ''; } catch (error) { $('tabataError').textContent = error.message; }
  });
  $('tabataPause').addEventListener('click', () => { if ($('tabataPause').textContent === 'Pause') timer.pause(); else { audio?.resume().catch(() => {}); timer.resume(); } });
  $('tabataReset').addEventListener('click', () => timer.reset());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) timer.refresh(); });
  setInterval(() => timer.refresh(), 250);
  timer.refresh();
}
