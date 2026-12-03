// assets/js/app.js – Complete EventFlow SPA (Homepage, Auth, 4 Role Dashboards)
import { createIcons, icons } from 'lucide';
import { showToast } from './config.js';
import { consumePendingSignupEmail, setPendingSignupEmail, setCachedUser } from './session.js';
import { getConfirmationCallbackState, getLoginErrorMessage, getSignupErrorMessage, getConfirmationResendErrorMessage, isAdminLoginRole } from './auth-flow.js';
import { buildEventParticipationComparison, chartAnimationOptions, loadTasksForEvents } from './dashboard-analytics.js';
import {
  restoreSession,
  verifyAuthorizedUser,
  login,
  register,
  resendSignupConfirmation,
  logout,
  sendPasswordReset,
  updatePassword,
  initAuthListener,
} from './auth.js';
import {
  isSchemaMissingError,
  updateOwnProfile,
  fetchCategories,
  createCategory,
  deleteCategory,
  fetchPublishedEvents,
  fetchAllEventsAdmin,
  fetchOrganizerEvents,
  fetchEventById,
  fetchEventRegistrationCount,
  createEvent,
  updateEvent,
  deleteEvent,
  fetchSchedulesForEvent,
  createSchedule,
  deleteSchedule,
  registerForEvent,
  fetchRegistrationsByParticipant,
  fetchRegistrationById,
  fetchEventRegistrations,
  cancelRegistration,
  notifyEventParticipants,
  verifyAttendanceByToken,
  fetchAttendanceForOrganizerEvents,
  fetchVolunteerAttendanceActivity,
  fetchVolunteerProfiles,
  assignVolunteerTask,
  fetchOrganizerTasks,
  fetchVolunteerTasks,
  updateTaskStatus,
  fetchAnnouncementsForEvent,
  fetchPlatformAnnouncements,
  createAnnouncement,
  deleteAnnouncement,
  fetchNotifications,
  markNotificationRead,
  issueCertificate,
  fetchCertificates,
  fetchAllProfilesAdmin,
  updateUserRole,
  fetchAuditLogsAdmin,
  fetchAllRegistrationsAdmin,
  fetchAllAttendanceAdmin,
  fetchAdminOverviewCounts,
  fetchSavedEvents,
  saveEvent,
  unsaveEvent,
  fetchReminders,
  upsertReminder,
  deleteReminder,
  syncDueRemindersToNotifications,
  reportEvent,
  fetchEventReportsAdmin,
  updateReportStatusAdmin,
} from './api.js';

let activeQrScanner = null;
const activeAnalyticsCharts = [];
let showConfirmedLoginNotice = false;
let adminLoginInProgress = false;
const reducedMotionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)') || null;

function updateChartsForMotionPreference(event) {
  for (const chart of activeAnalyticsCharts) {
    chart.options.animation = chartAnimationOptions(event.matches);
    chart.update(event.matches ? 'none' : 'default');
  }
}

if (reducedMotionPreference?.addEventListener) {
  reducedMotionPreference.addEventListener('change', updateChartsForMotionPreference);
} else if (reducedMotionPreference?.addListener) {
  reducedMotionPreference.addListener(updateChartsForMotionPreference);
}

const PRESET_BANNERS = [
  { label: 'Tech & Hackathon (Blue)', url: 'https://images.unsplash.com/photo-1504384308090-c894fdcc538d?auto=format&fit=crop&w=900&q=80' },
  { label: 'Conference & Seminar (Indigo)', url: 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?auto=format&fit=crop&w=900&q=80' },
  { label: 'Cultural & Music Fest (Purple)', url: 'https://images.unsplash.com/photo-1492684223066-81342ee5ff30?auto=format&fit=crop&w=900&q=80' },
  { label: 'Workshop & Learning (Teal)', url: 'https://images.unsplash.com/photo-1515187029135-18ee286d815b?auto=format&fit=crop&w=900&q=80' },
];

function refreshIcons() {
  try {
    createIcons({ icons });
  } catch {
    // ignore if icon name missing
  }
}

function destroyAnalyticsCharts() {
  while (activeAnalyticsCharts.length) activeAnalyticsCharts.pop()?.destroy();
}

function chartCard(title, description, id, withRange = false) {
  return `
    <section class="card ef-chart-card">
      <div class="ef-chart-heading"><div><h3>${esc(title)}</h3><p class="ef-muted">${esc(description)}</p></div>${withRange ? `<label class="ef-chart-range-label"><span class="sr-only">${esc(title)} range</span><select id="${esc(id)}-range" class="ef-chart-range"><option value="4">4 weeks</option><option value="8" selected>8 weeks</option><option value="12">12 weeks</option></select></label>` : '<span class="ef-chart-mark" aria-hidden="true"><i data-lucide="bar-chart-2"></i></span>'}</div>
      <div class="ef-chart-body" id="${esc(id)}-body"><canvas id="${esc(id)}" role="img" aria-label="${esc(title)}"></canvas></div>
    </section>
  `;
}

function destroyAnalyticsChart(canvasId) {
  const index = activeAnalyticsCharts.findIndex((chart) => chart.canvas?.id === canvasId);
  if (index >= 0) activeAnalyticsCharts.splice(index, 1)[0].destroy();
}

async function mountAnalyticsChart(canvasId, { type = 'bar', labels = [], datasets = [], stacked = false, yTitle = 'Count' } = {}) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const body = canvas.parentElement;
  body.querySelectorAll('.ef-chart-empty').forEach((empty) => empty.remove());
  canvas.style.display = '';
  const hasValues = labels.length > 0 && datasets.some((set) => set.data.some((value) => Number(value) > 0));
  if (!hasValues) {
    canvas.style.display = 'none';
    const empty = document.createElement('div');
    empty.className = 'ef-chart-empty';
    empty.innerHTML = '<span><i data-lucide="bar-chart-2"></i></span><strong>Not enough activity yet</strong><p class="ef-muted">This chart will fill in as real EventFlow activity is recorded.</p>';
    body.appendChild(empty);
    refreshIcons();
    return;
  }
  const { default: Chart } = await import('chart.js/auto');
  const palette = ['#984450', '#c18483', '#b78d5b', '#795b54', '#d29376', '#76515b', '#a59a75'];
  const normalized = datasets.map((dataset, index) => ({
    ...dataset,
    borderColor: dataset.borderColor || palette[index % palette.length],
    backgroundColor: dataset.backgroundColor || (type === 'line' ? `${palette[index % palette.length]}30` : labels.map((_, i) => palette[(i + index) % palette.length])),
    borderWidth: dataset.borderWidth ?? 2,
    borderRadius: type === 'bar' ? 7 : undefined,
    tension: type === 'line' ? 0.35 : undefined,
    fill: type === 'line' ? dataset.fill ?? true : undefined,
    hoverOffset: type === 'doughnut' ? 5 : undefined,
  }));
  activeAnalyticsCharts.push(new Chart(canvas, {
    type,
    data: { labels, datasets: normalized },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: chartAnimationOptions(Boolean(reducedMotionPreference?.matches)),
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: { display: datasets.length > 1 || type === 'doughnut', position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 18, color: '#786b63', font: { family: 'Inter, Segoe UI, sans-serif', size: 11 } } },
        tooltip: { backgroundColor: '#572530', padding: 11, cornerRadius: 9, displayColors: true },
      },
      scales: type === 'doughnut' ? {} : {
        x: { stacked, grid: { display: false }, ticks: { color: '#85766c', maxRotation: 0, autoSkip: true } },
        y: { stacked, beginAtZero: true, title: { display: Boolean(yTitle), text: yTitle, color: '#85766c' }, grid: { color: 'rgba(122, 93, 79, 0.12)' }, ticks: { precision: 0, color: '#85766c' } },
      },
    },
  }));
}

function weeklyActivity(rows, dateKey = 'created_at', weeks = 8) {
  const today = new Date();
  const thisMonday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  thisMonday.setDate(thisMonday.getDate() - ((thisMonday.getDay() + 6) % 7));
  thisMonday.setHours(0, 0, 0, 0);
  const starts = Array.from({ length: weeks }, (_, i) => {
    const start = new Date(thisMonday);
    start.setDate(start.getDate() - (weeks - i - 1) * 7);
    return start;
  });
  const values = starts.map(() => 0);
  rows.forEach((row) => {
    if (!row?.[dateKey]) return;
    const date = new Date(row[dateKey]);
    if (Number.isNaN(date.getTime())) return;
    const i = Math.floor((date.getTime() - starts[0].getTime()) / (7 * 24 * 60 * 60 * 1000));
    if (i >= 0 && i < values.length) values[i] += 1;
  });
  return { labels: starts.map((date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })), values };
}

async function mountWeeklyChart(canvasId, rows, dateKey = 'created_at') {
  const range = document.getElementById(`${canvasId}-range`);
  const render = async () => {
    destroyAnalyticsChart(canvasId);
    const series = weeklyActivity(rows, dateKey, Number(range?.value) || 8);
    await mountAnalyticsChart(canvasId, { type: 'line', labels: series.labels, datasets: [{ label: dateKey === 'timestamp' ? 'Verified check-ins' : 'Registrations', data: series.values }] });
  };
  range?.addEventListener('change', () => {
    render().catch((error) => showToast(`Could not refresh chart: ${error.message}`, 'error'));
  });
  await render();
}

function roleGuidance(title) {
  if (/Super Admin/i.test(title)) return ['Platform control center', 'Monitor platform activity and authorize administrators from Users & Roles.'];
  if (/Admin/i.test(title)) return ['Campus operations overview', 'Review publishing, registration and attendance; use Reports and Announcements to support campus events.'];
  if (/Organizer/i.test(title)) return ['Your event workspace', 'Create and manage events, publish schedules, track registrations, verify attendance and coordinate volunteers.'];
  if (/Volunteer/i.test(title)) return ['Your volunteer shift hub', 'Review assignments and deadlines, update task progress, then check in guests for events assigned to you.'];
  return ['Your campus event hub', 'Explore events, register to receive a QR pass, review registration and attendance history, and keep your profile up to date.'];
}

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(ts) {
  if (!ts) return 'TBD';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtDateTime(ts) {
  if (!ts) return 'TBD';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function toLocalInput(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isSameDay(ts, refDate = new Date()) {
  if (!ts) return false;
  const d = new Date(ts);
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

async function stopQrScanner() {
  if (activeQrScanner) {
    try {
      await activeQrScanner.stop();
      await activeQrScanner.clear();
    } catch {
      // ignore
    }
    activeQrScanner = null;
  }
}

// -----------------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------------
const routes = {
  '': renderLanding,
  '#events': renderEventsDirectory,
  '#login': renderLogin,
  '#register': renderRegister,
  '#resend-confirmation': renderResendConfirmation,
  '#forgot-password': renderForgotPassword,
  '#reset-password': renderResetPassword,
  '#dashboard': renderDashboard,
  '#create-event': renderCreateEvent,
  '#manage-event': renderManageEvent,
  '#event': renderEventDetail,
  '#qr-pass': renderQRPass,
};

async function router() {
  await stopQrScanner();
  window.scrollTo(0, 0);
  const hash = window.location.hash.split('?')[0];
  const fn = routes[hash] || renderLanding;
  await fn();
  refreshIcons();
}

function replaceInitialHashRoute(route) {
  if (!route || window.location.hash === route) return;
  const nextUrl = new URL(window.location.href);
  nextUrl.hash = route;
  window.history.replaceState(
    window.history.state,
    '',
    `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`
  );
}

window.addEventListener('hashchange', router);
window.addEventListener('load', async () => {
  const url = new URL(window.location.href);
  initAuthListener((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      location.hash = '#reset-password';
    } else if (event === 'SIGNED_IN' && !adminLoginInProgress) {
      location.hash = '#dashboard';
    } else if (event === 'SIGNED_OUT') {
      setNavForAuth(null);
    }
  });
  const user = await restoreSession();
  const callbackState = getConfirmationCallbackState(url, user);

  // Supabase Auth processes confirmation tokens from the URL because
  // detectSessionInUrl is enabled in config.js. Route only after session
  // restoration so the hash router cannot discard the callback state.
  replaceInitialHashRoute(callbackState.route);
  showConfirmedLoginNotice = callbackState.status === 'confirmed-login';

  if (user && user.id) {
    const due = await syncDueRemindersToNotifications(user.id);
    if (due.length > 0) {
      showToast(`Reminder: ${due[0].eventflow_events?.title || 'Upcoming event'} is due!`, 'info', 5000);
    }
  }
  await router();

  if (callbackState.status === 'error') {
    showToast(
      user?.id
        ? 'The confirmation link was invalid or expired. Your existing session is still active.'
        : 'This confirmation link is invalid or expired. Request a new confirmation email or log in.',
      'error',
      7000
    );
  } else if (callbackState.status === 'profile-error') {
    showToast('Your email was confirmed, but your EventFlow Member profile could not be prepared. Contact the administrator before retrying signup.', 'error', 8000);
  } else if (callbackState.status === 'unconfirmed-session') {
    showToast('Email confirmation is still pending. Confirm your address, then log in.', 'warning', 7000);
  } else if (callbackState.status === 'confirmed-session') {
    showToast('Email confirmed successfully. Your EventFlow account is ready.', 'success', 7000);
  }

  if (callbackState.isCallback) {
    const cleanUrl = new URL(window.location.href);
    ['eventflow_confirmation', 'error', 'error_code', 'error_description', 'code', 'type'].forEach((key) => {
      cleanUrl.searchParams.delete(key);
    });
    window.history.replaceState(
      window.history.state,
      '',
      `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`
    );
  }
});

function setNavForAuth(user) {
  const nav = document.getElementById('nav-links');
  if (!nav) return;
  if (user && user.role) {
    nav.innerHTML = `
      <a href="#">Home</a>
      <a href="#events"><i data-lucide="compass"></i> View All Events</a>
      <a href="#dashboard" id="nav-dashboard"><i data-lucide="layout-dashboard"></i> Dashboard <span class="ef-nav-role">${esc(user.role)}</span></a>
      <a href="#" id="nav-logout"><i data-lucide="log-out"></i> Logout</a>
    `;
    document.getElementById('nav-logout').addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await logout();
        showToast('Logged out successfully', 'success');
        location.hash = '';
        router();
      } catch (err) {
        showToast(`Logout error: ${err.message}`, 'error');
      }
    });
  } else {
    nav.innerHTML = `
      <a href="#">Home</a>
      <a href="#events"><i data-lucide="compass"></i> View All Events</a>
      <a href="#login" id="nav-login"><i data-lucide="log-in"></i> Login</a>
      <a href="#register" id="nav-register" class="ef-nav-cta">Register</a>
    `;
  }
  refreshIcons();
}

// -----------------------------------------------------------------------------
// Event Card Renderer
// -----------------------------------------------------------------------------
function renderEventCardHtml(e, { seatCount = null } = {}) {
  const catName = e.eventflow_event_categories?.name || 'General';
  const banner = e.banner_url || PRESET_BANNERS[0].url;
  const seatsText =
    seatCount !== null && e.capacity
      ? `${Math.max(0, e.capacity - seatCount)} of ${e.capacity} seats left`
      : e.capacity
      ? `Capacity: ${e.capacity}`
      : 'Open Capacity';

  return `
    <article class="card ef-event-card">
      <div class="ef-event-banner" style="background-image:url('${esc(banner)}')">
        <span class="ef-badge ef-badge-light">${esc(catName)}</span>
        ${e.is_featured ? '<span class="ef-badge ef-badge-success">Featured</span>' : ''}
      </div>
      <div class="ef-event-body">
        <h3>${esc(e.title)}</h3>
        <p class="ef-muted ef-clamp-2">${esc(e.short_description || e.description || 'Join us for this campus event.')}</p>
        <div class="ef-event-meta">
          <span><i data-lucide="calendar"></i> ${esc(fmtDateTime(e.start_timestamp))}</span>
          <span><i data-lucide="map-pin"></i> ${esc(e.venue || 'Campus Venue')}</span>
          <span><i data-lucide="users"></i> ${esc(seatsText)} • ${Number(e.fee) > 0 ? `₹${esc(e.fee)}` : 'Free'}</span>
        </div>
        <div class="ef-actions ef-mt-auto">
          ${
            `<a href="#event?id=${esc(e.id)}" class="button ef-btn-sm">View Details</a>`
          }
        </div>
      </div>
    </article>
  `;
}

// -----------------------------------------------------------------------------
// Landing & Event Discovery Homepage
// -----------------------------------------------------------------------------
async function renderLanding() {
  const sessionUser = await restoreSession();
  const cached = sessionUser && !sessionUser.pendingConfirmation && !sessionUser.profileError ? sessionUser : null;
  setNavForAuth(cached);
  const main = document.getElementById('main-content');
  main.innerHTML = `
    <section class="ef-hero card">
      <div class="ef-hero-content">
        <span class="ef-badge"><i data-lucide="sparkles"></i> Campus Event Platform</span>
        <h1>Make room for the moments that bring campus together.</h1>
        <p class="ef-muted">One unified platform for students, organizers, volunteers, and campus administrators—with instant QR passes, verified attendance, reminders, and certificates.</p>
        <div class="ef-actions">
          <a href="#events" class="button"><i data-lucide="compass"></i> Explore Events</a>
          ${
            cached
              ? `<a href="#dashboard" class="button button-secondary"><i data-lucide="layout-dashboard"></i> Open ${esc(cached.role)} Dashboard</a>`
              : `<a href="#register" class="button button-secondary"><i data-lucide="user-plus"></i> Create Account</a>`
          }
        </div>
      </div>
      <div class="ef-hero-visual" aria-hidden="true">
        <div class="ef-orbit-art">
          <svg class="ef-orbit-network" viewBox="0 0 520 420" fill="none" aria-hidden="true">
            <path d="M60 262 152 142l96 84 103-133 103 106M152 142l37 176 162-225 38 208M60 262l129 56 104-92 99 75 62-102" />
            <circle cx="60" cy="262" r="5"/><circle cx="152" cy="142" r="5"/><circle cx="189" cy="318" r="5"/><circle cx="248" cy="226" r="6"/><circle cx="351" cy="93" r="5"/><circle cx="389" cy="301" r="5"/><circle cx="454" cy="199" r="5"/>
          </svg>
          <div class="ef-art-orb ef-art-orb-back"></div>
          <div class="ef-art-orb ef-art-orb-front"></div>
          <div class="ef-art-ring"></div>
          <div class="ef-art-ticket">
            <span class="ef-art-ticket-icon"><i data-lucide="calendar-heart"></i></span>
            <span class="ef-art-ticket-lines"><i></i><i></i><i></i></span>
            <span class="ef-art-ticket-stamp"><i data-lucide="sparkles"></i></span>
          </div>
          <span class="ef-art-node ef-art-node-one"></span>
          <span class="ef-art-node ef-art-node-two"></span>
          <span class="ef-art-node ef-art-node-three"></span>
          <span class="ef-art-caption">GATHER · CREATE · CONNECT</span>
        </div>
      </div>
    </section>

    <div id="schema-banner"></div>

    <section class="ef-home-categories" aria-labelledby="home-categories-title">
      <div class="ef-section-head">
        <div><span class="ef-eyebrow">Find your next thing</span><h2 id="home-categories-title">Explore by interest</h2></div>
        <a class="ef-text-link" href="#events">Browse all events <i data-lucide="arrow-up-right"></i></a>
      </div>
      <div class="ef-category-list" id="home-category-list"><span class="ef-category-chip ef-category-loading">Loading categories…</span></div>
    </section>

    <section class="card" id="discover-section">
      <div class="ef-filters">
        <input type="search" id="search-events" placeholder="Search events by title, venue, or keyword..." />
        <select id="filter-category">
          <option value="">All Categories</option>
        </select>
        <select id="filter-date">
          <option value="">Any Date</option>
          <option value="today">Happening Today</option>
          <option value="week">This Week</option>
          <option value="upcoming">All Upcoming</option>
        </select>
        <button class="button" id="btn-apply-filter"><i data-lucide="filter"></i> Search</button>
        <button class="button button-secondary" id="btn-reset-filter">Reset</button>
      </div>
    </section>

    <div id="events-sections">
      <section class="grid">
        <div class="card ef-skeleton"></div>
        <div class="card ef-skeleton"></div>
        <div class="card ef-skeleton"></div>
      </section>
    </div>

    <section class="ef-home-highlights" aria-label="EventFlow platform highlights">
      <article class="ef-highlight-card"><span class="ef-highlight-icon"><i data-lucide="ticket"></i></span><div><h3>One pass, ready at the door</h3><p>Keep your event registration and QR pass together for a simpler arrival.</p></div></article>
      <article class="ef-highlight-card"><span class="ef-highlight-icon"><i data-lucide="users"></i></span><div><h3>Made for campus teams</h3><p>Members, organizers, volunteers, and administrators each have a clear place to start.</p></div></article>
      <article class="ef-highlight-card"><span class="ef-highlight-icon"><i data-lucide="badge-check"></i></span><div><h3>Attendance you can trust</h3><p>Event teams can verify check-ins with QR passes and keep participation records in one place.</p></div></article>
    </section>

    <div class="ef-grid-2">
      <section class="card" id="public-announcements">
        <h3><i data-lucide="megaphone"></i> Platform & Event Announcements</h3>
        <div id="public-ann-list"><p class="ef-muted">Loading announcements...</p></div>
      </section>
      <section class="card" id="upcoming-reminders-box">
        <h3><i data-lucide="bell-ring"></i> Your Upcoming Reminders</h3>
        <div id="public-rem-list"><p class="ef-muted">Loading reminders...</p></div>
      </section>
    </div>
  `;

  try {
    const categories = await fetchCategories();
    const catSelect = document.getElementById('filter-category');
    const categoryList = document.getElementById('home-category-list');
    categories.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      catSelect.appendChild(opt);
    });
    categoryList.innerHTML = categories.length
      ? categories.map((category) => `<button type="button" class="ef-category-chip" data-home-category="${esc(category.id)}"><span class="ef-category-dot"></span>${esc(category.name)}<i data-lucide="arrow-up-right"></i></button>`).join('')
      : '<span class="ef-category-chip ef-category-loading">Categories will appear here when available.</span>';
    categoryList.querySelectorAll('[data-home-category]').forEach((button) => {
      button.addEventListener('click', () => {
        catSelect.value = button.dataset.homeCategory;
        loadHomepageEvents();
        document.getElementById('discover-section')?.scrollIntoView({ behavior: reducedMotionPreference?.matches ? 'auto' : 'smooth', block: 'center' });
      });
    });
    refreshIcons();
  } catch {
    // handled in main event loader if schema is missing
  }

  const loadHomepageEvents = async () => {
    const sectionsEl = document.getElementById('events-sections');
    const bannerEl = document.getElementById('schema-banner');
    const search = document.getElementById('search-events').value.trim();
    const categoryId = document.getElementById('filter-category').value;
    const dateFilter = document.getElementById('filter-date').value;

    try {
      const events = await fetchPublishedEvents({ search, categoryId, dateFilter });
      bannerEl.innerHTML = '';

      if (events.length === 0) {
        sectionsEl.innerHTML = `
          <section class="card ef-empty-state">
            <i data-lucide="calendar-x"></i>
            <h3>No Published Events Found</h3>
            <p class="ef-muted">${search || categoryId ? 'Try clearing your search or category filter.' : 'No events have been published yet.'}</p>
            ${
              cached && ['organizer', 'admin', 'super_admin'].includes(cached.role)
                ? '<a href="#create-event" class="button">+ Create First Event</a>'
                : ''
            }
          </section>
        `;
        refreshIcons();
        return;
      }

      // Fetch registration counts for popularity & seat availability
      const countsArr = await Promise.all(
        events.map(async (e) => {
          try {
            return await fetchEventRegistrationCount(e.id);
          } catch {
            return 0;
          }
        })
      );
      const countMap = {};
      events.forEach((e, idx) => {
        countMap[e.id] = countsArr[idx];
      });

      const now = new Date();
      const todayEvents = events.filter((e) => isSameDay(e.start_timestamp, now));
      const featuredEvents = events.filter((e) => e.is_featured);
      const upcomingEvents = events.filter((e) => !e.start_timestamp || new Date(e.start_timestamp) >= now);
      const recentEvents = [...events].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const popularEvents = [...events].sort((a, b) => (countMap[b.id] || 0) - (countMap[a.id] || 0));

      const buildGroup = (title, icon, list) => {
        if (list.length === 0) return '';
        return `
          <section class="ef-section">
            <div class="ef-section-head">
              <h2><i data-lucide="${icon}"></i> ${title}</h2>
              <span class="ef-muted">${list.length} event${list.length === 1 ? '' : 's'}</span>
            </div>
            <div class="grid">
              ${list.slice(0, 6).map((e) => renderEventCardHtml(e, { seatCount: countMap[e.id] })).join('')}
            </div>
          </section>
        `;
      };

      sectionsEl.innerHTML =
        (search || categoryId || dateFilter
          ? buildGroup('Filtered Results', 'search', events)
          : buildGroup('Happening Today', 'flame', todayEvents) +
            buildGroup('Featured Events', 'star', featuredEvents) +
            buildGroup('Upcoming Events', 'calendar', upcomingEvents) +
            buildGroup('Popular Campus Events', 'trending-up', popularEvents) +
            buildGroup('Recently Added', 'clock', recentEvents));

      refreshIcons();
    } catch (err) {
      if (isSchemaMissingError(err)) {
        bannerEl.innerHTML = '';
        sectionsEl.innerHTML = `<section class="card ef-notice ef-notice-error"><strong>Event data is unavailable.</strong><p class="ef-muted">The EventFlow database request failed. Check the configured Supabase project and contact an administrator if the problem continues.</p></section>`;
      } else {
        sectionsEl.innerHTML = `<div class="card ef-error"><p>Error loading events: ${esc(err.message)}</p></div>`;
      }
      refreshIcons();
    }
  };

  document.getElementById('btn-apply-filter').addEventListener('click', loadHomepageEvents);
  document.getElementById('btn-reset-filter').addEventListener('click', () => {
    document.getElementById('search-events').value = '';
    document.getElementById('filter-category').value = '';
    document.getElementById('filter-date').value = '';
    loadHomepageEvents();
  });
  document.getElementById('search-events').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadHomepageEvents();
  });

  loadHomepageEvents();
  loadPublicAnnouncements();
  loadHomepageReminders(cached);
}

async function loadPublicAnnouncements() {
  const el = document.getElementById('public-ann-list');
  if (!el) return;
  try {
    const anns = await fetchPlatformAnnouncements();
    if (anns.length === 0) {
      el.innerHTML = '<p class="ef-muted">No announcements posted yet.</p>';
      return;
    }
    el.innerHTML = anns
      .slice(0, 5)
      .map(
        (a) => `
        <div class="ef-list-item">
          <div class="ef-between">
            <strong>${esc(a.title)}</strong>
            <span class="ef-badge">${esc(a.eventflow_events?.title || 'Platform')}</span>
          </div>
          <p>${esc(a.body || '')}</p>
          <small class="ef-muted">Posted ${esc(fmtDateTime(a.published_at))}</small>
        </div>
      `
      )
      .join('');
  } catch (err) {
    if (isSchemaMissingError(err)) {
      el.innerHTML = '<p class="ef-muted">Announcements will appear here once the database migration is applied.</p>';
    } else {
      el.innerHTML = `<p class="ef-error">Unable to load announcements: ${esc(err.message)}</p>`;
    }
  }
}

async function loadHomepageReminders(user) {
  const el = document.getElementById('public-rem-list');
  if (!el) return;
  if (!user || !user.id) {
    el.innerHTML = '<p class="ef-muted"><a href="#login">Sign in</a> to set personal event reminders and view your upcoming schedule.</p>';
    return;
  }
  try {
    const rems = await fetchReminders(user.id);
    if (rems.length === 0) {
      el.innerHTML = '<p class="ef-muted">No reminders set yet. Open any event to add a reminder.</p>';
      return;
    }
    el.innerHTML = rems
      .slice(0, 5)
      .map(
        (r) => `
        <div class="ef-list-item ef-between">
          <div>
            <strong>${esc(r.eventflow_events?.title || 'Event')}</strong>
            <div class="ef-muted">Remind at: ${esc(fmtDateTime(r.remind_at))}</div>
          </div>
          <a href="#event?id=${esc(r.event_id)}" class="button ef-btn-sm">View</a>
        </div>
      `
      )
      .join('');
  } catch (err) {
    if (isSchemaMissingError(err)) {
      el.innerHTML = '<p class="ef-muted">Reminders will appear here once the database migration is applied.</p>';
    } else {
      el.innerHTML = `<p class="ef-error">${esc(err.message)}</p>`;
    }
  }
}

// -----------------------------------------------------------------------------
// Public Event Directory (#events)
// -----------------------------------------------------------------------------
async function renderEventsDirectory() {
  const sessionUser = await restoreSession();
  const cached = sessionUser && !sessionUser.pendingConfirmation && !sessionUser.profileError ? sessionUser : null;
  setNavForAuth(cached);
  const main = document.getElementById('main-content');
  main.innerHTML = `
    <section class="card ef-between">
      <div>
        <h2><i data-lucide="compass"></i> Public Event Directory</h2>
        <p class="ef-muted">Browse all published campus events, filter by schedule or fee, and register.</p>
      </div>
      <a href="#" class="button button-secondary ef-btn-sm">Back to Home</a>
    </section>

    <section class="card">
      <div class="ef-grid-3">
        <input type="search" id="dir-search" placeholder="Search title, venue, keywords..." />
        <select id="dir-cat"><option value="">All Categories</option></select>
        <select id="dir-timing">
          <option value="">All Timings</option>
          <option value="upcoming">Upcoming</option>
          <option value="ongoing">Ongoing</option>
          <option value="completed">Completed</option>
        </select>
        <select id="dir-fee">
          <option value="">Free & Paid</option>
          <option value="free">Free Only</option>
          <option value="paid">Paid Only</option>
        </select>
        <select id="dir-sort">
          <option value="date">Sort by Date (Soonest)</option>
          <option value="recent">Sort by Recently Added</option>
          <option value="popular">Sort by Most Popular</option>
        </select>
        <label style="display:flex;align-items:center;gap:0.4rem;margin:0;">
          <input type="checkbox" id="dir-featured" style="width:auto;margin:0;" /> Featured Only
        </label>
      </div>
      <div class="ef-actions" style="margin-top:0.75rem;">
        <button class="button ef-btn-sm" id="dir-apply">Apply Filters</button>
        <button class="button button-secondary ef-btn-sm" id="dir-reset">Reset</button>
      </div>
    </section>

    <div id="dir-results"><div class="card ef-skeleton"></div></div>
    <div id="dir-pagination" style="text-align:center;margin-top:1rem;"></div>
  `;

  try {
    const cats = await fetchCategories();
    const sel = document.getElementById('dir-cat');
    cats.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      sel.appendChild(opt);
    });
  } catch {
    // handled on fetch
  }

  let limit = 9;
  const loadDirectory = async () => {
    const resEl = document.getElementById('dir-results');
    const pagEl = document.getElementById('dir-pagination');
    const search = document.getElementById('dir-search').value.trim();
    const categoryId = document.getElementById('dir-cat').value;
    const timing = document.getElementById('dir-timing').value;
    const feeType = document.getElementById('dir-fee').value;
    const sortBy = document.getElementById('dir-sort').value;
    const featuredOnly = document.getElementById('dir-featured').checked;

    try {
      let events = await fetchPublishedEvents({
        search,
        categoryId,
        timing,
        feeType,
        featuredOnly,
        sortBy: sortBy === 'popular' ? 'date' : sortBy,
      });

      if (events.length === 0) {
        resEl.innerHTML = `<div class="card ef-empty-state"><h3>No Published Events Match</h3><p class="ef-muted">Try adjusting your filters or check back later.</p></div>`;
        pagEl.innerHTML = '';
        return;
      }

      const countsArr = await Promise.all(
        events.map((e) => fetchEventRegistrationCount(e.id).catch(() => 0))
      );
      const countMap = {};
      events.forEach((e, idx) => { countMap[e.id] = countsArr[idx]; });

      if (sortBy === 'popular') {
        events = [...events].sort((a, b) => (countMap[b.id] || 0) - (countMap[a.id] || 0));
      }

      const visible = events.slice(0, limit);
      resEl.innerHTML = `<div class="grid">${visible.map((e) => renderEventCardHtml(e, { seatCount: countMap[e.id] })).join('')}</div>`;
      pagEl.innerHTML =
        events.length > limit
          ? `<button class="button button-secondary" id="dir-load-more">Load More (${events.length - limit} remaining)</button>`
          : '';
      document.getElementById('dir-load-more')?.addEventListener('click', () => {
        limit += 9;
        loadDirectory();
      });
      refreshIcons();
    } catch (err) {
      if (isSchemaMissingError(err)) {
        resEl.innerHTML = `<div class="card ef-notice ef-notice-error"><strong>Event data is unavailable.</strong><p class="ef-muted">The EventFlow database request failed. Check the configured Supabase project and contact an administrator if the problem continues.</p></div>`;
      } else {
        resEl.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
      }
      pagEl.innerHTML = '';
    }
  };

  document.getElementById('dir-apply').addEventListener('click', () => { limit = 9; loadDirectory(); });
  document.getElementById('dir-reset').addEventListener('click', () => {
    document.getElementById('dir-search').value = '';
    document.getElementById('dir-cat').value = '';
    document.getElementById('dir-timing').value = '';
    document.getElementById('dir-fee').value = '';
    document.getElementById('dir-sort').value = 'date';
    document.getElementById('dir-featured').checked = false;
    limit = 9;
    loadDirectory();
  });
  loadDirectory();
}

// -----------------------------------------------------------------------------
// Authentication Pages
// -----------------------------------------------------------------------------
function renderLogin() {
  setNavForAuth(null);
  const main = document.getElementById('main-content');
  const pendingEmail = consumePendingSignupEmail();
  const confirmationNotice = showConfirmedLoginNotice;
  showConfirmedLoginNotice = false;
  main.innerHTML = `
    <section class="card ef-auth-card ef-auth-hub">
      <div class="ef-auth-heading">
        <span class="ef-auth-kicker">Welcome back</span>
        <h1>Login to EventFlow</h1>
        <p class="ef-muted">Choose the sign-in option for your account.</p>
      </div>
      ${confirmationNotice ? '<div class="ef-notice ef-notice-info" role="status"><strong>Email confirmed successfully.</strong> Your account is ready. Log in with the same email address to continue.</div>' : ''}
      <div class="ef-auth-mode-switch" aria-label="Login options">
        <button type="button" class="ef-auth-mode active" id="general-login-mode" aria-pressed="true" aria-controls="general-login-panel">
          <i data-lucide="user"></i><span><strong>General Login</strong><small>Members and regular users</small></span>
        </button>
        <button type="button" class="ef-auth-mode" id="admin-login-mode" aria-pressed="false" aria-controls="admin-login-panel">
          <i data-lucide="shield-check"></i><span><strong>Admin Login</strong><small>Authorized administrators</small></span>
        </button>
      </div>
      <section class="ef-auth-panel" id="general-login-panel" aria-labelledby="general-login-mode">
        <h2>General Login</h2>
        <p class="ef-muted">For Members and regular EventFlow users.</p>
        <form id="login-form">
          <label for="login-email">Email</label>
          <input type="email" id="login-email" value="${esc(pendingEmail)}" required autocomplete="email" />
          <label for="login-pass">Password</label>
          <input type="password" id="login-pass" required autocomplete="current-password" />
          <p class="ef-field-note">Use the password associated with your confirmed campus account.</p>
          <button class="button ef-btn-full" type="submit" id="login-submit">Login</button>
        </form>
        <div class="ef-auth-links">
          <a href="#forgot-password">Forgot password?</a>
          <a href="#resend-confirmation" id="resend-confirmation-link">Resend confirmation email</a>
          <a href="#register">Create an account</a>
        </div>
      </section>
      <section class="ef-auth-panel ef-auth-admin-panel" id="admin-login-panel" aria-labelledby="admin-login-mode" hidden>
        <div class="ef-admin-login-mark"><i data-lucide="shield-check"></i></div>
        <h2>Admin Login</h2>
        <p class="ef-muted">For authorized Admin and Super Admin accounts only. Your assigned EventFlow role is checked before the dashboard opens.</p>
        <form id="admin-login-form">
          <label for="admin-login-email">Email</label>
          <input type="email" id="admin-login-email" required autocomplete="username" />
          <label for="admin-login-pass">Password</label>
          <input type="password" id="admin-login-pass" required autocomplete="current-password" />
          <button class="button ef-btn-full ef-admin-login-submit" type="submit" id="admin-login-submit"><i data-lucide="lock"></i> Admin Login</button>
        </form>
        <div id="admin-login-status" aria-live="polite"></div>
        <div class="ef-auth-links">
          <a href="#forgot-password">Forgot password?</a>
          <a href="#register">Create a Member account</a>
        </div>
        <p class="ef-admin-security-note"><i data-lucide="key-round"></i> Admin access is assigned by an existing administrator. Public signup cannot grant elevated access.</p>
      </section>
    </section>
  `;

  const modePanels = [
    { button: document.getElementById('general-login-mode'), panel: document.getElementById('general-login-panel') },
    { button: document.getElementById('admin-login-mode'), panel: document.getElementById('admin-login-panel') },
  ];
  modePanels.forEach(({ button }) => button.addEventListener('click', () => {
    modePanels.forEach((mode) => {
      const active = mode.button === button;
      mode.button.classList.toggle('active', active);
      mode.button.setAttribute('aria-pressed', String(active));
      mode.panel.hidden = !active;
    });
  }));

  document.getElementById('resend-confirmation-link')?.addEventListener('click', () => {
    setPendingSignupEmail(document.getElementById('login-email').value);
  });

  const bindLoginForm = (formId, emailId, passwordId, buttonId, { adminOnly = false } = {}) => {
    document.getElementById(formId).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById(buttonId);
      const status = adminOnly ? document.getElementById('admin-login-status') : null;
      if (status) status.replaceChildren();
      btn.disabled = true;
      btn.textContent = adminOnly ? 'Verifying access...' : 'Signing in...';
      const email = document.getElementById(emailId).value.trim();
      const password = document.getElementById(passwordId).value;
      if (adminOnly) adminLoginInProgress = true;
      try {
        const res = await login(email, password);
        if (res.pendingConfirmation) {
          if (status) status.innerHTML = '<div class="ef-notice ef-notice-info" role="status">Please confirm your email address before logging in.</div>';
          else showToast('Please confirm your email address before logging in.', 'warning', 5000);
          btn.disabled = false;
          btn.innerHTML = adminOnly ? '<i data-lucide="lock"></i> Admin Login' : 'Login';
          refreshIcons();
          return;
        }
        if (adminOnly && !isAdminLoginRole(res.role)) {
          try { await logout(); } catch { /* role guards still prevent Admin access if sign-out is unavailable */ }
          status.innerHTML = '<div class="ef-notice ef-notice-error" role="alert"><strong>Access denied.</strong> This account does not have an Admin or Super Admin role. Use General Login for Member access.</div>';
          btn.disabled = false;
          btn.innerHTML = '<i data-lucide="lock"></i> Admin Login';
          refreshIcons();
          return;
        }
        showToast(adminOnly ? `Admin access verified. Welcome, ${res.full_name}!` : `Welcome back, ${res.full_name}!`, 'success');
        location.hash = '#dashboard';
      } catch (err) {
        const message = `Login failed: ${getLoginErrorMessage(err)}`;
        if (status) status.innerHTML = `<div class="ef-notice ef-notice-error" role="alert">${esc(message)}</div>`;
        else showToast(message, 'error', 5000);
        btn.disabled = false;
        btn.innerHTML = adminOnly ? '<i data-lucide="lock"></i> Admin Login' : 'Login';
        refreshIcons();
      } finally {
        if (adminOnly) adminLoginInProgress = false;
      }
    });
  };

  bindLoginForm('login-form', 'login-email', 'login-pass', 'login-submit');
  bindLoginForm('admin-login-form', 'admin-login-email', 'admin-login-pass', 'admin-login-submit', { adminOnly: true });
  refreshIcons();
}

function renderRegister() {
  setNavForAuth(null);
  const main = document.getElementById('main-content');
  main.innerHTML = `
    <section class="card ef-auth-card">
      <span class="ef-auth-kicker">Join your campus community</span>
      <h1>Create Member Account</h1>
      <p class="ef-muted">Public registration creates a Member account. Organizer and Volunteer access is assigned by administrators; Admin access is authorized by the Super Admin.</p>
      <form id="register-form">
        <label for="reg-name">Full Name</label>
        <input type="text" id="reg-name" required minlength="2" />
        <label for="reg-email">Email</label>
        <input type="email" id="reg-email" required autocomplete="email" />
        <label for="reg-pass">Password</label>
        <input type="password" id="reg-pass" required minlength="6" autocomplete="new-password" aria-describedby="reg-pass-help" />
        <p class="ef-field-note" id="reg-pass-help">Use at least 6 characters. When email confirmation is enabled, confirm your address before logging in.</p>
        <button class="button ef-btn-full" type="submit" id="reg-submit">Register</button>
      </form>
      <div id="reg-status"></div>
      <div class="ef-auth-links">
        <a href="#login">Already have an account? Login</a>
      </div>
    </section>
  `;

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('reg-submit');
    const statusEl = document.getElementById('reg-status');
    btn.disabled = true;
    btn.textContent = 'Creating account...';
    const name = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-pass').value;
    try {
      const res = await register({ name, email, password });
      if (res.existingAccount) {
        statusEl.innerHTML = `
          <div class="ef-notice ef-notice-info" role="status">
            <strong>Supabase did not start a new signup for this address.</strong>
            If you already registered, <a href="#login">log in</a> or <a href="#forgot-password">reset your password</a>. Otherwise, try a different address.
          </div>
        `;
        btn.disabled = false;
        btn.textContent = 'Register';
        return;
      }
      if (res.pendingConfirmation) {
        setPendingSignupEmail(res.email);
        statusEl.innerHTML = `
          <div class="ef-notice ef-notice-info" role="status" aria-live="polite">
            <strong>Your signup is waiting for email confirmation.</strong>
            We requested a confirmation link for ${esc(res.email)}. Check your inbox and spam folder. EventFlow cannot verify delivery to your inbox. If it is missing, request another link below. After confirming, log in with this same address.
            <button class="button ef-btn-sm" type="button" id="resend-signup-confirmation">Resend confirmation email</button>
          </div>
        `;
        btn.dataset.requestAccepted = 'true';
        btn.disabled = true;
        btn.textContent = 'Awaiting email confirmation';
        document.getElementById('resend-signup-confirmation').addEventListener('click', async (resendEvent) => {
          await requestSignupConfirmationResend(res.email, resendEvent.currentTarget, statusEl);
        });
        return;
      }
      showToast('Account created and signed in!', 'success');
      location.hash = '#dashboard';
    } catch (err) {
      const message = getSignupErrorMessage(err);
      statusEl.innerHTML = `<div class="ef-notice ef-notice-error">${esc(message)}</div>`;
      showToast(message, 'error', 7000);
      btn.disabled = false;
      btn.textContent = 'Register';
    }
  });

  document.getElementById('register-form').addEventListener('input', () => {
    const btn = document.getElementById('reg-submit');
    if (btn.dataset.requestAccepted !== 'true') return;
    delete btn.dataset.requestAccepted;
    btn.disabled = false;
    btn.textContent = 'Register';
    document.getElementById('reg-status').replaceChildren();
  });
}

async function requestSignupConfirmationResend(email, button, statusEl) {
  button.disabled = true;
  button.textContent = 'Requesting confirmation email...';
  try {
    await resendSignupConfirmation(email);
    statusEl.innerHTML = `
      <div class="ef-notice ef-notice-info" role="status" aria-live="polite">
        <strong>Supabase accepted the resend request for ${esc(email)}.</strong>
        Check your inbox and spam folder. EventFlow cannot verify inbox delivery. If no email arrives, stop retrying and contact the site administrator to check email delivery settings.
      </div>
    `;
  } catch (err) {
    const message = getConfirmationResendErrorMessage(err);
    const notice = document.createElement('div');
    notice.className = 'ef-notice ef-notice-error';
    notice.setAttribute('role', 'alert');
    notice.textContent = message;
    statusEl.append(notice);
    button.disabled = false;
    button.textContent = 'Resend confirmation email';
  }
}

function renderResendConfirmation() {
  setNavForAuth(null);
  const pendingEmail = consumePendingSignupEmail();
  const main = document.getElementById('main-content');
  main.innerHTML = `
    <section class="card ef-auth-card">
      <span class="ef-auth-kicker">Email confirmation</span>
      <h1>Resend confirmation email</h1>
      <p class="ef-muted">Enter the email address used to create your Member account. We will ask Supabase to send another confirmation link.</p>
      <form id="resend-confirmation-form">
        <label for="resend-confirmation-email">Email</label>
        <input type="email" id="resend-confirmation-email" value="${esc(pendingEmail)}" required autocomplete="email" />
        <button class="button ef-btn-full" type="submit" id="resend-confirmation-submit">Resend confirmation email</button>
      </form>
      <div id="resend-confirmation-status" aria-live="polite"></div>
      <p class="ef-field-note">A successful request does not confirm delivery to your inbox. Check spam too. If no email arrives, contact the site administrator; repeated requests may be rate-limited.</p>
      <div class="ef-auth-links"><a href="#login">Back to General Login</a></div>
    </section>
  `;
  document.getElementById('resend-confirmation-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = document.getElementById('resend-confirmation-email').value.trim();
    const button = document.getElementById('resend-confirmation-submit');
    const status = document.getElementById('resend-confirmation-status');
    setPendingSignupEmail(email);
    await requestSignupConfirmationResend(email, button, status);
  });
  refreshIcons();
}

function renderForgotPassword() {
  setNavForAuth(null);
  const main = document.getElementById('main-content');
  main.innerHTML = `
    <section class="card ef-auth-card">
      <h2>Reset Password</h2>
      <p class="ef-muted">Enter your account email and we will send a password reset link.</p>
      <form id="forgot-form">
        <label for="forgot-email">Email</label>
        <input type="email" id="forgot-email" required />
        <button class="button ef-btn-full" type="submit" id="forgot-submit">Send Reset Link</button>
      </form>
      <div id="forgot-status"></div>
      <div class="ef-auth-links">
        <a href="#login">Back to Login</a>
      </div>
    </section>
  `;

  document.getElementById('forgot-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('forgot-submit');
    const statusEl = document.getElementById('forgot-status');
    btn.disabled = true;
    const email = document.getElementById('forgot-email').value.trim();
    try {
      await sendPasswordReset(email);
      statusEl.innerHTML = `<div class="ef-notice ef-notice-info">Password reset instructions sent to ${esc(email)}.</div>`;
      showToast('Reset email sent', 'success');
    } catch (err) {
      statusEl.innerHTML = `<div class="ef-notice ef-notice-error">${esc(err.message)}</div>`;
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

function renderResetPassword() {
  const main = document.getElementById('main-content');
  main.innerHTML = `
    <section class="card ef-auth-card">
      <h2>Set New Password</h2>
      <form id="reset-form">
        <label for="new-pass">New Password</label>
        <input type="password" id="new-pass" required minlength="6" />
        <label for="confirm-pass">Confirm Password</label>
        <input type="password" id="confirm-pass" required minlength="6" />
        <button class="button ef-btn-full" type="submit" id="reset-submit">Update Password</button>
      </form>
    </section>
  `;

  document.getElementById('reset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const p1 = document.getElementById('new-pass').value;
    const p2 = document.getElementById('confirm-pass').value;
    if (p1 !== p2) {
      showToast('Passwords do not match', 'error');
      return;
    }
    try {
      await updatePassword(p1);
      showToast('Password updated! Please login.', 'success');
      location.hash = '#login';
    } catch (err) {
      showToast(`Failed to update password: ${err.message}`, 'error');
    }
  });
}

// -----------------------------------------------------------------------------
// Event Detail + Bookmark, Reminder, Share, Report, Register
// -----------------------------------------------------------------------------
async function renderEventDetail() {
  const user = await restoreSession();
  const validUser = user && !user.pendingConfirmation && !user.profileError ? user : null;
  setNavForAuth(validUser);

  const params = new URLSearchParams(window.location.hash.split('?')[1]);
  const evId = params.get('id');
  const main = document.getElementById('main-content');
  if (!evId) {
    main.innerHTML = '<div class="card"><p>Missing event ID.</p></div>';
    return;
  }
  main.innerHTML = '<div class="card ef-skeleton"></div>';

  try {
    const [ev, regCount, schedules, announcements] = await Promise.all([
      fetchEventById(evId),
      fetchEventRegistrationCount(evId),
      fetchSchedulesForEvent(evId),
      fetchAnnouncementsForEvent(evId),
    ]);

    let existingReg = null;
    let isSaved = false;
    let existingReminder = null;
    if (validUser) {
      const [myRegs, savedList, remList] = await Promise.all([
        fetchRegistrationsByParticipant(validUser.id),
        fetchSavedEvents(validUser.id),
        fetchReminders(validUser.id),
      ]);
      existingReg = myRegs.find((r) => r.event_id === ev.id) || null;
      isSaved = savedList.some((s) => s.event_id === ev.id);
      existingReminder = remList.find((r) => r.event_id === ev.id) || null;
    }

    const deadlinePassed = ev.registration_deadline && new Date(ev.registration_deadline) <= new Date();
    const eventEnded = ev.end_timestamp && new Date(ev.end_timestamp) <= new Date();
    const isFull = ev.capacity !== null && ev.capacity !== undefined && regCount >= ev.capacity;
    const seatProgress = Number(ev.capacity) > 0 ? Math.min(100, Math.round((regCount / Number(ev.capacity)) * 100)) : null;

    let actionHtml = '<a href="#login" class="button">Login to Register</a>';
    let actionHelp = 'Sign in with a Member account to register and receive your QR ticket.';
    if (validUser) {
      if (validUser.role !== 'member') {
        actionHtml = '<span class="ef-badge ef-badge-muted">Event registration is for members.</span>';
        actionHelp = 'This account can browse event details. Registration is available to Member accounts.';
      } else if (existingReg && existingReg.status !== 'cancelled') {
        if (existingReg.status === 'registered') {
          actionHelp = 'Your registration is active. Show your QR ticket at check-in; attendance is recorded when it is scanned.';
          actionHtml = `
            <a href="#qr-pass?id=${esc(existingReg.id)}" class="button"><i data-lucide="qr-code"></i> View QR Ticket</a>
            <button class="button button-danger" id="btn-cancel-reg">Cancel Registration</button>
          `;
        } else if (existingReg.status === 'waitlisted') {
          actionHelp = 'You are on the waitlist. You can leave it here; EventFlow will show your latest status in your dashboard.';
          actionHtml = `
            <span class="ef-badge ef-badge-warning">Waitlisted</span>
            <button class="button button-danger" id="btn-cancel-reg">Leave Waitlist</button>
          `;
        }
      } else if (ev.status !== 'published') {
        actionHtml = `<span class="ef-badge ef-badge-muted">Event is ${esc(ev.status)}</span>`;
        actionHelp = 'Registration will be available if this event is published and its registration window is open.';
      } else if (eventEnded || deadlinePassed) {
        actionHtml = `<button class="button" disabled>Registration Closed</button>`;
        actionHelp = 'The registration deadline has passed or the event has ended.';
      } else if (isFull) {
        actionHelp = 'Capacity is reached. Join the waitlist to record your interest.';
        actionHtml = `<button class="button button-secondary" id="btn-waitlist-event"><i data-lucide="clock"></i> Join Waitlist</button>`;
      } else {
        actionHelp = 'Register to add this event to your dashboard and receive a QR ticket.';
        actionHtml = `<button class="button" id="btn-register-event"><i data-lucide="ticket"></i> ${existingReg?.status === 'cancelled' ? 'Register Again' : 'Register Now'}</button>`;
      }
    }

    const banner = ev.banner_url || PRESET_BANNERS[0].url;

    main.innerHTML = `
      <section class="card ef-detail-hero">
        <div class="ef-detail-banner" style="background-image:url('${esc(banner)}')"></div>
        <div class="ef-between" style="margin-top:1rem;">
          <div>
            <span class="ef-badge">${esc(ev.eventflow_event_categories?.name || 'General')}</span>
            <span class="ef-badge">${esc(ev.status)}</span>
            <h2>${esc(ev.title)}</h2>
          </div>
          <div class="ef-actions">${actionHtml}</div>
        </div>
        <p class="ef-event-action-note"><i data-lucide="info"></i>${esc(actionHelp)}</p>
        ${seatProgress === null ? '' : `<div class="ef-seat-progress" aria-label="${seatProgress}% of event capacity filled"><div class="ef-between"><span>Registration progress</span><strong>${regCount} / ${esc(ev.capacity)} seats</strong></div><div class="ef-progress-track"><span style="width:${seatProgress}%"></span></div></div>`}
        <p>${esc(ev.description || ev.short_description || '')}</p>

        <div class="ef-actions" style="margin:1rem 0;">
          <button class="button button-secondary ef-btn-sm" id="btn-toggle-save">
            <i data-lucide="bookmark"></i> ${isSaved ? 'Saved' : 'Save Event'}
          </button>
          <button class="button button-secondary ef-btn-sm" id="btn-open-reminder">
            <i data-lucide="bell"></i> ${existingReminder ? 'Update Reminder' : 'Set Reminder'}
          </button>
          <button class="button button-secondary ef-btn-sm" id="btn-share-event">
            <i data-lucide="share-2"></i> Share
          </button>
          <button class="button button-danger ef-btn-sm" id="btn-open-report">
            <i data-lucide="flag"></i> Report
          </button>
        </div>

        <div id="event-inline-panel"></div>

        <div class="ef-meta-grid">
          <div><strong>Organizer:</strong> ${esc(ev.eventflow_profiles?.full_name || 'Organizer')}</div>
          <div><strong>Venue:</strong> ${esc(ev.venue || 'TBD')}</div>
          <div><strong>Start:</strong> ${esc(fmtDateTime(ev.start_timestamp))}</div>
          <div><strong>End:</strong> ${esc(fmtDateTime(ev.end_timestamp))}</div>
          <div><strong>Deadline:</strong> ${esc(fmtDateTime(ev.registration_deadline))}</div>
          <div><strong>Seats:</strong> ${regCount} / ${esc(ev.capacity || '∞')}</div>
          <div><strong>Fee:</strong> ${Number(ev.fee) > 0 ? `₹${esc(ev.fee)}` : 'Free'}</div>
          <div><strong>Eligibility:</strong> ${esc(ev.eligibility || 'Open to all')}</div>
        </div>
      </section>

      <div class="ef-grid-2">
        <section class="card">
          <h3><i data-lucide="clock"></i> Event Schedule</h3>
          ${
            schedules.length === 0
              ? '<p class="ef-muted">No schedule sessions added yet.</p>'
              : schedules
                  .map(
                    (s) => `
                <div class="ef-list-item">
                  <strong>${esc(s.title)}</strong>
                  <div class="ef-muted">${esc(fmtDateTime(s.start_timestamp))} – ${esc(fmtDateTime(s.end_timestamp))}</div>
                  <p>${esc(s.description || '')}</p>
                  <small class="ef-muted">Speaker: ${esc(s.speaker || 'TBD')} • Venue: ${esc(s.venue || ev.venue || 'TBD')}</small>
                </div>
              `
                  )
                  .join('')
          }
        </section>

        <section class="card">
          <h3><i data-lucide="megaphone"></i> Event Announcements</h3>
          ${
            announcements.length === 0
              ? '<p class="ef-muted">No announcements for this event yet.</p>'
              : announcements
                  .map(
                    (a) => `
                <div class="ef-list-item">
                  <strong>${esc(a.title)}</strong>
                  <p>${esc(a.body || '')}</p>
                  <small class="ef-muted">Posted ${esc(fmtDateTime(a.published_at))}</small>
                </div>
              `
                  )
                  .join('')
          }
        </section>
      </div>
    `;

    refreshIcons();

    const regBtn = document.getElementById('btn-register-event');
    if (regBtn) {
      regBtn.addEventListener('click', async () => {
        regBtn.disabled = true;
        regBtn.textContent = 'Registering...';
        try {
          const created = await registerForEvent(ev.id, validUser.id);
          showToast('Registered successfully!', 'success');
          location.hash = `#qr-pass?id=${created.id}`;
        } catch (err) {
          showToast(`Registration failed: ${err.message}`, 'error', 5000);
          regBtn.disabled = false;
          regBtn.textContent = 'Register Now';
        }
      });
    }

    const waitlistBtn = document.getElementById('btn-waitlist-event');
    if (waitlistBtn) {
      waitlistBtn.addEventListener('click', async () => {
        waitlistBtn.disabled = true;
        try {
          await registerForEvent(ev.id, validUser.id, { allowWaitlist: true });
          showToast('Added to event waitlist!', 'success');
          renderEventDetail();
        } catch (err) {
          showToast(err.message, 'error');
          waitlistBtn.disabled = false;
        }
      });
    }

    const cancelBtn = document.getElementById('btn-cancel-reg');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', async () => {
        if (!confirm('Are you sure you want to cancel your registration?')) return;
        try {
          await cancelRegistration(existingReg.id);
          showToast('Registration cancelled', 'info');
          renderEventDetail();
        } catch (err) {
          showToast(`Cancel failed: ${err.message}`, 'error');
        }
      });
    }

    document.getElementById('btn-toggle-save').addEventListener('click', async () => {
      if (!validUser) {
        location.hash = '#login';
        return;
      }
      try {
        if (isSaved) {
          await unsaveEvent(ev.id, validUser.id);
          showToast('Removed from saved events', 'info');
        } else {
          await saveEvent(ev.id, validUser.id);
          showToast('Event saved to your bookmarks', 'success');
        }
        renderEventDetail();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('btn-share-event').addEventListener('click', async () => {
      const shareUrl = window.location.href;
      try {
        if (navigator.share) {
          await navigator.share({ title: ev.title, url: shareUrl });
        } else {
          await navigator.clipboard.writeText(shareUrl);
          showToast('Event link copied to clipboard', 'success');
        }
      } catch {
        showToast('Share link: ' + shareUrl, 'info', 4000);
      }
    });

    document.getElementById('btn-open-reminder').addEventListener('click', () => {
      if (!validUser) {
        location.hash = '#login';
        return;
      }
      const panel = document.getElementById('event-inline-panel');
      const defaultRemind = existingReminder?.remind_at
        ? toLocalInput(existingReminder.remind_at)
        : toLocalInput(ev.start_timestamp || new Date(Date.now() + 3600000).toISOString());
      panel.innerHTML = `
        <form id="reminder-form" class="card" style="background:#f8fafc;">
          <h4>Set Personal Reminder</h4>
          <p class="ef-muted">Reminders are saved to your account and surface inside EventFlow when due.</p>
          <label>Remind Me At</label>
          <input type="datetime-local" id="rem-at" required value="${esc(defaultRemind)}" />
          <label>Note (optional)</label>
          <input type="text" id="rem-note" value="${esc(existingReminder?.note || '')}" placeholder="e.g., Bring laptop & student ID" />
          <button class="button ef-btn-sm" type="submit">Save Reminder</button>
        </form>
      `;
      document.getElementById('reminder-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await upsertReminder(
            ev.id,
            validUser.id,
            new Date(document.getElementById('rem-at').value).toISOString(),
            document.getElementById('rem-note').value
          );
          showToast('Reminder saved!', 'success');
          renderEventDetail();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    document.getElementById('btn-open-report').addEventListener('click', () => {
      if (!validUser) {
        location.hash = '#login';
        return;
      }
      const panel = document.getElementById('event-inline-panel');
      panel.innerHTML = `
        <form id="report-form" class="card" style="background:#fef2f2;">
          <h4>Report / Flag Event</h4>
          <label>Reason</label>
          <select id="rep-reason" required>
            <option value="Inaccurate details">Inaccurate details</option>
            <option value="Duplicate event">Duplicate event</option>
            <option value="Inappropriate content">Inappropriate content</option>
            <option value="Spam or misleading">Spam or misleading</option>
          </select>
          <label>Additional Details</label>
          <textarea id="rep-details" rows="2" placeholder="Describe the issue..."></textarea>
          <button class="button button-danger ef-btn-sm" type="submit">Submit Report</button>
        </form>
      `;
      document.getElementById('report-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await reportEvent(
            ev.id,
            validUser.id,
            document.getElementById('rep-reason').value,
            document.getElementById('rep-details').value
          );
          showToast('Report submitted for admin review', 'info');
          panel.innerHTML = '';
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    main.innerHTML = `<div class="card ef-error"><p>Error loading event: ${esc(err.message)}</p></div>`;
  }
}

// -----------------------------------------------------------------------------
// QR Pass
// -----------------------------------------------------------------------------
async function renderQRPass() {
  const auth = await verifyAuthorizedUser();
  if (!auth.ok) {
    showToast(auth.reason, 'warning');
    location.hash = '#login';
    return;
  }
  setNavForAuth(auth.user);

  const params = new URLSearchParams(window.location.hash.split('?')[1]);
  const regId = params.get('id');
  const main = document.getElementById('main-content');
  if (!regId) {
    main.innerHTML = '<div class="card"><p>Missing registration ID.</p></div>';
    return;
  }

  try {
    const reg = await fetchRegistrationById(regId);
    const ev = reg.eventflow_events;
    main.innerHTML = `
      <section class="card ef-qr-card">
        <span class="ef-badge">Official Entry Ticket</span>
        <h2>${esc(ev?.title || 'Event')}</h2>
        <p class="ef-muted">${esc(fmtDateTime(ev?.start_timestamp))} • ${esc(ev?.venue || 'TBD')}</p>
        <p><strong>Attendee:</strong> ${esc(reg.eventflow_profiles?.full_name || auth.user.full_name)}</p>
        <p><strong>Status:</strong> <span class="ef-badge">${esc(reg.status)}</span></p>
        <div class="ef-qr-box"><canvas id="qr-canvas"></canvas></div>
        <p><code>${esc(reg.registration_token)}</code></p>
        <div class="ef-actions" style="justify-content:center;">
          <a href="#dashboard" class="button">Back to Dashboard</a>
        </div>
      </section>
    `;
    const { default: QRCode } = await import('qrcode');
    await QRCode.toCanvas(document.getElementById('qr-canvas'), reg.registration_token, { width: 220 });
  } catch (err) {
    main.innerHTML = `<div class="card ef-error"><p>Could not load QR pass: ${esc(err.message)}</p></div>`;
  }
}

// -----------------------------------------------------------------------------
// Protected Dashboard Shell + 4 Role Modules
// -----------------------------------------------------------------------------
async function renderDashboard() {
  const auth = await verifyAuthorizedUser();
  if (!auth.ok) {
    showToast(auth.reason, 'warning');
    location.hash = '#login';
    return;
  }
  const user = auth.user;
  setNavForAuth(user);

  if (user.role === 'member' || user.role === 'participant') await renderParticipantDashboard(user);
  else if (user.role === 'organizer') await renderOrganizerDashboard(user);
  else if (user.role === 'volunteer') await renderVolunteerDashboard(user);
  else if (user.role === 'admin' || user.role === 'super_admin') await renderAdminDashboard(user);
  else document.getElementById('main-content').innerHTML = `<div class="card"><p>Unknown role: ${esc(user.role)}</p></div>`;
}

function renderDashboardShell({ title, subtitle, navItems, onSelect }) {
  const main = document.getElementById('main-content');
  const [welcomeTitle, welcomeCopy] = roleGuidance(title);
  main.innerHTML = `
    <section class="ef-welcome-card" aria-label="Dashboard guidance">
      <span class="ef-welcome-icon"><i data-lucide="sparkles"></i></span>
      <div><span class="ef-eyebrow">${esc(title)}</span><h1>Welcome, ${esc(subtitle.split(' (')[0])}</h1><p>${esc(welcomeCopy)}</p></div>
      <span class="ef-welcome-title">${esc(welcomeTitle)}</span>
    </section>
    <div class="ef-dashboard-layout">
      <aside class="ef-sidebar card">
        <div class="ef-sidebar-head">
          <h3>${esc(title)}</h3>
          <p class="ef-muted">${esc(subtitle)}</p>
        </div>
        <nav class="ef-sidebar-nav" id="ef-side-nav">
          ${navItems
            .map(
              (item, idx) => `
              <button class="ef-side-btn ${idx === 0 ? 'active' : ''}" data-key="${esc(item.key)}">
                <i data-lucide="${esc(item.icon)}"></i>
                <span>${esc(item.label)}</span>
                ${item.badgeId ? `<span class="ef-badge" id="${esc(item.badgeId)}">0</span>` : ''}
              </button>
            `
            )
            .join('')}
        </nav>
      </aside>
      <section class="ef-dashboard-main" id="ef-dash-panel">
        <div class="card ef-skeleton"></div>
      </section>
    </div>
  `;
  refreshIcons();

  const buttons = main.querySelectorAll('.ef-side-btn');
  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      buttons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      destroyAnalyticsCharts();
      onSelect(btn.dataset.key);
    });
  });

  if (navItems[0]) {
    destroyAnalyticsCharts();
    onSelect(navItems[0].key);
  }
}

// -----------------------------------------------------------------------------
// 1. PARTICIPANT DASHBOARD
// -----------------------------------------------------------------------------
async function renderParticipantDashboard(user) {
  const loadNotifBadge = async () => {
    try {
      const notifs = await fetchNotifications(user.id);
      const unread = notifs.filter((n) => !n.is_read).length;
      const b = document.getElementById('part-notif-badge');
      if (b) b.textContent = String(unread);
    } catch {
      // ignore
    }
  };

  renderDashboardShell({
    title: 'Participant Hub',
    subtitle: `${user.full_name} (${user.email})`,
    navItems: [
      { key: 'overview', label: 'My Overview', icon: 'layout-dashboard' },
      { key: 'upcoming', label: 'Upcoming Registered', icon: 'ticket' },
      { key: 'attended', label: 'Past Attended', icon: 'check-circle' },
      { key: 'calendar', label: 'Personal Calendar', icon: 'calendar' },
      { key: 'saved', label: 'Saved Events', icon: 'bookmark' },
      { key: 'reminders', label: 'Reminders', icon: 'bell' },
      { key: 'certificates', label: 'Certificates', icon: 'award' },
      { key: 'notifications', label: 'Notifications', icon: 'mail', badgeId: 'part-notif-badge' },
      { key: 'profile', label: 'My Profile', icon: 'user' },
    ],
    onSelect: async (key) => {
      const panel = document.getElementById('ef-dash-panel');
      panel.innerHTML = '<div class="card ef-skeleton"></div>';

      if (key === 'overview') {
        try {
          const regs = await fetchRegistrationsByParticipant(user.id);
          const now = new Date();
          const attended = regs.filter((r) => r.eventflow_attendance?.length > 0);
          const active = regs.filter((r) => r.status === 'registered' || r.status === 'waitlisted');
          const upcoming = active.filter((r) => r.eventflow_events?.start_timestamp && new Date(r.eventflow_events.start_timestamp) >= now);
          const past = active.filter((r) => r.eventflow_events?.start_timestamp && new Date(r.eventflow_events.start_timestamp) < now);
          const statusNames = ['registered', 'waitlisted', 'cancelled'];
          const statusValues = statusNames.map((status) => regs.filter((r) => r.status === status).length);
          panel.innerHTML = `
            <div class="ef-stat-grid">
              <article class="card ef-stat-card"><span>Upcoming events</span><strong>${upcoming.length}</strong><small>Registered or waitlisted</small></article>
              <article class="card ef-stat-card"><span>Past events</span><strong>${past.length}</strong><small>In your event history</small></article>
              <article class="card ef-stat-card"><span>Verified check-ins</span><strong>${attended.length}</strong><small>Attendance recorded by the event team</small></article>
            </div>
            <div class="ef-chart-grid">
              ${chartCard('My registration activity', 'Your registrations over a selectable recent window.', 'member-trend', true)}
              ${chartCard('Registration status', 'Your current and past registration records', 'member-status')}
            </div>
            <p class="ef-guidance-note"><i data-lucide="info"></i> Open Upcoming Registered for event details and QR passes. QR passes are available for active registrations.</p>
          `;
          await Promise.all([
            mountWeeklyChart('member-trend', regs),
            mountAnalyticsChart('member-status', { type: 'doughnut', labels: statusNames.map((name) => name.replace(/^./, (c) => c.toUpperCase())), datasets: [{ label: 'Registrations', data: statusValues }] }),
          ]);
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'upcoming' || key === 'attended') {
        try {
          const regs = await fetchRegistrationsByParticipant(user.id);
          const filtered =
            key === 'attended'
              ? regs.filter((r) => r.eventflow_attendance && r.eventflow_attendance.length > 0)
              : regs.filter((r) => !r.eventflow_attendance || r.eventflow_attendance.length === 0);

          if (filtered.length === 0) {
            panel.innerHTML = `
              <div class="card ef-empty-state">
                <i data-lucide="ticket"></i>
                <h3>${key === 'attended' ? 'No Attended Events Yet' : 'No Upcoming Registrations'}</h3>
                <p class="ef-muted">${key === 'attended' ? 'Events appear here after your QR ticket is verified at check-in.' : 'Browse campus events and register to get your QR ticket.'}</p>
                <a href="#" class="button">Browse Events</a>
              </div>
            `;
            refreshIcons();
            return;
          }

          panel.innerHTML = filtered
            .map((r) => {
              const ev = r.eventflow_events;
              const attended = r.eventflow_attendance && r.eventflow_attendance.length > 0;
              return `
                <div class="card ef-between">
                  <div>
                    <h3>${esc(ev?.title || 'Event')}</h3>
                    <p class="ef-muted">${esc(fmtDateTime(ev?.start_timestamp))} • ${esc(ev?.venue || 'TBD')}</p>
                    <p>
                      <span class="ef-badge">${esc(r.status)}</span>
                      ${attended ? `<span class="ef-badge ef-badge-success">Verified Attendance (${esc(fmtDateTime(r.eventflow_attendance[0].timestamp))})</span>` : '<span class="ef-badge ef-badge-muted">Not Checked In</span>'}
                    </p>
                  </div>
                  <div class="ef-actions">
                    <a href="#event?id=${esc(r.event_id)}" class="button button-secondary ef-btn-sm">Details</a>
                    ${
                      r.status === 'registered'
                        ? `<a href="#qr-pass?id=${esc(r.id)}" class="button ef-btn-sm">QR Pass</a>
                           ${!attended ? `<button class="button button-danger ef-btn-sm btn-cancel-reg" data-id="${esc(r.id)}">Cancel</button>` : ''}`
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('');

          panel.querySelectorAll('.btn-cancel-reg').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (!confirm('Cancel this registration?')) return;
              try {
                await cancelRegistration(btn.dataset.id);
                showToast('Registration cancelled', 'info');
                document.querySelector('.ef-side-btn[data-key="upcoming"]').click();
              } catch (err) {
                showToast(err.message, 'error');
              }
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'calendar') {
        try {
          const [regs, rems] = await Promise.all([
            fetchRegistrationsByParticipant(user.id),
            fetchReminders(user.id),
          ]);
          const items = [
            ...regs
              .filter((r) => r.status !== 'cancelled' && r.eventflow_events?.start_timestamp)
              .map((r) => ({
                date: r.eventflow_events.start_timestamp,
                title: r.eventflow_events.title,
                kind: r.status === 'waitlisted' ? 'Waitlisted Event' : 'Registered Event',
                eventId: r.event_id,
              })),
            ...rems.map((r) => ({
              date: r.remind_at,
              title: `Reminder: ${r.eventflow_events?.title || 'Event'}`,
              kind: 'Personal Reminder',
              eventId: r.event_id,
            })),
          ].sort((a, b) => new Date(a.date) - new Date(b.date));

          if (items.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>Your Calendar is Empty</h3><p class="ef-muted">Register for events or set reminders to see them on your timeline.</p></div>';
          } else {
            panel.innerHTML = `
              <div class="card">
                <h3>Personal Event Calendar</h3>
                ${items
                  .map(
                    (it) => `<div class="ef-list-item ef-between">
                      <div>
                        <span class="ef-badge">${esc(it.kind)}</span>
                        <strong>${esc(it.title)}</strong>
                        <div class="ef-muted">${esc(fmtDateTime(it.date))}</div>
                      </div>
                      <a href="#event?id=${esc(it.eventId)}" class="button ef-btn-sm">Open</a>
                    </div>`
                  )
                  .join('')}
              </div>
            `;
          }
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'saved') {
        try {
          const saved = await fetchSavedEvents(user.id);
          if (saved.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Saved Events</h3><p class="ef-muted">Bookmark events to find them quickly later.</p><a href="#" class="button">Explore Events</a></div>';
            return;
          }
          panel.innerHTML = saved
            .map(
              (s) => `
              <div class="card ef-between">
                <div>
                  <span class="ef-badge">${esc(s.eventflow_events?.eventflow_event_categories?.name || 'General')}</span>
                  <h3>${esc(s.eventflow_events?.title || 'Event')}</h3>
                  <p class="ef-muted">${esc(fmtDateTime(s.eventflow_events?.start_timestamp))} • ${esc(s.eventflow_events?.venue || 'TBD')}</p>
                </div>
                <div class="ef-actions">
                  <a href="#event?id=${esc(s.event_id)}" class="button ef-btn-sm">Open Event</a>
                  <button class="button button-secondary ef-btn-sm btn-unsave" data-ev="${esc(s.event_id)}">Remove</button>
                </div>
              </div>
            `
            )
            .join('');
          panel.querySelectorAll('.btn-unsave').forEach((btn) => {
            btn.addEventListener('click', async () => {
              await unsaveEvent(btn.dataset.ev, user.id);
              showToast('Bookmark removed', 'info');
              document.querySelector('.ef-side-btn[data-key="saved"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'reminders') {
        try {
          const rems = await fetchReminders(user.id);
          if (rems.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Reminders Set</h3><p class="ef-muted">Open any event and click "Set Reminder" to add one.</p></div>';
            return;
          }
          panel.innerHTML = rems
            .map(
              (r) => `
              <div class="card ef-between">
                <div>
                  <h3>${esc(r.eventflow_events?.title || 'Event')}</h3>
                  <p class="ef-muted">Remind at: ${esc(fmtDateTime(r.remind_at))}</p>
                  ${r.note ? `<p>${esc(r.note)}</p>` : ''}
                </div>
                <div class="ef-actions">
                  <a href="#event?id=${esc(r.event_id)}" class="button ef-btn-sm">View</a>
                  <button class="button button-danger ef-btn-sm btn-del-rem" data-id="${esc(r.id)}">Delete</button>
                </div>
              </div>
            `
            )
            .join('');
          panel.querySelectorAll('.btn-del-rem').forEach((btn) => {
            btn.addEventListener('click', async () => {
              await deleteReminder(btn.dataset.id);
              showToast('Reminder deleted', 'info');
              document.querySelector('.ef-side-btn[data-key="reminders"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'certificates') {
        try {
          const certs = await fetchCertificates(user.id);
          if (certs.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Certificates Yet</h3><p class="ef-muted">Certificates issued by organizers will appear here.</p></div>';
            return;
          }
          panel.innerHTML = certs
            .map((c) => {
              const ev = c.eventflow_event_registrations?.eventflow_events;
              const code = c.certificate_url || `CERT-${c.id.slice(0, 8).toUpperCase()}`;
              return `
                <div class="card ef-between">
                  <div>
                    <h3>${esc(ev?.title || 'Event')}</h3>
                    <p class="ef-muted">Issued ${esc(fmtDate(c.issued_at))} • Code: <code>${esc(code)}</code></p>
                  </div>
                  <button class="button ef-btn-sm btn-dl-cert" data-title="${esc(ev?.title || 'Event')}" data-name="${esc(user.full_name)}" data-date="${esc(fmtDate(c.issued_at))}" data-code="${esc(code)}">Download</button>
                </div>
              `;
            })
            .join('');
          panel.querySelectorAll('.btn-dl-cert').forEach((btn) => {
            btn.addEventListener('click', () => {
              downloadCertificateHtml({
                participantName: btn.dataset.name,
                eventTitle: btn.dataset.title,
                issuedDate: btn.dataset.date,
                code: btn.dataset.code,
              });
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'notifications') {
        try {
          const notifs = await fetchNotifications(user.id);
          if (notifs.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Notifications</h3><p class="ef-muted">You are all caught up.</p></div>';
            return;
          }
          panel.innerHTML = notifs
            .map(
              (n) => `
              <div class="card ef-between ${n.is_read ? 'ef-muted' : ''}">
                <div>
                  <strong>${esc(n.title)}</strong>
                  <p>${esc(n.body || '')}</p>
                  <small>${esc(fmtDateTime(n.created_at))}</small>
                </div>
                ${n.is_read ? '<span class="ef-badge ef-badge-muted">Read</span>' : `<button class="button ef-btn-sm btn-read-notif" data-id="${esc(n.id)}">Mark Read</button>`}
              </div>
            `
            )
            .join('');
          panel.querySelectorAll('.btn-read-notif').forEach((btn) => {
            btn.addEventListener('click', async () => {
              await markNotificationRead(btn.dataset.id);
              await loadNotifBadge();
              document.querySelector('.ef-side-btn[data-key="notifications"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'profile') {
        panel.innerHTML = `
          <div class="card">
            <h3>Manage Profile</h3>
            <form id="profile-form">
              <label>Email</label>
              <input type="email" value="${esc(user.email)}" disabled />
              <label>Role</label>
              <input type="text" value="${esc(user.role)}" disabled />
              <label>Full Name</label>
              <input type="text" id="prof-name" value="${esc(user.full_name)}" required minlength="2" />
              <button class="button" type="submit">Save Profile</button>
            </form>
          </div>
        `;
        document.getElementById('profile-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const updated = await updateOwnProfile(user.id, document.getElementById('prof-name').value);
            user.full_name = updated.full_name;
            setCachedUser(user);
            showToast('Profile updated!', 'success');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
      refreshIcons();
    },
  });

  loadNotifBadge();
}

function downloadCertificateHtml({ participantName, eventTitle, issuedDate, code }) {
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Certificate - ${eventTitle}</title>
<style>body{font-family:Georgia,serif;text-align:center;padding:60px;background:#f5f0e8;}
.cert{max-width:750px;margin:auto;background:#fffdf9;border:8px double #8f3041;padding:48px;border-radius:12px;}
h1{color:#572530;margin-bottom:8px;} .name{font-size:28px;font-weight:bold;margin:20px 0;color:#302723;}
.code{margin-top:32px;font-family:monospace;color:#786b63;}</style></head>
<body><div class="cert"><h1>Certificate of Participation</h1><p>This certifies that</p>
<div class="name">${participantName}</div><p>has successfully participated in</p>
<h2>${eventTitle}</h2><p>Issued on ${issuedDate}</p>
<div class="code">Verification Code: ${code}</div></div></body></html>`;
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${code}.html`;
  a.click();
  URL.revokeObjectURL(url);
}

// -----------------------------------------------------------------------------
// 2. ORGANIZER DASHBOARD & EVENT WORKSPACE
// -----------------------------------------------------------------------------
async function renderOrganizerDashboard(user) {
  renderDashboardShell({
    title: 'Organizer Studio',
    subtitle: user.full_name,
    navItems: [
      { key: 'events', label: 'My Events', icon: 'calendar' },
      { key: 'create', label: 'Create Event', icon: 'plus-circle' },
      { key: 'analytics', label: 'Event Analytics', icon: 'bar-chart-2' },
    ],
    onSelect: async (key) => {
      const panel = document.getElementById('ef-dash-panel');
      if (key === 'create') {
        location.hash = '#create-event';
        return;
      }
      panel.innerHTML = '<div class="card ef-skeleton"></div>';
      if (key === 'events') {
        try {
          const events = await fetchOrganizerEvents(user.id);
          if (events.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Events Yet</h3><p class="ef-muted">Create your first campus event to manage registrations, schedules, and volunteers.</p><a href="#create-event" class="button">+ Create Event</a></div>';
            return;
          }
          const counts = await Promise.all(events.map((e) => fetchEventRegistrationCount(e.id).catch(() => 0)));
          panel.innerHTML = events
            .map(
              (e, idx) => `
              <div class="card ef-between">
                <div>
                  <span class="ef-badge">${esc(e.status)}</span>
                  <span class="ef-badge">${esc(e.eventflow_event_categories?.name || 'General')}</span>
                  <h3>${esc(e.title)}</h3>
                  <p class="ef-muted">${esc(fmtDateTime(e.start_timestamp))} • ${esc(e.venue || 'TBD')} • Registered: ${counts[idx]} / ${esc(e.capacity || '∞')}</p>
                </div>
                <div class="ef-actions">
                  <a href="#manage-event?id=${esc(e.id)}" class="button ef-btn-sm">Manage</a>
                  ${e.status === 'draft' ? `<button class="button ef-btn-sm btn-pub-ev" data-id="${esc(e.id)}">Publish</button>` : ''}
                  <button class="button button-danger ef-btn-sm btn-del-ev" data-id="${esc(e.id)}">Delete</button>
                </div>
              </div>
            `
            )
            .join('');
          panel.querySelectorAll('.btn-pub-ev').forEach((btn) => {
            btn.addEventListener('click', async () => {
              await updateEvent(btn.dataset.id, { status: 'published' });
              showToast('Event published!', 'success');
              document.querySelector('.ef-side-btn[data-key="events"]').click();
            });
          });
          panel.querySelectorAll('.btn-del-ev').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (!confirm('Delete this event?')) return;
              await deleteEvent(btn.dataset.id);
              showToast('Event deleted', 'info');
              document.querySelector('.ef-side-btn[data-key="events"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'analytics') {
        panel.innerHTML = `
          <div class="ef-chart-grid">
            ${chartCard('Registrations and capacity', 'Registration counts are compared with each event’s configured capacity.', 'org-registrations')}
            ${chartCard('Verified attendance', 'Attendance recorded for your assigned events, compared with registrations.', 'org-attendance')}
            ${chartCard('Volunteer task progress', 'Task statuses across your events.', 'org-volunteer-tasks')}
            ${chartCard('Event categories', 'Distribution of your events by assigned category.', 'org-category')}
          </div>
          <div class="card" id="org-att-summary">Loading attendance activity…</div>
        `;
        refreshIcons();
        try {
          const events = await fetchOrganizerEvents(user.id);
          const counts = await Promise.all(events.map((e) => fetchEventRegistrationCount(e.id)));
          const att = await fetchAttendanceForOrganizerEvents(user.id);
          const eventLabels = events.map((e) => e.title);
          const attendanceCounts = events.map((event) => att.filter((row) => row.eventflow_event_registrations?.event_id === event.id).length);
          const tasks = await loadTasksForEvents(events, fetchOrganizerTasks);
          const taskStatuses = ['pending', 'in_progress', 'completed'];
          const categoryCounts = new Map();
          events.forEach((event) => {
            const name = event.eventflow_event_categories?.name || 'Uncategorized';
            categoryCounts.set(name, (categoryCounts.get(name) || 0) + 1);
          });
          await Promise.all([
            mountAnalyticsChart('org-registrations', { labels: eventLabels, datasets: [
              { label: 'Registrations', data: counts },
              { label: 'Capacity', data: events.map((e) => e.capacity == null ? null : Number(e.capacity)), backgroundColor: '#c6b7a7', borderColor: '#c6b7a7' },
            ] }),
            mountAnalyticsChart('org-attendance', { labels: eventLabels, datasets: [
              { label: 'Registrations', data: counts },
              { label: 'Verified attendance', data: attendanceCounts, backgroundColor: '#c18483', borderColor: '#c18483' },
            ] }),
            mountAnalyticsChart('org-volunteer-tasks', { type: 'doughnut', labels: taskStatuses.map((s) => s.replace('_', ' ')), datasets: [{ label: 'Tasks', data: taskStatuses.map((status) => tasks.filter((task) => task.status === status).length) }] }),
            mountAnalyticsChart('org-category', { type: 'doughnut', labels: [...categoryCounts.keys()], datasets: [{ label: 'Events', data: [...categoryCounts.values()] }] }),
          ]);
          document.getElementById('org-att-summary').innerHTML = `
            <h3>Recent Verified Attendance (${att.length})</h3>
            ${
              att.length === 0
                ? '<p class="ef-muted">No attendance records yet.</p>'
                : att
                    .slice(0, 15)
                    .map(
                      (a) => `<div class="ef-list-item"><strong>${esc(a.eventflow_event_registrations?.eventflow_profiles?.full_name || 'Participant')}</strong> — ${esc(a.eventflow_event_registrations?.eventflow_events?.title || '')} <small class="ef-muted">(${esc(fmtDateTime(a.timestamp))})</small></div>`
                    )
                    .join('')
            }
          `;
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      }
    },
  });
}

async function renderCreateEvent() {
  const auth = await verifyAuthorizedUser(['organizer', 'admin', 'super_admin']);
  if (!auth.ok) {
    showToast(auth.reason, 'error');
    location.hash = '#dashboard';
    return;
  }
  setNavForAuth(auth.user);

  const main = document.getElementById('main-content');
  main.innerHTML = `
    <section class="card">
      <h2>Create New Event</h2>
      <form id="event-form">
        <label>Title</label>
        <input type="text" id="ev-title" required />
        <label>Short Description</label>
        <input type="text" id="ev-short" required />
        <label>Full Description</label>
        <textarea id="ev-desc" rows="4"></textarea>
        <div class="ef-grid-2">
          <div>
            <label>Category</label>
            <select id="ev-category" required></select>
          </div>
          <div>
            <label>Venue</label>
            <input type="text" id="ev-venue" required />
          </div>
        </div>
        <div class="ef-grid-2">
          <div>
            <label>Preset Banner Image</label>
            <select id="ev-banner-preset">
              ${PRESET_BANNERS.map((b) => `<option value="${esc(b.url)}">${esc(b.label)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label>Or Custom Banner Image URL</label>
            <input type="url" id="ev-banner-url" placeholder="https://..." value="${esc(PRESET_BANNERS[0].url)}" />
          </div>
        </div>
        <div class="ef-grid-2">
          <div>
            <label>Start Date & Time</label>
            <input type="datetime-local" id="ev-start" required />
          </div>
          <div>
            <label>End Date & Time</label>
            <input type="datetime-local" id="ev-end" required />
          </div>
        </div>
        <div class="ef-grid-3">
          <div>
            <label>Registration Deadline</label>
            <input type="datetime-local" id="ev-deadline" />
          </div>
          <div>
            <label>Capacity</label>
            <input type="number" id="ev-capacity" required min="1" value="100" />
          </div>
          <div>
            <label>Fee (₹)</label>
            <input type="number" id="ev-fee" min="0" step="0.01" value="0" />
          </div>
        </div>
        <label>Eligibility</label>
        <input type="text" id="ev-eligibility" placeholder="e.g., Open to all students" />
        <div class="ef-grid-2">
          <div>
            <label>Initial Status</label>
            <select id="ev-status">
              <option value="published">Published</option>
              <option value="draft">Draft</option>
            </select>
          </div>
          <div>
            <label>Featured on Homepage</label>
            <select id="ev-featured">
              <option value="false">Standard</option>
              <option value="true">Featured</option>
            </select>
          </div>
        </div>
        ${
          auth.user.role === 'admin' || auth.user.role === 'super_admin'
            ? `<label>Assign Event Owner (Organizer / Admin)</label>
               <select id="ev-owner"><option value="${esc(auth.user.id)}">Me (${esc(auth.user.full_name)})</option></select>`
            : ''
        }
        <div class="ef-actions">
          <button class="button" type="submit" id="ev-submit">Create Event</button>
          <a href="#dashboard" class="button button-secondary">Cancel</a>
        </div>
      </form>
    </section>
  `;

  document.getElementById('ev-banner-preset').addEventListener('change', (e) => {
    document.getElementById('ev-banner-url').value = e.target.value;
  });

  if (auth.user.role === 'admin' || auth.user.role === 'super_admin') {
    fetchAllProfilesAdmin()
      .then((profiles) => {
        const ownerSel = document.getElementById('ev-owner');
        if (!ownerSel) return;
        profiles
          .filter((p) => (p.role === 'organizer' || p.role === 'admin') && p.id !== auth.user.id)
          .forEach((p) => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = `${p.full_name || p.id} (${p.role})`;
            ownerSel.appendChild(opt);
          });
      })
      .catch(() => {});
  }

  try {
    const cats = await fetchCategories();
    const sel = document.getElementById('ev-category');
    cats.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      sel.appendChild(opt);
    });
  } catch (err) {
    showToast(`Failed to load categories: ${err.message}`, 'error');
  }

  document.getElementById('event-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('ev-submit');
    btn.disabled = true;
    try {
      const ownerEl = document.getElementById('ev-owner');
      const payload = {
        organizer_id: ownerEl ? ownerEl.value : auth.user.id,
        title: document.getElementById('ev-title').value.trim(),
        short_description: document.getElementById('ev-short').value.trim(),
        description: document.getElementById('ev-desc').value.trim(),
        category_id: document.getElementById('ev-category').value,
        banner_url: document.getElementById('ev-banner-url').value.trim() || null,
        venue: document.getElementById('ev-venue').value.trim(),
        start_timestamp: new Date(document.getElementById('ev-start').value).toISOString(),
        end_timestamp: new Date(document.getElementById('ev-end').value).toISOString(),
        registration_deadline: document.getElementById('ev-deadline').value
          ? new Date(document.getElementById('ev-deadline').value).toISOString()
          : null,
        capacity: parseInt(document.getElementById('ev-capacity').value, 10),
        fee: parseFloat(document.getElementById('ev-fee').value || '0'),
        eligibility: document.getElementById('ev-eligibility').value.trim() || null,
        status: document.getElementById('ev-status').value,
        is_featured: document.getElementById('ev-featured').value === 'true',
      };
      const created = await createEvent(payload);
      showToast('Event created!', 'success');
      location.hash = `#manage-event?id=${created.id}`;
    } catch (err) {
      showToast(`Failed to create event: ${err.message}`, 'error', 5000);
      btn.disabled = false;
    }
  });
}

async function renderManageEvent() {
  const auth = await verifyAuthorizedUser(['organizer', 'admin', 'super_admin']);
  if (!auth.ok) {
    showToast(auth.reason, 'error');
    location.hash = '#dashboard';
    return;
  }
  setNavForAuth(auth.user);

  const params = new URLSearchParams(window.location.hash.split('?')[1]);
  const eventId = params.get('id');
  const main = document.getElementById('main-content');
  if (!eventId) {
    main.innerHTML = '<div class="card"><p>Missing event ID.</p></div>';
    return;
  }

  try {
    const [ev, regs, schedules, tasks, volunteers, announcements] = await Promise.all([
      fetchEventById(eventId),
      fetchEventRegistrations(eventId),
      fetchSchedulesForEvent(eventId),
      fetchOrganizerTasks(eventId),
      fetchVolunteerProfiles(),
      fetchAnnouncementsForEvent(eventId),
    ]);

    main.innerHTML = `
      <section class="card ef-between">
        <div>
          <h2>Manage: ${esc(ev.title)}</h2>
          <p class="ef-muted">Status: <span class="ef-badge">${esc(ev.status)}</span> • Registered: ${regs.filter((r) => r.status === 'registered').length} / ${esc(ev.capacity)}</p>
        </div>
        <div class="ef-actions">
          <a href="#event?id=${esc(ev.id)}" class="button button-secondary">Public View</a>
          <a href="#dashboard" class="button">Back to Dashboard</a>
        </div>
      </section>

      <section class="card">
        <h3>Edit Event Details</h3>
        <form id="edit-ev-form" class="ef-grid-3">
          <div>
            <label>Title</label>
            <input type="text" id="edit-ev-title" value="${esc(ev.title)}" required />
          </div>
          <div>
            <label>Short Description</label>
            <input type="text" id="edit-ev-short" value="${esc(ev.short_description || '')}" />
          </div>
          <div>
            <label>Status</label>
            <select id="edit-ev-status">
              ${['draft', 'pending', 'published', 'completed', 'cancelled']
                .map((s) => `<option value="${s}" ${ev.status === s ? 'selected' : ''}>${s}</option>`)
                .join('')}
            </select>
          </div>
          <div>
            <label>Start Time</label>
            <input type="datetime-local" id="edit-ev-start" value="${esc(toLocalInput(ev.start_timestamp))}" />
          </div>
          <div>
            <label>End Time</label>
            <input type="datetime-local" id="edit-ev-end" value="${esc(toLocalInput(ev.end_timestamp))}" />
          </div>
          <div>
            <label>Registration Deadline</label>
            <input type="datetime-local" id="edit-ev-deadline" value="${esc(toLocalInput(ev.registration_deadline))}" />
          </div>
          <div>
            <label>Capacity</label>
            <input type="number" id="edit-ev-cap" min="1" value="${esc(ev.capacity || 100)}" />
          </div>
          <div>
            <label>Fee (₹)</label>
            <input type="number" id="edit-ev-fee" min="0" step="0.01" value="${esc(ev.fee ?? 0)}" />
          </div>
          <div>
            <label>Venue</label>
            <input type="text" id="edit-ev-venue" value="${esc(ev.venue || '')}" />
          </div>
          <div>
            <label>Banner URL</label>
            <input type="url" id="edit-ev-banner" value="${esc(ev.banner_url || '')}" />
          </div>
          <div>
            <label>Featured</label>
            <select id="edit-ev-featured">
              <option value="false" ${!ev.is_featured ? 'selected' : ''}>Standard</option>
              <option value="true" ${ev.is_featured ? 'selected' : ''}>Featured on Homepage</option>
            </select>
          </div>
          <div style="display:flex;align-items:flex-end;margin-bottom:0.85rem;">
            <button class="button ef-btn-full" type="submit">Save Changes</button>
          </div>
        </form>
      </section>

      <section class="card">
        <h3>Registered Participants (${regs.length})</h3>
        ${
          regs.length === 0
            ? '<p class="ef-muted">No registrations yet.</p>'
            : `<table class="ef-table">
                <thead><tr><th>Name</th><th>Status</th><th>Token</th><th>Attendance</th><th>Certificate</th></tr></thead>
                <tbody>
                  ${regs
                    .map((r) => {
                      const att = r.eventflow_attendance && r.eventflow_attendance.length > 0;
                      const cert = r.eventflow_certificates && r.eventflow_certificates.length > 0;
                      return `<tr>
                        <td>${esc(r.eventflow_profiles?.full_name || 'Participant')}</td>
                        <td><span class="ef-badge">${esc(r.status)}</span></td>
                        <td><code>${esc(r.registration_token)}</code></td>
                        <td>${att ? 'Checked In' : 'Pending'}</td>
                        <td>${
                          cert
                            ? '<span class="ef-badge ef-badge-success">Issued</span>'
                          : r.status === 'registered' && att
                            ? `<button class="button ef-btn-sm btn-issue-cert" data-reg="${esc(r.id)}" data-part="${esc(r.participant_id)}">Issue Certificate</button>`
                            : '—'
                        }</td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>`
        }
      </section>

      <section class="card">
        <h3>QR Attendance Verification</h3>
        <div class="ef-filters">
          <input type="text" id="org-token-input" placeholder="Paste registration token (EF-...)" />
          <button class="button" id="btn-org-verify-token">Verify Token</button>
          <button class="button button-secondary" id="btn-org-scan-cam">Start Camera Scanner</button>
        </div>
        <div id="org-qr-reader" style="max-width:360px;margin-top:1rem;"></div>
      </section>

      <section class="card">
        <h3>Event Schedules</h3>
        <form id="sched-form" class="ef-grid-3">
          <input type="text" id="sched-title" placeholder="Session title" required />
          <input type="datetime-local" id="sched-start" required value="${esc(toLocalInput(ev.start_timestamp))}" />
          <input type="datetime-local" id="sched-end" required value="${esc(toLocalInput(ev.end_timestamp))}" />
          <input type="text" id="sched-speaker" placeholder="Speaker" />
          <input type="text" id="sched-venue" placeholder="Room / Venue" />
          <button class="button" type="submit">Add Session</button>
        </form>
        <div style="margin-top:1rem;">
          ${schedules
            .map(
              (s) => `<div class="ef-list-item ef-between">
                <div><strong>${esc(s.title)}</strong> (${esc(fmtDateTime(s.start_timestamp))}) — ${esc(s.speaker || 'TBD')}</div>
                <button class="button button-danger ef-btn-sm btn-del-sched" data-id="${esc(s.id)}">Remove</button>
              </div>`
            )
            .join('')}
        </div>
      </section>

      <section class="card">
        <h3>Assign Volunteers & Tasks</h3>
        ${
          volunteers.length === 0
            ? '<p class="ef-muted">No users with the "volunteer" role exist yet. An Admin can assign the Volunteer role.</p>'
            : `<form id="task-form" class="ef-grid-2">
                <select id="task-vol" required>
                  ${volunteers.map((v) => `<option value="${esc(v.id)}">${esc(v.full_name || v.id)}</option>`).join('')}
                </select>
                <input type="text" id="task-title" placeholder="Task title" required />
                <input type="text" id="task-desc" placeholder="Task description" />
                <input type="datetime-local" id="task-deadline" />
                <button class="button" type="submit">Assign Task</button>
              </form>`
        }
        <div style="margin-top:1rem;">
          ${tasks
            .map(
              (t) => `<div class="ef-list-item">
                <strong>${esc(t.title)}</strong> — Volunteer: ${esc(t.eventflow_volunteers?.eventflow_profiles?.full_name || 'Assigned')}
                <span class="ef-badge">${esc(t.status)}</span>
              </div>`
            )
            .join('')}
        </div>
      </section>

      <section class="card">
        <h3>Announcements</h3>
        <form id="ann-form">
          <input type="text" id="ann-title" placeholder="Announcement title" required />
          <textarea id="ann-body" rows="2" placeholder="Message to participants..." required></textarea>
          <button class="button" type="submit">Publish Announcement</button>
        </form>
        <div style="margin-top:1rem;">
          ${announcements
            .map(
              (a) => `<div class="ef-list-item ef-between">
                <div><strong>${esc(a.title)}</strong><p>${esc(a.body || '')}</p></div>
                <button class="button button-danger ef-btn-sm btn-del-ann" data-id="${esc(a.id)}">Delete</button>
              </div>`
            )
            .join('')}
        </div>
      </section>
    `;

    document.getElementById('edit-ev-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const newStatus = document.getElementById('edit-ev-status').value;
      const newVenue = document.getElementById('edit-ev-venue').value.trim();
      const newTitle = document.getElementById('edit-ev-title').value.trim();
      try {
        await updateEvent(eventId, {
          title: newTitle,
          short_description: document.getElementById('edit-ev-short').value.trim(),
          status: newStatus,
          start_timestamp: document.getElementById('edit-ev-start').value
            ? new Date(document.getElementById('edit-ev-start').value).toISOString()
            : null,
          end_timestamp: document.getElementById('edit-ev-end').value
            ? new Date(document.getElementById('edit-ev-end').value).toISOString()
            : null,
          registration_deadline: document.getElementById('edit-ev-deadline').value
            ? new Date(document.getElementById('edit-ev-deadline').value).toISOString()
            : null,
          capacity: parseInt(document.getElementById('edit-ev-cap').value, 10),
          fee: parseFloat(document.getElementById('edit-ev-fee').value || '0'),
          venue: newVenue,
          banner_url: document.getElementById('edit-ev-banner').value.trim() || null,
          is_featured: document.getElementById('edit-ev-featured').value === 'true',
        });
        if (newStatus === 'cancelled' && ev.status !== 'cancelled') {
          await notifyEventParticipants(
            eventId,
            `Event Cancelled: ${newTitle}`,
            `${newTitle} has been cancelled by the organizer/administrator.`
          );
        } else if (newVenue !== (ev.venue || '')) {
          await notifyEventParticipants(
            eventId,
            `Event Updated: ${newTitle}`,
            `Venue updated to ${newVenue || 'TBD'}. Check event details for the latest schedule.`
          );
        }
        showToast('Event updated', 'success');
        renderManageEvent();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    main.querySelectorAll('.btn-issue-cert').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await issueCertificate(btn.dataset.reg, btn.dataset.part, ev.title);
          showToast('Certificate issued!', 'success');
          renderManageEvent();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    document.getElementById('btn-org-verify-token').addEventListener('click', async () => {
      const token = document.getElementById('org-token-input').value.trim();
      if (!token) return;
      try {
        const res = await verifyAttendanceByToken(token);
        showToast(`Verified: ${res.registration.eventflow_profiles?.full_name || 'Participant'}`, 'success');
        renderManageEvent();
      } catch (err) {
        showToast(err.message, 'error', 5000);
      }
    });

    document.getElementById('btn-org-scan-cam').addEventListener('click', () => {
      startCameraScanner('org-qr-reader', async (decodedText) => {
        try {
          const res = await verifyAttendanceByToken(decodedText);
          showToast(`Checked in: ${res.registration.eventflow_profiles?.full_name || 'Participant'}`, 'success');
          renderManageEvent();
        } catch (err) {
          showToast(err.message, 'error', 5000);
        }
      });
    });

    document.getElementById('sched-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await createSchedule({
          event_id: eventId,
          title: document.getElementById('sched-title').value.trim(),
          start_timestamp: new Date(document.getElementById('sched-start').value).toISOString(),
          end_timestamp: new Date(document.getElementById('sched-end').value).toISOString(),
          speaker: document.getElementById('sched-speaker').value.trim(),
          venue: document.getElementById('sched-venue').value.trim(),
        });
        showToast('Schedule added', 'success');
        renderManageEvent();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    main.querySelectorAll('.btn-del-sched').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await deleteSchedule(btn.dataset.id);
        renderManageEvent();
      });
    });

    const taskForm = document.getElementById('task-form');
    if (taskForm) {
      taskForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await assignVolunteerTask({
            eventId,
            volunteerProfileId: document.getElementById('task-vol').value,
            title: document.getElementById('task-title').value.trim(),
            description: document.getElementById('task-desc').value.trim(),
            deadline: document.getElementById('task-deadline').value
              ? new Date(document.getElementById('task-deadline').value).toISOString()
              : null,
          });
          showToast('Volunteer task assigned', 'success');
          renderManageEvent();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    document.getElementById('ann-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await createAnnouncement(
          eventId,
          auth.user.id,
          document.getElementById('ann-title').value.trim(),
          document.getElementById('ann-body').value.trim()
        );
        showToast('Announcement published', 'success');
        renderManageEvent();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    main.querySelectorAll('.btn-del-ann').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await deleteAnnouncement(btn.dataset.id);
        renderManageEvent();
      });
    });
  } catch (err) {
    main.innerHTML = `<div class="card ef-error"><p>Error loading event workspace: ${esc(err.message)}</p></div>`;
  }
}

async function startCameraScanner(elementId, onDecode) {
  await stopQrScanner();
  try {
    const { Html5Qrcode } = await import('html5-qrcode');
    activeQrScanner = new Html5Qrcode(elementId);
    await activeQrScanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 220, height: 220 } },
      async (decodedText) => {
        await stopQrScanner();
        onDecode(decodedText);
      },
      () => {}
    );
  } catch (err) {
    showToast(`Camera scanner unavailable: ${err.message || err}. Use manual token input.`, 'warning', 5000);
  }
}

// -----------------------------------------------------------------------------
// 3. VOLUNTEER DASHBOARD
// -----------------------------------------------------------------------------
async function renderVolunteerDashboard(user) {
  renderDashboardShell({
    title: 'Volunteer Portal',
    subtitle: user.full_name,
    navItems: [
      { key: 'overview', label: 'My Overview', icon: 'layout-dashboard' },
      { key: 'events', label: 'Assigned Events', icon: 'calendar' },
      { key: 'tasks', label: 'Assigned Tasks', icon: 'clipboard-list' },
      { key: 'scanner', label: 'QR Check-In', icon: 'qr-code' },
      { key: 'history', label: 'Verification History', icon: 'history' },
      { key: 'notifications', label: 'Notifications', icon: 'mail' },
    ],
    onSelect: async (key) => {
      const panel = document.getElementById('ef-dash-panel');
      panel.innerHTML = '<div class="card ef-skeleton"></div>';

      if (key === 'overview') {
        try {
          const [tasks, activity] = await Promise.all([
            fetchVolunteerTasks(user.id),
            fetchVolunteerAttendanceActivity(user.id),
          ]);
          const statuses = ['pending', 'in_progress', 'completed'];
          const completed = tasks.filter((task) => task.status === 'completed').length;
          const trend = weeklyActivity(activity, 'timestamp');
          panel.innerHTML = `
            <div class="ef-stat-grid">
              <article class="card ef-stat-card"><span>Assigned tasks</span><strong>${tasks.length}</strong><small>Across your assigned events</small></article>
              <article class="card ef-stat-card"><span>Completed</span><strong>${completed}</strong><small>${tasks.length ? `${Math.round((completed / tasks.length) * 100)}% of assigned tasks` : 'No tasks assigned yet'}</small></article>
              <article class="card ef-stat-card"><span>Check-ins verified</span><strong>${activity.length}</strong><small>Recorded by your volunteer account</small></article>
            </div>
            <div class="ef-chart-grid">
              ${chartCard('Task status', 'Current progress for tasks assigned to you.', 'vol-task-status-chart')}
              ${chartCard('Check-in activity', 'Your verified check-ins by week · recent 8 weeks.', 'vol-checkin-trend')}
            </div>
            <p class="ef-guidance-note"><i data-lucide="info"></i> Update tasks from Assigned Tasks. Use QR Check-In only for events assigned to you; a successful scan records attendance.</p>
          `;
          await Promise.all([
            mountAnalyticsChart('vol-task-status-chart', { type: 'doughnut', labels: statuses.map((s) => s.replace('_', ' ')), datasets: [{ label: 'Tasks', data: statuses.map((status) => tasks.filter((task) => task.status === status).length) }] }),
            mountAnalyticsChart('vol-checkin-trend', { type: 'line', labels: trend.labels, datasets: [{ label: 'Verified check-ins', data: trend.values }] }),
          ]);
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'events') {
        try {
          const tasks = await fetchVolunteerTasks(user.id);
          const evMap = new Map();
          tasks.forEach((t) => {
            if (t.eventflow_events && !evMap.has(t.event_id)) {
              evMap.set(t.event_id, t.eventflow_events);
            }
          });
          const events = Array.from(evMap.values());
          if (events.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Assigned Events</h3><p class="ef-muted">Once an organizer assigns you a task for an event, it will appear here.</p></div>';
            return;
          }
          panel.innerHTML = events
            .map(
              (ev) => `
              <div class="card ef-between">
                <div>
                  <h3>${esc(ev.title)}</h3>
                  <p class="ef-muted">${esc(fmtDateTime(ev.start_timestamp))} • ${esc(ev.venue || 'TBD')}</p>
                </div>
                <a href="#event?id=${esc(ev.id)}" class="button ef-btn-sm">View Event</a>
              </div>
            `
            )
            .join('');
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'notifications') {
        try {
          const notifs = await fetchNotifications(user.id);
          if (notifs.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Notifications</h3><p class="ef-muted">You are all caught up.</p></div>';
            return;
          }
          panel.innerHTML = notifs
            .map(
              (n) => `
              <div class="card ef-between ${n.is_read ? 'ef-muted' : ''}">
                <div>
                  <strong>${esc(n.title)}</strong>
                  <p>${esc(n.body || '')}</p>
                  <small>${esc(fmtDateTime(n.created_at))}</small>
                </div>
                ${n.is_read ? '<span class="ef-badge ef-badge-muted">Read</span>' : `<button class="button ef-btn-sm btn-vol-read-notif" data-id="${esc(n.id)}">Mark Read</button>`}
              </div>
            `
            )
            .join('');
          panel.querySelectorAll('.btn-vol-read-notif').forEach((btn) => {
            btn.addEventListener('click', async () => {
              await markNotificationRead(btn.dataset.id);
              document.querySelector('.ef-side-btn[data-key="notifications"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'tasks') {
        try {
          const tasks = await fetchVolunteerTasks(user.id);
          if (tasks.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Assigned Tasks</h3><p class="ef-muted">Tasks assigned to you by event organizers will appear here.</p></div>';
            return;
          }
          panel.innerHTML = tasks
            .map(
              (t) => `
              <div class="card ef-between">
                <div>
                  <h3>${esc(t.title)}</h3>
                  <p class="ef-muted">Event: <strong>${esc(t.eventflow_events?.title || 'Event')}</strong> (${esc(t.eventflow_events?.venue || 'TBD')})</p>
                  <p>${esc(t.description || '')}</p>
                  <small class="ef-muted">Deadline: ${esc(fmtDateTime(t.deadline))}</small>
                </div>
                <div>
                  <select class="vol-task-status" data-id="${esc(t.id)}">
                    ${['pending', 'in_progress', 'completed']
                      .map((s) => `<option value="${s}" ${t.status === s ? 'selected' : ''}>${s}</option>`)
                      .join('')}
                  </select>
                </div>
              </div>
            `
            )
            .join('');
          panel.querySelectorAll('.vol-task-status').forEach((sel) => {
            sel.addEventListener('change', async () => {
              await updateTaskStatus(sel.dataset.id, sel.value);
              showToast('Task status updated', 'success');
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'scanner') {
        panel.innerHTML = `
          <div class="card">
            <h3>QR Attendance Verification (Assigned Events Only)</h3>
            <p class="ef-muted">Only registrations for events you are assigned to can be verified.</p>
            <div class="ef-filters">
              <input type="text" id="vol-token-input" placeholder="Enter or scan registration token (EF-...)" />
              <button class="button" id="btn-vol-verify">Verify Token</button>
              <button class="button button-secondary" id="btn-vol-cam">Start Camera Scanner</button>
            </div>
            <div id="vol-qr-reader" style="max-width:360px;margin-top:1rem;"></div>
          </div>
        `;
        document.getElementById('btn-vol-verify').addEventListener('click', async () => {
          const token = document.getElementById('vol-token-input').value.trim();
          if (!token) return;
          try {
            const res = await verifyAttendanceByToken(token);
            showToast(`Verified: ${res.registration.eventflow_profiles?.full_name || 'Participant'}`, 'success');
            document.getElementById('vol-token-input').value = '';
          } catch (err) {
            showToast(err.message, 'error', 5000);
          }
        });
        document.getElementById('btn-vol-cam').addEventListener('click', () => {
          startCameraScanner('vol-qr-reader', async (decodedText) => {
            try {
              const res = await verifyAttendanceByToken(decodedText);
              showToast(`Verified: ${res.registration.eventflow_profiles?.full_name || 'Participant'}`, 'success');
            } catch (err) {
              showToast(err.message, 'error', 5000);
            }
          });
        });
      } else if (key === 'history') {
        try {
          const acts = await fetchVolunteerAttendanceActivity(user.id);
          if (acts.length === 0) {
            panel.innerHTML = '<div class="card ef-empty-state"><h3>No Verification History</h3><p class="ef-muted">Participants you check in will appear here.</p></div>';
            return;
          }
          panel.innerHTML = `
            <div class="card">
              <h3>Verification History (${acts.length})</h3>
              ${acts
                .map(
                  (a) => `<div class="ef-list-item">
                    <strong>${esc(a.eventflow_event_registrations?.eventflow_profiles?.full_name || 'Participant')}</strong>
                    — ${esc(a.eventflow_event_registrations?.eventflow_events?.title || '')}
                    <small class="ef-muted">(${esc(fmtDateTime(a.timestamp))})</small>
                  </div>`
                )
                .join('')}
            </div>
          `;
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      }
      refreshIcons();
    },
  });
}

// -----------------------------------------------------------------------------
// 4. SUPER ADMIN DASHBOARD
// -----------------------------------------------------------------------------
async function renderAdminDashboard(user) {
  renderDashboardShell({
    title: user.role === 'super_admin' ? 'Super Admin' : 'Admin',
    subtitle: user.full_name,
    navItems: [
      { key: 'overview', label: 'Platform Overview', icon: 'activity' },
      { key: 'create', label: '+ Post / Create Event', icon: 'plus-circle' },
      { key: 'events', label: 'Events Oversight', icon: 'calendar' },
      { key: 'users', label: 'Users & Roles', icon: 'users' },
      { key: 'categories', label: 'Categories', icon: 'tags' },
      { key: 'announcements', label: 'Announcements', icon: 'megaphone' },
      { key: 'reports', label: 'Reported Events', icon: 'flag' },
      { key: 'logs', label: 'Audit Logs', icon: 'shield' },
    ],
    onSelect: async (key) => {
      if (key === 'create') {
        location.hash = '#create-event';
        return;
      }
      const panel = document.getElementById('ef-dash-panel');
      panel.innerHTML = '<div class="card ef-skeleton"></div>';

      if (key === 'overview') {
        try {
          const [events, regs, reports, attendance, totalCounts] = await Promise.all([
            fetchAllEventsAdmin(),
            fetchAllRegistrationsAdmin(),
            fetchEventReportsAdmin(),
            fetchAllAttendanceAdmin(),
            fetchAdminOverviewCounts(),
          ]);
          const published = events.filter((e) => e.status === 'published').length;
          const upcoming = events.filter((e) => e.status === 'published' && (!e.start_timestamp || new Date(e.start_timestamp) >= new Date())).length;
          const completed = events.filter((e) => e.status === 'completed' || (e.end_timestamp && new Date(e.end_timestamp) < new Date())).length;
          const openReports = reports.filter((r) => r.status === 'open').length;
          const roleNames = ['member', 'organizer', 'volunteer', 'admin', 'super_admin'];
          const roleCounts = roleNames.map((role) => totalCounts.roles[role] || 0);
          const eventStatusNames = ['draft', 'pending', 'published', 'completed', 'cancelled'];
          const eventStatusCounts = eventStatusNames.map((status) => events.filter((e) => e.status === status).length);
          const categoryCounts = new Map();
          events.forEach((event) => {
            const name = event.eventflow_event_categories?.name || 'Uncategorized';
            categoryCounts.set(name, (categoryCounts.get(name) || 0) + 1);
          });
          const popularEvents = buildEventParticipationComparison(regs);
          panel.innerHTML = `
            <div class="ef-stat-grid">
              <article class="card ef-stat-card"><span>Users</span><strong>${totalCounts.users}</strong><small>Platform profiles</small></article>
              <article class="card ef-stat-card"><span>Events</span><strong>${totalCounts.events}</strong><small>${published} currently published</small></article>
              <article class="card ef-stat-card"><span>Registrations</span><strong>${totalCounts.registrations}</strong><small>Across the platform</small></article>
              <article class="card ef-stat-card"><span>Upcoming events</span><strong>${upcoming}</strong><small>Published and not yet started</small></article>
              <article class="card ef-stat-card"><span>Volunteer accounts</span><strong>${roleCounts[2]}</strong><small>Visible volunteer profiles</small></article>
            </div>
            <div class="ef-chart-grid">
              ${chartCard('Event status', 'Status distribution across visible platform events.', 'admin-event-status')}
              ${chartCard('User roles', 'Current role distribution from platform profiles.', 'admin-role-distribution')}
              ${chartCard('Registration trend', 'Choose a 4, 8 or 12 week window · latest 100 records.', 'admin-registration-trend', true)}
              ${chartCard('Attendance trend', 'Choose a 4, 8 or 12 week window · latest 100 records.', 'admin-attendance-trend', true)}
              ${chartCard('Popular events and attendance', 'Same latest 100 registration records; check-ins are counted only for those registrations.', 'admin-popular-events')}
              ${chartCard('Event categories', 'Distribution of visible events by category.', 'admin-category-distribution')}
            </div>
            <div class="card">
              <h3>Recent Platform Registrations</h3>
              <p class="ef-muted">Latest ${regs.length} records returned by the admin view.</p>
              ${regs
                .slice(0, 10)
                .map(
                  (r) => `<div class="ef-list-item">
                    <strong>${esc(r.eventflow_profiles?.full_name || 'Participant')}</strong> → ${esc(r.eventflow_events?.title || 'Event')}
                    <span class="ef-badge">${esc(r.status)}</span>
                    <small class="ef-muted">${esc(fmtDateTime(r.created_at))}</small>
                  </div>`
                )
                .join('') || '<p class="ef-muted">No registrations yet.</p>'}
            </div>
          `;
          await Promise.all([
            mountAnalyticsChart('admin-event-status', { type: 'doughnut', labels: eventStatusNames, datasets: [{ label: 'Events', data: eventStatusCounts }] }),
            mountAnalyticsChart('admin-role-distribution', { type: 'doughnut', labels: roleNames.map((name) => name.replace(/^./, (c) => c.toUpperCase()).replace('_', ' ')), datasets: [{ label: 'Users', data: roleCounts }] }),
            mountWeeklyChart('admin-registration-trend', regs),
            mountWeeklyChart('admin-attendance-trend', attendance, 'timestamp'),
            mountAnalyticsChart('admin-popular-events', { labels: popularEvents.map((event) => event.label), datasets: [
              { label: 'Registered in cohort', data: popularEvents.map((event) => event.registrations) },
              { label: 'Attended in cohort', data: popularEvents.map((event) => event.attendedRegistrations), backgroundColor: '#c18483', borderColor: '#c18483' },
            ] }),
            mountAnalyticsChart('admin-category-distribution', { type: 'doughnut', labels: [...categoryCounts.keys()], datasets: [{ label: 'Events', data: [...categoryCounts.values()] }] }),
          ]);
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'users') {
        try {
          const profiles = await fetchAllProfilesAdmin();
          panel.innerHTML = `
            <div class="card">
              <h3>User & Role Management</h3>
              <table class="ef-table">
                <thead><tr><th>Name</th><th>Profile ID</th><th>Role</th><th>Joined</th></tr></thead>
                <tbody>
                  ${profiles
                    .map(
                      (p) => `<tr>
                        <td>${esc(p.full_name || 'Unnamed')}</td>
                        <td><code>${esc(p.id.slice(0, 8))}...</code></td>
                        <td>
                          ${p.role === 'super_admin' || (p.role === 'admin' && user.role !== 'super_admin')
                            ? `<span class="ef-badge">${esc(p.role)}</span>`
                            : `<select class="adm-role-sel" data-id="${esc(p.id)}">
                                ${(user.role === 'super_admin'
                                  ? ['member', 'organizer', 'volunteer', 'admin']
                                  : ['member', 'organizer', 'volunteer'])
                                  .map((r) => `<option value="${r}" ${p.role === r ? 'selected' : ''}>${r}</option>`)
                                  .join('')}
                              </select>`}
                        </td>
                        <td>${esc(fmtDate(p.created_at))}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `;
          panel.querySelectorAll('.adm-role-sel').forEach((sel) => {
            sel.addEventListener('change', async () => {
              await updateUserRole(sel.dataset.id, sel.value);
              showToast('Role updated', 'success');
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'events') {
        try {
          const events = await fetchAllEventsAdmin();
          panel.innerHTML = `
            <div class="card">
              <div class="ef-between" style="margin-bottom:1rem;">
                <h3>All Platform Events (${events.length})</h3>
                <a href="#create-event" class="button ef-btn-sm">+ Create / Post Event</a>
              </div>
              ${events.length === 0 ? '<p class="ef-muted">No events created yet.</p>' : ''}
              ${events
                .map(
                  (e) => `<div class="ef-list-item ef-between">
                    <div>
                      <strong>${esc(e.title)}</strong> by ${esc(e.eventflow_profiles?.full_name || 'Organizer')} • <span class="ef-badge">${esc(e.status)}</span>
                      ${e.is_featured ? '<span class="ef-badge ef-badge-success">Featured</span>' : ''}
                    </div>
                    <div class="ef-actions">
                      <select class="adm-ev-status" data-id="${esc(e.id)}" style="width:auto;margin:0;">
                        ${['draft', 'pending', 'published', 'completed', 'cancelled']
                          .map((s) => `<option value="${s}" ${e.status === s ? 'selected' : ''}>${s}</option>`)
                          .join('')}
                      </select>
                      <a href="#manage-event?id=${esc(e.id)}" class="button ef-btn-sm">Manage</a>
                      <button class="button button-danger ef-btn-sm btn-adm-del-ev" data-id="${esc(e.id)}">Delete</button>
                    </div>
                  </div>`
                )
                .join('')}
            </div>
          `;
          panel.querySelectorAll('.adm-ev-status').forEach((sel) => {
            sel.addEventListener('change', async () => {
              await updateEvent(sel.dataset.id, { status: sel.value });
              if (sel.value === 'cancelled') {
                await notifyEventParticipants(sel.dataset.id, 'Event Cancelled', 'An event you registered for was cancelled by an administrator.');
              }
              showToast('Event status updated', 'success');
              document.querySelector('.ef-side-btn[data-key="events"]').click();
            });
          });
          panel.querySelectorAll('.btn-adm-del-ev').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (!confirm('Permanently delete this event?')) return;
              await deleteEvent(btn.dataset.id);
              showToast('Event deleted', 'info');
              document.querySelector('.ef-side-btn[data-key="events"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'categories') {
        try {
          const cats = await fetchCategories();
          panel.innerHTML = `
            <div class="card">
              <h3>Event Categories</h3>
              <form id="cat-form" class="ef-filters">
                <input type="text" id="cat-name" placeholder="New category name" required />
                <button class="button" type="submit">Add Category</button>
              </form>
              <div style="margin-top:1rem;">
                ${cats
                  .map(
                    (c) => `<div class="ef-list-item ef-between">
                      <strong>${esc(c.name)}</strong>
                      <button class="button button-danger ef-btn-sm btn-del-cat" data-id="${esc(c.id)}">Delete</button>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>
          `;
          document.getElementById('cat-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            await createCategory(document.getElementById('cat-name').value);
            showToast('Category added', 'success');
            document.querySelector('.ef-side-btn[data-key="categories"]').click();
          });
          panel.querySelectorAll('.btn-del-cat').forEach((btn) => {
            btn.addEventListener('click', async () => {
              await deleteCategory(btn.dataset.id);
              document.querySelector('.ef-side-btn[data-key="categories"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'announcements') {
        try {
          const anns = await fetchPlatformAnnouncements();
          panel.innerHTML = `
            <div class="card">
              <h3>Platform-Wide Announcements</h3>
              <form id="adm-ann-form">
                <input type="text" id="adm-ann-title" placeholder="Title" required />
                <textarea id="adm-ann-body" rows="2" placeholder="Platform announcement..." required></textarea>
                <button class="button" type="submit">Post Platform Announcement</button>
              </form>
              <div style="margin-top:1rem;">
                ${anns
                  .map(
                    (a) => `<div class="ef-list-item ef-between">
                      <div><strong>${esc(a.title)}</strong><p>${esc(a.body || '')}</p></div>
                      <button class="button button-danger ef-btn-sm btn-adm-del-ann" data-id="${esc(a.id)}">Delete</button>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>
          `;
          document.getElementById('adm-ann-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            await createAnnouncement(
              null,
              user.id,
              document.getElementById('adm-ann-title').value.trim(),
              document.getElementById('adm-ann-body').value.trim()
            );
            showToast('Announcement posted', 'success');
            document.querySelector('.ef-side-btn[data-key="announcements"]').click();
          });
          panel.querySelectorAll('.btn-adm-del-ann').forEach((btn) => {
            btn.addEventListener('click', async () => {
              await deleteAnnouncement(btn.dataset.id);
              document.querySelector('.ef-side-btn[data-key="announcements"]').click();
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'reports') {
        try {
          const reports = await fetchEventReportsAdmin();
          panel.innerHTML = `
            <div class="card">
              <h3>Reported / Flagged Events</h3>
              ${
                reports.length === 0
                  ? '<p class="ef-muted">No event reports submitted.</p>'
                  : reports
                      .map(
                        (r) => `<div class="ef-list-item ef-between">
                          <div>
                            <strong>${esc(r.eventflow_events?.title || 'Event')}</strong> — <span class="ef-badge">${esc(r.reason)}</span>
                            <p>${esc(r.details || '')}</p>
                            <small class="ef-muted">Reported by ${esc(r.eventflow_profiles?.full_name || 'User')} • ${esc(fmtDateTime(r.created_at))}</small>
                          </div>
                          <select class="adm-rep-status" data-id="${esc(r.id)}">
                            ${['open', 'reviewed', 'resolved', 'dismissed']
                              .map((s) => `<option value="${s}" ${r.status === s ? 'selected' : ''}>${s}</option>`)
                              .join('')}
                          </select>
                        </div>`
                      )
                      .join('')
              }
            </div>
          `;
          panel.querySelectorAll('.adm-rep-status').forEach((sel) => {
            sel.addEventListener('change', async () => {
              await updateReportStatusAdmin(sel.dataset.id, sel.value);
              showToast('Report status updated', 'success');
            });
          });
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      } else if (key === 'logs') {
        try {
          const logs = await fetchAuditLogsAdmin();
          panel.innerHTML = `
            <div class="card">
              <h3>Audit Logs</h3>
              ${
                logs.length === 0
                  ? '<p class="ef-muted">No audit logs recorded yet.</p>'
                  : logs
                      .map(
                        (l) => `<div class="ef-list-item">
                          <strong>${esc(l.action)}</strong> by ${esc(l.eventflow_profiles?.full_name || 'System')}
                          <small class="ef-muted">(${esc(fmtDateTime(l.performed_at))})</small>
                          <pre class="ef-pre">${esc(JSON.stringify(l.details || {}))}</pre>
                        </div>`
                      )
                      .join('')
              }
            </div>
          `;
        } catch (err) {
          panel.innerHTML = `<div class="card ef-error"><p>${esc(err.message)}</p></div>`;
        }
      }
      refreshIcons();
    },
  });
}
