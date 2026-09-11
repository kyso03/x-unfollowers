/**
 * X Unfollower — Popup UI Logic
 * Orchestrates user interaction, data fetching, display, and batch unfollow.
 */

// ─── State ───────────────────────────────────────────────────────────────────
let allUsers = [];              // Full fetched list
let filteredUsers = [];         // Currently displayed (after filters + sort)
let selectedIds = new Set();    // Set of user IDs selected for unfollow
let whitelist = [];             // User IDs that are protected
let settings = { inactiveDays: 30, minDelay: 3, maxDelay: 8, dailyLimit: 200, protectInteracted: false };
let interactedIds = new Set(); // accounts I've interacted with (auto-protected)
let activeFilters = new Set();  // Combined filter chips (AND together)
let searchQuery = '';
let authTokens = null;
let isLoading = false;

// ─── DOM References ──────────────────────────────────────────────────────────
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const dom = {
  statusBadge:      $('#statusBadge'),
  statusText:       $('#statusText'),
  connectInfo:      $('#connectInfo'),
  connectInfoOk:    $('#connectInfoOk'),
  connectedUser:    $('#connectedUser'),
  tabBadge:         $('#tabBadge'),
  disclaimer:       $('#disclaimer'),
  inactiveDays:     $('#inactiveDays'),
  btnLoadFollowing: $('#btnLoadFollowing'),
  btnTheme:         $('#btnTheme'),
  btnHistory:       $('#btnHistory'),
  btnSettings:      $('#btnSettings'),
  btnExport:        $('#btnExport'),
  sectionProgress:  $('#sectionProgress'),
  progressText:     $('#progressText'),
  progressCount:    $('#progressCount'),
  progressFill:     $('#progressFill'),
  sectionResults:   $('#sectionResults'),
  statsFollowing:   $('#statsFollowing'),
  statsSelected:    $('#statsSelected'),
  statsDaily:       $('#statsDaily'),
  searchInput:      $('#searchInput'),
  searchClear:      $('#searchClear'),
  chipsRow:         $('#chipsRow'),
  chipInactive:     $('#chipInactive'),
  chipNoTweets:     $('#chipNoTweets'),
  chipNonMutual:    $('#chipNonMutual'),
  chipVerified:     $('#chipVerified'),
  chipInteracted:   $('#chipInteracted'),
  btnSelectVisible: $('#btnSelectVisible'),
  btnDeselectAll:   $('#btnDeselectAll'),
  sortSelect:       $('#sortSelect'),
  listCount:        $('#listCount'),
  userList:         $('#userList'),
  btnUnfollow:      $('#btnUnfollow'),
  unfollowCount:    $('#unfollowCount'),
  sectionUnfollow:  $('#sectionUnfollow'),
  unfollowProgressText: $('#unfollowProgressText'),
  unfollowProgressFill: $('#unfollowProgressFill'),
  unfollowLog:      $('#unfollowLog'),
  btnPauseUnfollow: $('#btnPauseUnfollow'),
  btnCancelUnfollow:$('#btnCancelUnfollow'),
  settingsModal:    $('#settingsModal'),
  settingMinDelay:  $('#settingMinDelay'),
  settingMaxDelay:  $('#settingMaxDelay'),
  settingInactiveDays: $('#settingInactiveDays'),
  settingDailyLimit: $('#settingDailyLimit'),
  settingProtectInteracted: $('#settingProtectInteracted'),
  whitelistContainer: $('#whitelistContainer'),
  btnSaveSettings:  $('#btnSaveSettings'),
  btnCloseSettings: $('#btnCloseSettings'),
  historyModal:     $('#historyModal'),
  historyContainer: $('#historyContainer'),
  btnCloseHistory:  $('#btnCloseHistory'),
  btnClearHistory:  $('#btnClearHistory'),
  confirmModal:     $('#confirmModal'),
  confirmCount:     $('#confirmCount'),
  btnConfirmCancel: $('#btnConfirmCancel'),
  btnConfirmProceed:$('#btnConfirmProceed'),
  btnDismissDisclaimer: $('#btnDismissDisclaimer'),
};

// ─── Initialization ──────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  settings = await Storage.getSettings();
  whitelist = await Storage.getWhitelist();
  dom.inactiveDays.value = settings.inactiveDays;

  // Theme
  applyTheme(await Storage.getTheme());

  const dismissed = await Storage.get('disclaimerDismissed', false);
  if (dismissed) dom.disclaimer.classList.add('hidden');

  await checkConnection();
  bindEvents();

  chrome.runtime.onMessage.addListener(handleBackgroundMessage);

  dom.chipInteracted.classList.toggle('hidden', !settings.protectInteracted);
  await loadInteractedCache();
  await restoreFromCache();
  await refreshDailyStat();
  await restoreUnfollowState();
});

// ─── Interaction protection ──────────────────────────────────────────────────
async function loadInteractedCache() {
  const cache = await Storage.get('interactedIds', null);
  interactedIds = new Set(settings.protectInteracted && cache?.ids ? cache.ids : []);
}

function applyInteractionMarks() {
  const on = settings.protectInteracted;
  for (const u of allUsers) u.interacted = on && interactedIds.has(u.id);
}

// A user the batch must never touch: manual whitelist OR an interaction match
function isProtected(user) {
  return whitelist.includes(user.id) || (settings.protectInteracted && user.interacted);
}

// ─── Theme ───────────────────────────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
}
async function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  await Storage.saveTheme(next);
}

// ─── Cache Restore ───────────────────────────────────────────────────────────
async function restoreFromCache() {
  const cached = await Storage.getCachedData();
  if (!cached || !cached.users || cached.users.length === 0) return;

  allUsers = cached.users;
  applyInteractionMarks();
  const ageMs = Date.now() - (cached.timestamp || 0);
  const ageMin = Math.floor(ageMs / 60000);
  const ageStr = ageMin < 60
    ? `${ageMin}m ago`
    : ageMin < 1440 ? `${Math.floor(ageMin / 60)}h ago` : `${Math.floor(ageMin / 1440)}d ago`;

  dom.sectionResults.classList.remove('hidden');
  dom.btnExport.disabled = false;

  updateStats();
  updateFilterCounts();
  renderUserList();

  dom.statusText.textContent = `${allUsers.length} loaded`;
  dom.btnLoadFollowing.innerHTML = `
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg>
    Reload Following <span style="font-weight:400;font-size:12px;opacity:0.6">(cached ${ageStr})</span>
  `;
}

// ─── Restore an unfollow batch already running in the background ──────────────
async function restoreUnfollowState() {
  try {
    const res = await sendMsg({ type: 'GET_UNFOLLOW_STATE' });
    if (res?.ok && res.state && res.state.active) {
      const s = res.state;
      dom.sectionResults.classList.add('hidden');
      dom.sectionUnfollow.classList.remove('hidden');
      dom.unfollowProgressText.textContent = `${s.done} / ${s.total}`;
      const pct = s.total > 0 ? (s.done / s.total) * 100 : 0;
      dom.unfollowProgressFill.style.width = `${pct}%`;
      dom.btnPauseUnfollow.textContent = s.paused ? 'Resume' : 'Pause';
      if (s.paused) {
        addLogEntry('wait', s.cappedAt ? 'Daily limit reached — paused.' : 'Paused.');
      } else {
        addLogEntry('wait', 'Batch running in background…');
      }
    }
  } catch (e) { /* background not ready */ }
}

async function refreshDailyStat() {
  try {
    const res = await sendMsg({ type: 'GET_DAILY' });
    if (res?.ok) {
      const limit = settings.dailyLimit || 0;
      dom.statsDaily.textContent = limit > 0
        ? `${res.daily.count}/${limit} today`
        : `${res.daily.count} today`;
      dom.statsDaily.classList.toggle('stats-daily-warn', limit > 0 && res.daily.count >= limit);
    }
  } catch (e) { /* ignore */ }
}

// ─── Auth / Connection ───────────────────────────────────────────────────────
async function checkConnection() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && (tab.url?.includes('x.com') || tab.url?.includes('twitter.com'))) {
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'REQUEST_TOKENS' });
      if (response?.ok) {
        authTokens = response.tokens;
        showConnected(authTokens.userId);
        chrome.runtime.sendMessage({ type: 'AUTH_TOKENS', tokens: authTokens });
        return;
      }
    }
  } catch (e) { /* content script not ready on active tab */ }

  try {
    const xTabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
    for (const tab of xTabs) {
      try {
        const response = await chrome.tabs.sendMessage(tab.id, { type: 'REQUEST_TOKENS' });
        if (response?.ok) {
          authTokens = response.tokens;
          showConnected(authTokens.userId);
          chrome.runtime.sendMessage({ type: 'AUTH_TOKENS', tokens: authTokens });
          return;
        }
      } catch (e) { /* this tab's content script not ready */ }
    }
  } catch (e) { /* tabs query failed */ }

  try {
    const res = await sendMsg({ type: 'GET_AUTH_STATUS' });
    if (res?.authenticated) {
      dom.connectInfo.classList.add('hidden');
      dom.connectInfoOk.classList.remove('hidden');
      dom.connectedUser.textContent = res.userId ? `ID: ${res.userId}` : 'authenticated';
      authTokens = authTokens || { userId: res.userId };
      dom.statusText.textContent = 'Connected';
      return;
    }
  } catch (e) { /* background not ready */ }

  try {
    const xTabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
    if (xTabs.length > 0) {
      dom.connectInfo.querySelector('span:last-of-type').innerHTML =
        'Connecting... found ' + xTabs.length + ' X tab(s). <br><small>If stuck, refresh x.com and reopen this popup.</small>';
    }
  } catch (e) { /* ignore */ }
}

function showConnected(userId) {
  dom.connectInfo.classList.add('hidden');
  dom.connectInfoOk.classList.remove('hidden');
  dom.connectedUser.textContent = userId ? `ID: ${userId}` : 'authenticated';
  dom.statusText.textContent = 'Connected';
}

// ─── Event Binding ───────────────────────────────────────────────────────────
function bindEvents() {
  dom.btnDismissDisclaimer.addEventListener('click', async () => {
    dom.disclaimer.classList.add('hidden');
    await Storage.set('disclaimerDismissed', true);
  });

  dom.btnLoadFollowing.addEventListener('click', loadFollowing);
  dom.btnTheme.addEventListener('click', toggleTheme);
  dom.btnHistory.addEventListener('click', openHistory);
  dom.btnCloseHistory.addEventListener('click', () => dom.historyModal.classList.add('hidden'));
  dom.btnClearHistory.addEventListener('click', clearHistory);
  dom.btnSettings.addEventListener('click', openSettings);
  dom.btnCloseSettings.addEventListener('click', () => dom.settingsModal.classList.add('hidden'));
  dom.btnSaveSettings.addEventListener('click', saveSettings);

  dom.btnExport.addEventListener('click', () => {
    if (allUsers.length) exportToCSV(allUsers);
  });

  // Search
  dom.searchInput.addEventListener('input', () => {
    searchQuery = dom.searchInput.value.trim().toLowerCase();
    dom.searchClear.classList.toggle('hidden', searchQuery === '');
    renderUserList();
  });
  dom.searchClear.addEventListener('click', () => {
    dom.searchInput.value = '';
    searchQuery = '';
    dom.searchClear.classList.add('hidden');
    renderUserList();
  });

  // Filter chips (combined / AND)
  $$('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const f = chip.dataset.filter;
      if (activeFilters.has(f)) activeFilters.delete(f); else activeFilters.add(f);
      chip.classList.toggle('active', activeFilters.has(f));
      renderUserList();
    });
  });

  dom.btnSelectVisible.addEventListener('click', selectAllVisible);
  dom.btnDeselectAll.addEventListener('click', deselectAll);
  dom.sortSelect.addEventListener('change', renderUserList);

  dom.btnUnfollow.addEventListener('click', () => {
    if (selectedIds.size === 0) return;
    dom.confirmCount.textContent = selectedIds.size;
    dom.confirmModal.classList.remove('hidden');
  });

  dom.btnConfirmCancel.addEventListener('click', () => dom.confirmModal.classList.add('hidden'));
  dom.btnConfirmProceed.addEventListener('click', startUnfollow);

  dom.btnPauseUnfollow.addEventListener('click', togglePauseUnfollow);
  dom.btnCancelUnfollow.addEventListener('click', cancelUnfollow);
}

// ─── Load Following ──────────────────────────────────────────────────────────
async function loadFollowing() {
  if (isLoading || !authTokens) return;
  isLoading = true;

  dom.btnLoadFollowing.disabled = true;
  dom.sectionProgress.classList.remove('hidden');
  dom.sectionResults.classList.add('hidden');
  dom.progressText.textContent = 'Fetching following list...';
  dom.progressFill.style.width = '10%';

  try {
    const result = await sendMsg({ type: 'FETCH_FOLLOWING', userId: authTokens.userId });
    if (!result.ok) throw new Error(result.error);
    allUsers = result.users;

    dom.progressText.textContent = 'Analyzing activity...';
    dom.progressFill.style.width = '50%';
    analyzeActivityFromInlineData();

    dom.progressText.textContent = 'Checking mutuals...';
    dom.progressFill.style.width = '60%';
    await checkAllMutuals();
    dom.progressFill.style.width = '80%';

    dom.progressText.textContent = 'Checking remaining activity...';
    await checkRemainingActivity();
    dom.progressFill.style.width = '95%';

    // Interaction protection scan (opt-in)
    if (settings.protectInteracted) {
      dom.progressText.textContent = 'Scanning your interactions (replies, likes, DMs)…';
      try {
        const r = await sendMsg({ type: 'FETCH_INTERACTIONS', userId: authTokens.userId });
        if (r?.ok) {
          interactedIds = new Set(r.ids);
          await Storage.set('interactedIds', { ids: r.ids, at: Date.now() });
        }
      } catch (e) {
        console.warn('[X Unfollower] interaction scan failed:', e);
      }
    }
    applyInteractionMarks();
    dom.progressFill.style.width = '100%';

    await Storage.saveCachedData(allUsers);

    dom.sectionProgress.classList.add('hidden');
    dom.sectionResults.classList.remove('hidden');
    dom.btnExport.disabled = false;

    updateStats();
    updateFilterCounts();
    renderUserList();

    dom.statusText.textContent = `${allUsers.length} loaded`;
    dom.btnLoadFollowing.innerHTML = `
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg>
      Reload Following <span style="font-weight:400;font-size:12px;opacity:0.6">(cached just now)</span>
    `;
  } catch (err) {
    dom.progressText.textContent = `Error: ${err.message}`;
    dom.progressFill.style.width = '0%';
    console.error('[X Unfollower]', err);
  }

  isLoading = false;
  dom.btnLoadFollowing.disabled = false;
}

// ─── Mutual Check ────────────────────────────────────────────────────────────
async function checkAllMutuals() {
  const userIds = allUsers.map(u => u.id);
  const batchSize = 100;
  for (let i = 0; i < userIds.length; i += batchSize) {
    const batch = userIds.slice(i, i + batchSize);
    try {
      const result = await sendMsg({ type: 'CHECK_MUTUALS', userIds: batch });
      if (result.ok) {
        for (const user of allUsers) {
          if (result.results[user.id]) user.followsBack = result.results[user.id].followsBack;
        }
      }
    } catch (e) {
      console.warn('[X Unfollower] Mutual check batch failed:', e);
    }
  }
}

// ─── Activity extraction ─────────────────────────────────────────────────────
function analyzeActivityFromInlineData() {
  const inactiveDays = parseInt(dom.inactiveDays.value) || 30;
  const cutoffDate = new Date(Date.now() - inactiveDays * 24 * 60 * 60 * 1000);

  for (const user of allUsers) {
    if (user.statuses === 0) {
      user.activityStatus = 'no_tweets';
      user.lastTweetDate = null;
      user.lastTweetAgo = null;
      continue;
    }
    if (user.lastTweetRaw && user.lastTweetRaw.created_at) {
      const lastDate = new Date(user.lastTweetRaw.created_at);
      user.lastTweetDate = lastDate.toISOString();
      user.lastTweetAgo = getTimeAgo(lastDate);
      user.activityStatus = lastDate < cutoffDate ? 'inactive' : 'active';
    } else {
      user.activityStatus = 'needs_check';
    }
  }
}

async function checkRemainingActivity() {
  const inactiveDays = parseInt(dom.inactiveDays.value) || 30;
  const cutoffDate = new Date(Date.now() - inactiveDays * 24 * 60 * 60 * 1000);
  const needsCheck = allUsers.filter(u => u.activityStatus === 'needs_check');
  let checked = 0;

  for (const user of needsCheck) {
    checked++;
    if (checked % 10 === 0) {
      dom.progressText.textContent = `Checking activity... ${checked}/${needsCheck.length}`;
      dom.progressFill.style.width = `${80 + (checked / needsCheck.length) * 20}%`;
    }
    try {
      const result = await sendMsg({ type: 'CHECK_ACTIVITY', userId: user.id });
      if (result.ok && result.lastTweet) {
        const lastDate = new Date(result.lastTweet);
        user.lastTweetDate = result.lastTweet;
        user.lastTweetAgo = getTimeAgo(lastDate);
        user.activityStatus = lastDate < cutoffDate ? 'inactive' : 'active';
      } else {
        user.activityStatus = 'no_tweets';
        user.lastTweetDate = null;
      }
    } catch (e) {
      user.activityStatus = 'unknown';
    }
    if (checked % 5 === 0) await new Promise(r => setTimeout(r, randomInt(500, 1500)));
  }
}

// ─── Rendering ───────────────────────────────────────────────────────────────
function updateStats() {
  dom.statsFollowing.textContent = `${allUsers.length} following`;
  updateSelectedCount();
}

function updateSelectedCount() {
  dom.statsSelected.textContent = `${selectedIds.size} selected`;
  dom.unfollowCount.textContent = selectedIds.size;
  dom.btnUnfollow.disabled = selectedIds.size === 0;
}

// Single-predicate matchers (used both for counts and combined filtering)
const PREDICATES = {
  inactive:   (u) => u.activityStatus === 'inactive' || u.activityStatus === 'no_tweets',
  notweets:   (u) => u.activityStatus === 'no_tweets',
  nonmutual:  (u) => u.followsBack === false,
  verified:   (u) => u.verified === true,
  interacted: (u) => u.interacted === true,
};

function updateFilterCounts() {
  const counts = { inactive: 0, notweets: 0, nonmutual: 0, verified: 0, interacted: 0 };
  for (const u of allUsers) {
    for (const key of Object.keys(PREDICATES)) {
      if (PREDICATES[key](u)) counts[key]++;
    }
  }
  dom.chipInactive.querySelector('.chip-count').textContent = counts.inactive;
  dom.chipNoTweets.querySelector('.chip-count').textContent = counts.notweets;
  dom.chipNonMutual.querySelector('.chip-count').textContent = counts.nonmutual;
  dom.chipVerified.querySelector('.chip-count').textContent = counts.verified;
  dom.chipInteracted.querySelector('.chip-count').textContent = counts.interacted;
  dom.chipInteracted.classList.toggle('hidden', !settings.protectInteracted);
}

function filterUsers() {
  let list = allUsers.filter(u => {
    // Combined filters (AND)
    for (const f of activeFilters) {
      if (!PREDICATES[f](u)) return false;
    }
    // Search
    if (searchQuery) {
      const hay = `${u.name} @${u.screen_name}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });

  const sortVal = dom.sortSelect.value;
  list.sort((a, b) => {
    switch (sortVal) {
      case 'inactive-first': return activityScore(a) - activityScore(b);
      case 'active-first':   return activityScore(b) - activityScore(a);
      case 'name-az':        return a.name.localeCompare(b.name);
      case 'name-za':        return b.name.localeCompare(a.name);
      case 'followers-low':  return a.followers - b.followers;
      case 'followers-high': return b.followers - a.followers;
      default:               return 0;
    }
  });
  return list;
}

function activityScore(user) {
  if (user.activityStatus === 'no_tweets') return 0;
  if (user.activityStatus === 'inactive') return 1;
  if (user.activityStatus === 'unknown') return 2;
  return 3;
}

function renderUserList() {
  filteredUsers = filterUsers();
  dom.userList.innerHTML = '';
  dom.listCount.textContent = `${filteredUsers.length} shown`;

  if (filteredUsers.length === 0) {
    dom.userList.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:20px;">No accounts match</p>';
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const user of filteredUsers) {
    const isSelected = selectedIds.has(user.id);
    const isWhitelisted = whitelist.includes(user.id);
    const isInteracted = settings.protectInteracted && user.interacted;
    const locked = isWhitelisted || isInteracted;

    const item = document.createElement('div');
    item.className = 'user-item' + (locked ? ' is-protected' : '');
    item.dataset.userId = user.id;

    const checkboxClass = isWhitelisted
      ? 'user-checkbox whitelisted'
      : isInteracted
        ? 'user-checkbox interacted'
        : (isSelected ? 'user-checkbox checked' : 'user-checkbox');

    let statusHTML = '';
    if (user.activityStatus === 'no_tweets') {
      statusHTML = '<span class="pill pill-red">No tweets</span>';
    } else if (user.activityStatus === 'inactive') {
      statusHTML = `<span class="pill pill-yellow">Inactive</span><span class="pill-time">${user.lastTweetAgo || ''}</span>`;
    } else if (user.activityStatus === 'active') {
      statusHTML = '<span class="pill pill-green">Active</span>';
    }

    let mutualHTML = '';
    if (isInteracted) {
      mutualHTML = '<span class="mutual-badge" style="color:var(--accent-green)">🤝 Interacted</span>';
    } else if (user.followsBack === true) {
      mutualHTML = '<span class="mutual-badge">Follows you</span>';
    } else if (user.followsBack === false) {
      mutualHTML = '<span class="mutual-badge" style="color:var(--accent-orange)">Not following back</span>';
    }

    const verifiedHTML = user.verified
      ? '<svg class="verified-badge" viewBox="0 0 24 24" width="14" height="14" fill="#1d9bf0"><path d="M22.5 12.5c0-1.58-.875-2.95-2.148-3.6.154-.435.238-.905.238-1.4 0-2.21-1.71-3.998-3.818-3.998-.47 0-.92.084-1.336.25C14.818 2.415 13.51 1.5 12 1.5s-2.816.917-3.437 2.25c-.415-.165-.866-.25-1.336-.25-2.11 0-3.818 1.79-3.818 4 0 .494.083.964.237 1.4-1.272.65-2.147 2.018-2.147 3.6 0 1.495.782 2.798 1.942 3.486-.02.17-.032.34-.032.514 0 2.21 1.708 4 3.818 4 .47 0 .92-.086 1.335-.25.62 1.334 1.926 2.25 3.437 2.25 1.512 0 2.818-.916 3.437-2.25.415.163.865.248 1.336.248 2.11 0 3.818-1.79 3.818-4 0-.174-.012-.344-.033-.513 1.158-.687 1.943-1.99 1.943-3.484zm-6.616-3.334l-4.334 6.5c-.145.217-.382.334-.625.334-.143 0-.288-.04-.416-.126l-.115-.094-2.415-2.415c-.293-.293-.293-.768 0-1.06s.768-.294 1.06 0l1.77 1.767 3.825-5.74c.23-.345.696-.436 1.04-.207.346.23.44.696.21 1.04z"/></svg>'
      : '';

    item.innerHTML = `
      <div class="${checkboxClass}" data-user-id="${user.id}"></div>
      <img class="user-avatar" src="${escapeHtml(user.avatar || '')}" alt="" loading="lazy" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22><rect width=%2240%22 height=%2240%22 fill=%22%231d1f23%22/></svg>'">
      <div class="user-info">
        <div class="user-name">${escapeHtml(user.name)}${verifiedHTML}</div>
        <div class="user-handle">@${escapeHtml(user.screen_name)}</div>
      </div>
      <div class="user-actions">
        <button class="row-btn btn-star" title="${isWhitelisted ? 'Remove from whitelist' : 'Whitelist (never unfollow)'}">${isWhitelisted ? '★' : '☆'}</button>
        <a class="row-btn btn-open" href="https://x.com/${encodeURIComponent(user.screen_name)}" target="_blank" rel="noopener noreferrer" title="Open profile">↗</a>
      </div>
      <div class="user-status">
        ${statusHTML}
        ${mutualHTML}
      </div>
    `;

    // Toggle selection when clicking the row (but not the action buttons)
    item.addEventListener('click', (e) => {
      if (e.target.closest('.user-actions')) return;
      if (locked) return;
      toggleSelection(user.id);
    });

    // Star = whitelist toggle
    item.querySelector('.btn-star').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleWhitelist(user.id, user.screen_name);
    });

    fragment.appendChild(item);
  }

  dom.userList.appendChild(fragment);
}

function toggleSelection(userId) {
  const user = allUsers.find(u => u.id === userId);
  if (user && isProtected(user)) return;
  if (selectedIds.has(userId)) selectedIds.delete(userId);
  else selectedIds.add(userId);
  updateSelectedCount();
  const checkbox = dom.userList.querySelector(`[data-user-id="${userId}"].user-checkbox`);
  if (checkbox) checkbox.classList.toggle('checked', selectedIds.has(userId));
}

async function toggleWhitelist(userId, screenName) {
  if (whitelist.includes(userId)) {
    whitelist = await Storage.removeFromWhitelist(userId);
  } else {
    whitelist = await Storage.addToWhitelist(userId);
    selectedIds.delete(userId);
  }
  renderUserList();
  updateSelectedCount();
}

function selectAllVisible() {
  for (const user of filteredUsers) {
    if (!isProtected(user)) selectedIds.add(user.id);
  }
  updateSelectedCount();
  renderUserList();
}

function deselectAll() {
  selectedIds.clear();
  updateSelectedCount();
  renderUserList();
}

// ─── Unfollow ────────────────────────────────────────────────────────────────
async function startUnfollow() {
  dom.confirmModal.classList.add('hidden');
  dom.sectionResults.classList.add('hidden');
  dom.sectionUnfollow.classList.remove('hidden');
  dom.unfollowLog.innerHTML = '';
  dom.btnPauseUnfollow.textContent = 'Pause';

  // Final guard: never unfollow a protected (whitelisted / interacted) account
  const usersToUnfollow = allUsers.filter(u => selectedIds.has(u.id) && !isProtected(u));
  dom.unfollowProgressText.textContent = `0 / ${usersToUnfollow.length}`;
  dom.unfollowProgressFill.style.width = '0%';

  chrome.runtime.sendMessage({
    type: 'START_UNFOLLOW',
    users: usersToUnfollow,
    settings: {
      minDelay: settings.minDelay,
      maxDelay: settings.maxDelay,
      dailyLimit: settings.dailyLimit,
    },
  });
}

function togglePauseUnfollow() {
  const btn = dom.btnPauseUnfollow;
  if (btn.textContent === 'Pause') {
    chrome.runtime.sendMessage({ type: 'PAUSE_UNFOLLOW' });
    btn.textContent = 'Resume';
  } else {
    chrome.runtime.sendMessage({ type: 'RESUME_UNFOLLOW' });
    btn.textContent = 'Pause';
  }
}

function cancelUnfollow() {
  chrome.runtime.sendMessage({ type: 'CANCEL_UNFOLLOW' });
}

// ─── Background Message Handler ──────────────────────────────────────────────
function handleBackgroundMessage(msg) {
  if (msg.type === 'FOLLOWING_PROGRESS') {
    dom.progressText.textContent = `Fetching page ${msg.page}...`;
    dom.progressCount.textContent = `${msg.count} accounts`;
    return;
  }

  if (msg.type === 'INTERACTIONS_PROGRESS') {
    dom.progressCount.textContent = `${msg.count || 0} interacted found`;
    return;
  }

  if (msg.type === 'rate_limited') {
    addLogEntry('wait', `Rate limited — waiting ${Math.round(msg.wait / 1000)}s…`);
    return;
  }

  if (msg.type === 'unfollow_progress') {
    const { progress } = msg;
    const pct = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
    dom.unfollowProgressText.textContent = `${progress.done} / ${progress.total}`;
    dom.unfollowProgressFill.style.width = `${pct}%`;
    return;
  }

  if (msg.type === 'unfollow_success') {
    const { user, progress } = msg;
    addLogEntry('success', `Unfollowed @${user.screen_name}`);
    const pct = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
    dom.unfollowProgressText.textContent = `${progress.done} / ${progress.total}`;
    dom.unfollowProgressFill.style.width = `${pct}%`;
    selectedIds.delete(user.id);
    allUsers = allUsers.filter(u => u.id !== user.id);
    refreshDailyStat();
    return;
  }

  if (msg.type === 'unfollow_error') {
    addLogEntry('error', `Failed: @${msg.user.screen_name} — ${msg.error}`);
    return;
  }

  if (msg.type === 'unfollow_auth_error') {
    addLogEntry('error', `Paused: ${msg.error}. Refresh x.com, then Resume.`);
    dom.btnPauseUnfollow.textContent = 'Resume';
    return;
  }

  if (msg.type === 'unfollow_capped') {
    addLogEntry('wait', `Daily limit reached (${msg.count}/${msg.limit}). Paused — Resume tomorrow or raise the limit in Settings.`);
    dom.btnPauseUnfollow.textContent = 'Resume';
    refreshDailyStat();
    return;
  }

  if (msg.type === 'unfollow_waiting') {
    addLogEntry('wait', `Waiting ${Math.round(msg.delay / 1000)}s...`);
    return;
  }

  if (msg.type === 'unfollow_complete' || msg.type === 'unfollow_cancelled') {
    const label = msg.type === 'unfollow_complete' ? 'Complete!' : 'Cancelled';
    addLogEntry('success', label);
    dom.btnPauseUnfollow.textContent = 'Pause';
    Storage.saveCachedData(allUsers);
    setTimeout(() => {
      dom.sectionUnfollow.classList.add('hidden');
      dom.sectionResults.classList.remove('hidden');
      updateStats();
      updateFilterCounts();
      renderUserList();
      refreshDailyStat();
    }, 2000);
    return;
  }
}

function addLogEntry(type, text) {
  const entry = document.createElement('div');
  entry.className = `log-entry log-${type}`;
  const icon = type === 'success' ? '✓' : type === 'error' ? '✗' : '⏳';
  entry.textContent = `${icon} ${text}`;
  dom.unfollowLog.appendChild(entry);
  dom.unfollowLog.scrollTop = dom.unfollowLog.scrollHeight;
}

// ─── History (re-follow / undo) ──────────────────────────────────────────────
async function openHistory() {
  await renderHistory();
  dom.historyModal.classList.remove('hidden');
}

async function renderHistory() {
  const history = await Storage.getHistory();
  const container = dom.historyContainer;
  if (!history.length) {
    container.innerHTML = '<p class="empty-msg">No unfollow history yet.</p>';
    return;
  }
  container.innerHTML = '';
  for (const e of history) {
    const item = document.createElement('div');
    item.className = 'history-item';
    item.innerHTML = `
      <img class="history-avatar" src="${escapeHtml(e.avatar || '')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <div class="history-info">
        <div class="user-name">${escapeHtml(e.name || '')}</div>
        <div class="user-handle">@${escapeHtml(e.screen_name)} <span class="pill-time">${getTimeAgo(new Date(e.at))}</span></div>
      </div>
      <button class="btn-sm btn-outline btn-refollow" data-id="${e.id}">Follow back</button>
    `;
    item.querySelector('.btn-refollow').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = '…';
      const res = await sendMsg({ type: 'REFOLLOW_USER', user: { id: e.id } });
      if (res?.ok) {
        item.remove();
        if (!dom.historyContainer.children.length) {
          dom.historyContainer.innerHTML = '<p class="empty-msg">No unfollow history yet.</p>';
        }
      } else {
        btn.disabled = false;
        btn.textContent = 'Retry';
      }
    });
    container.appendChild(item);
  }
}

async function clearHistory() {
  await Storage.clearHistory();
  await renderHistory();
}

// ─── Settings ────────────────────────────────────────────────────────────────
function openSettings() {
  dom.settingMinDelay.value = settings.minDelay;
  dom.settingMaxDelay.value = settings.maxDelay;
  dom.settingInactiveDays.value = settings.inactiveDays;
  dom.settingDailyLimit.value = settings.dailyLimit ?? 200;
  dom.settingProtectInteracted.checked = !!settings.protectInteracted;
  renderWhitelist();
  dom.settingsModal.classList.remove('hidden');
}

async function saveSettings() {
  settings.minDelay = parseInt(dom.settingMinDelay.value) || 3;
  settings.maxDelay = parseInt(dom.settingMaxDelay.value) || 8;
  settings.inactiveDays = parseInt(dom.settingInactiveDays.value) || 30;
  const rawLimit = parseInt(dom.settingDailyLimit.value);
  settings.dailyLimit = isNaN(rawLimit) ? 0 : Math.max(0, rawLimit);

  const wasProtect = settings.protectInteracted;
  settings.protectInteracted = dom.settingProtectInteracted.checked;

  if (settings.minDelay > settings.maxDelay) {
    settings.maxDelay = settings.minDelay + 1;
    dom.settingMaxDelay.value = settings.maxDelay;
  }

  await Storage.saveSettings(settings);
  dom.inactiveDays.value = settings.inactiveDays;
  dom.settingsModal.classList.add('hidden');
  refreshDailyStat();

  // React to the interaction-protection toggle
  if (settings.protectInteracted !== wasProtect) {
    if (!settings.protectInteracted) {
      // Turned off — drop the filter chip if it was active
      activeFilters.delete('interacted');
      dom.chipInteracted.classList.remove('active');
    }
    dom.chipInteracted.classList.toggle('hidden', !settings.protectInteracted);

    // If turned on and we already have a list loaded, scan now
    if (settings.protectInteracted && allUsers.length && authTokens?.userId) {
      dom.chipInteracted.querySelector('.chip-count').textContent = '…';
      try {
        const r = await sendMsg({ type: 'FETCH_INTERACTIONS', userId: authTokens.userId });
        if (r?.ok) {
          interactedIds = new Set(r.ids);
          await Storage.set('interactedIds', { ids: r.ids, at: Date.now() });
        }
      } catch (e) { console.warn('[X Unfollower] interaction scan failed:', e); }
    }
    if (allUsers.length) {
      applyInteractionMarks();
      updateFilterCounts();
      renderUserList();
    }
  }
}

function renderWhitelist() {
  const container = dom.whitelistContainer;
  if (whitelist.length === 0) {
    container.innerHTML = '<p class="empty-msg">No whitelisted accounts. Click the ☆ star on any account to whitelist it.</p>';
    return;
  }
  container.innerHTML = '';
  for (const userId of whitelist) {
    const user = allUsers.find(u => u.id === userId);
    const label = user ? `@${user.screen_name}` : userId;
    const item = document.createElement('div');
    item.className = 'whitelist-item';
    item.innerHTML = `
      <span>${escapeHtml(label)}</span>
      <button class="whitelist-remove" data-id="${userId}">&times; Remove</button>
    `;
    item.querySelector('.whitelist-remove').addEventListener('click', async () => {
      whitelist = await Storage.removeFromWhitelist(userId);
      renderWhitelist();
      if (allUsers.length) renderUserList();
    });
    container.appendChild(item);
  }
}

// ─── Utilities ───────────────────────────────────────────────────────────────
function sendMsg(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(response);
    });
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function getTimeAgo(date) {
  const now = new Date();
  const diffMs = now - date;
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays < 1) return 'today';
  if (diffDays === 1) return '1d ago';
  if (diffDays < 30) return `${diffDays}d ago`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)}mo ago`;
  return `${Math.floor(diffDays / 365)}y ago`;
}
