// Human-friendly French durations: "3 j 4 h", "2 h 15 min", "45 min".

export function formatDuration(ms) {
  const totalMin = Math.floor(Math.max(0, ms) / 60_000);
  if (totalMin < 1) return "moins d'une minute";
  const days = Math.floor(totalMin / 1_440);
  const hours = Math.floor((totalMin % 1_440) / 60);
  const minutes = totalMin % 60;
  const parts = [];
  if (days) parts.push(`${days} j`);
  if (hours) parts.push(`${hours} h`);
  // Minutes are noise once we talk in days.
  if (minutes && !days) parts.push(`${minutes} min`);
  return parts.join(' ');
}
