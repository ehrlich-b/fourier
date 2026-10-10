export const RAMP_STEPS = Object.freeze([1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 100]);

export function resetPlayback(playback = 'fixed', N = 10, maxN = 200) {
  const steps = RAMP_STEPS.filter(n => n <= maxN);
  return { playback, N: playback === 'ramp' ? steps[0] : N, steps, index: 0, time: 0, laps: 0, completed: false, finished: false };
}

export function advancePlayback(state, seconds, speed) {
  if (!(seconds >= 0) || !(speed > 0) || !Number.isFinite(seconds * speed)) throw new Error('Invalid playback interval');
  if (state.finished) return state;
  let time = state.time + seconds * speed, laps = state.laps, index = state.index, N = state.N, completed = state.completed;
  if (state.playback === 'fixed') return { ...state, time: time % 1, laps: laps + Math.floor(time), completed: completed || time >= 1 };
  while (time >= 1) {
    time -= 1; laps++; completed = true;
    if (state.playback === 'ramp') {
      if (index + 1 === state.steps.length) return { ...state, index, N, time: 1, laps, completed: true, finished: true };
      index++; N = state.steps[index]; completed = false;
    }
  }
  return { ...state, time, laps, index, N, completed };
}
