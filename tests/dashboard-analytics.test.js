import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEventParticipationComparison,
  chartAnimationOptions,
  loadTasksForEvents,
} from '../assets/js/dashboard-analytics.js';

test('Admin participation comparison keeps duplicate event titles separate by event ID', () => {
  const events = buildEventParticipationComparison([
    { event_id: 'event-alpha-001', status: 'registered', eventflow_events: { title: 'Campus Workshop' }, eventflow_attendance: [] },
    { event_id: 'event-beta-002', status: 'registered', eventflow_events: { title: 'Campus Workshop' }, eventflow_attendance: [{ id: 'attendance-1' }] },
  ]);

  assert.equal(events.length, 2);
  assert.deepEqual(events.map((event) => event.eventId), ['event-alpha-001', 'event-beta-002']);
  assert.deepEqual(events.map((event) => event.label), ['Campus Workshop \u00b7 1', 'Campus Workshop \u00b7 2']);
  assert.deepEqual(events.map((event) => [event.registrations, event.attendedRegistrations]), [[1, 0], [1, 1]]);
});

test('Admin attendance comparison uses only active registrations in the same registration cohort', () => {
  const events = buildEventParticipationComparison([
    { event_id: 'event-1', status: 'registered', eventflow_events: { title: 'Forum' }, eventflow_attendance: [{ id: 'a1' }] },
    { event_id: 'event-1', status: 'registered', eventflow_events: { title: 'Forum' }, eventflow_attendance: [] },
    { event_id: 'event-1', status: 'waitlisted', eventflow_events: { title: 'Forum' }, eventflow_attendance: [{ id: 'a2' }] },
    { event_id: 'event-1', status: 'cancelled', eventflow_events: { title: 'Forum' }, eventflow_attendance: [{ id: 'a3' }] },
  ]);

  assert.deepEqual(events.map((event) => [event.registrations, event.attendedRegistrations]), [[2, 1]]);
});

test('Organizer task loading distinguishes empty results from failed event queries', async () => {
  const events = [{ id: 'event-1' }, { id: 'event-2' }];
  const empty = await loadTasksForEvents(events, async () => []);
  assert.deepEqual(empty, []);

  const tasks = await loadTasksForEvents(events, async (eventId) => [{ event_id: eventId, status: 'pending' }]);
  assert.equal(tasks.length, 2);

  const failure = new Error('permission denied');
  await assert.rejects(loadTasksForEvents(events, async (eventId) => {
    if (eventId === 'event-2') throw failure;
    return [];
  }), failure);
});

test('Chart animation options honor reduced-motion preference', () => {
  assert.equal(chartAnimationOptions(true), false);
  assert.deepEqual(chartAnimationOptions(false), { duration: 650, easing: 'easeOutQuart' });
});
