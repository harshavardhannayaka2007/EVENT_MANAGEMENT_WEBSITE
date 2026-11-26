export function buildEventParticipationComparison(registrations, limit = 8) {
  const eventsById = new Map();

  for (const registration of registrations || []) {
    const eventId = registration?.event_id;
    if (!eventId || registration.status !== 'registered') continue;
    const event = registration.eventflow_events || {};
    const entry = eventsById.get(eventId) || { eventId, title: event.title || 'Event', registrations: 0, attendedRegistrations: 0 };
    entry.registrations += 1;
    if (Array.isArray(registration.eventflow_attendance) && registration.eventflow_attendance.length > 0) entry.attendedRegistrations += 1;
    eventsById.set(eventId, entry);
  }

  const events = [...eventsById.values()]
    .sort((a, b) => b.registrations - a.registrations || a.title.localeCompare(b.title) || a.eventId.localeCompare(b.eventId))
    .slice(0, limit);
  const titleCounts = new Map();
  events.forEach((event) => titleCounts.set(event.title, (titleCounts.get(event.title) || 0) + 1));
  const duplicateTitleIndexes = new Map();

  return events.map((event) => {
    const duplicateIndex = (duplicateTitleIndexes.get(event.title) || 0) + 1;
    duplicateTitleIndexes.set(event.title, duplicateIndex);
    return { ...event, label: titleCounts.get(event.title) > 1 ? `${event.title} \u00b7 ${duplicateIndex}` : event.title };
  });
}

export async function loadTasksForEvents(events, fetchTasks) {
  const batches = await Promise.all(events.map((event) => fetchTasks(event.id)));
  return batches.flat();
}

export function chartAnimationOptions(reducedMotion) {
  return reducedMotion ? false : { duration: 650, easing: 'easeOutQuart' };
}
