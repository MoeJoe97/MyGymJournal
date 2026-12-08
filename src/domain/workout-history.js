export function localDayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function workoutDayKey(item) {
  return typeof item.dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.dayKey) ? item.dayKey : localDayKey(item.timestamp);
}

export function newestWorkouts(items) {
  return [...items].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime() || String(b.id ?? '').localeCompare(String(a.id ?? '')));
}

export function previousSession(items, exercise, currentDay) {
  const older = items.filter((item) => item.exercise === exercise && workoutDayKey(item) < currentDay);
  const day = older.map(workoutDayKey).sort().at(-1);
  return day ? older.filter((item) => workoutDayKey(item) === day).sort((a, b) => Number(a.setNumber || 0) - Number(b.setNumber || 0) || a.timestamp - b.timestamp || String(a.id ?? '').localeCompare(String(b.id ?? ''))) : [];
}
