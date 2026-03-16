/**
 * X Unfollower — Popup UI Logic
 * Orchestrates user interaction, data fetching, display, and batch unfollow.
 */

// ─── State ───────────────────────────────────────────────────────────────────
let allUsers = [];             // Full fetched list
let filteredUsers = [];        // Currently displayed (after tab filter + sort)
let selectedIds = new Set();   // Set of user IDs selected for unfollow
let whitelist = [];            // User IDs that are protected
let settings = { inactiveDays: 30, minDelay: 3, maxDelay: 8 };
let activeTab = 'all';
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
  btnSettings:      $('#btnSettings'),
  btnExport:        $('#btnExport'),
  sectionProgress:  $('#sectionProgress'),
  progressText:     $('#progressText'),
  progressCount:    $('#progressCount'),
  progressFill:     $('#progressFill'),
  sectionResults:   $('#sectionResults'),
  statsFollowing:   $('#statsFollowing'),
  statsSelected:    $('#statsSelected'),
  tabAll:           $('#tabAll'),
  tabInactive:      $('#tabInactive'),
  tabActive:        $('#tabActive'),
  tabNonMutual:     $('#tabNonMutual'),
  btnSelectInactive:$('#btnSelectInactive'),
  btnDeselectAll:   $('#btnDeselectAll'),
  sortSelect:       $('#sortSelect'),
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
  whitelistContainer: $('#whitelistContainer'),
  btnSaveSettings:  $('#btnSaveSettings'),
  btnCloseSettings: $('#btnCloseSettings'),
  confirmModal:     $('#confirmModal'),
  confirmCount:     $('#confirmCount'),
  btnConfirmCancel: $('#btnConfirmCancel'),
  btnConfirmProceed:$('#btnConfirmProceed'),
  btnDismissDisclaimer: $('#btnDismissDisclaimer'),
};

// ─── Initialization ──────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // Load settings
  settings = await Storage.getSettings();
  whitelist = await Storage.getWhitelist();
  dom.inactiveDays.value = settings.inactiveDays;

  // Check if disclaimer was dismissed
  const dismissed = await Storage.get('disclaimerDismissed', false);
  if (dismissed) dom.disclaimer.classList.add('hidden');

  // Check auth
  await checkConnection();

  // Bind events
  bindEvents();

  // Listen for background messages (progress updates)
  chrome.runtime.onMessage.addListener(handleBackgroundMessage);

  // Restore cached data so we don't re-fetch on every popup open
  await restoreFromCache();
});

// ─── Cache Restore ───────────────────────────────────────────────────────────
async function restoreFromCache() {
  const cached = await Storage.getCachedData();
  if (!cached || !cached.users || cached.users.length === 0) return;

  allUsers = cached.users;
  const ageMs = Date.now() - (cached.timestamp || 0);
  const ageMin = Math.floor(ageMs / 60000);
  const ageStr = ageMin < 60
    ? `${ageMin}m ago`
    : ageMin < 1440
      ? `${Math.floor(ageMin / 60)}h ago`
      : `${Math.floor(ageMin / 1440)}d ago`;

  // Show results from cache
  dom.sectionResults.classList.remove('hidden');
  dom.btnExport.disabled = false;

  updateStats();
  updateTabCounts();
  renderUserList();

  dom.statusText.textContent = `${allUsers.length} loaded`;

  // Update the load button to show it's cached
  dom.btnLoadFollowing.innerHTML = `
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg>
    Reload Following <span style="font-weight:400;font-size:12px;opacity:0.6">(cached ${ageStr})</span>
  `;
}

// ─── Auth / Connection ───────────────────────────────────────────────────────
async function checkConnection() {
  // Strategy 1: Try the active tab first
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab && (activeTab.url?.includes('x.com') || activeTab.url?.includes('twitter.com'))) {
      const response = await chrome.tabs.sendMessage(activeTab.id, { type: 'REQUEST_TOKENS' });
      if (response?.ok) {
        authTokens = response.tokens;
        showConnected(authTokens.userId);
        chrome.runtime.sendMessage({ type: 'AUTH_TOKENS', tokens: authTokens });
        return;
      }
    }
  } catch (e) { /* content script not ready on active tab */ }

  // Strategy 2: Search ALL open X/Twitter tabs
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

  // Strategy 3: Check if background already has tokens from a previous content script message
  try {
    const res = await sendMsg({ type: 'GET_AUTH_STATUS' });
    if (res?.authenticated) {
      dom.connectInfo.classList.add('hidden');
      dom.connectInfoOk.classList.remove('hidden');
      dom.connectedUser.textContent = 'authenticated';
      return;
    }
  } catch (e) { /* background not ready */ }

  // Strategy 4: If still not connected, try to programmatically inject and retry
  try {
    const xTabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
    if (xTabs.length > 0) {
      // Ask background to inject content script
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
  dom.btnSettings.addEventListener('click', openSettings);
  dom.btnCloseSettings.addEventListener('click', () => dom.settingsModal.classList.add('hidden'));
  dom.btnSaveSettings.addEventListener('click', saveSettings);

  dom.btnExport.addEventListener('click', () => {
    if (allUsers.length) exportToCSV(allUsers);
  });

  // Tabs
  $$('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      activeTab = tab.dataset.tab;
      $$('.tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      renderUserList();
    });
  });

  dom.btnSelectInactive.addEventListener('click', selectAllInactive);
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
    const result = await sendMsg({
      type: 'FETCH_FOLLOWING',
      userId: authTokens.userId,
    });

    if (!result.ok) throw new Error(result.error);
    allUsers = result.users;

    // v1.1 API includes last tweet inline — extract activity from it
    dom.progressText.textContent = 'Analyzing activity...';
    dom.progressFill.style.width = '50%';
    analyzeActivityFromInlineData();

    dom.progressText.textContent = 'Checking mutuals...';
    dom.progressFill.style.width = '60%';

    // Check mutuals in batches
    await checkAllMutuals();
    dom.progressFill.style.width = '80%';

    // For users where inline status was missing, check individually
    dom.progressText.textContent = 'Checking remaining activity...';
    await checkRemainingActivity();
    dom.progressFill.style.width = '100%';

    // Cache data
    await Storage.saveCachedData(allUsers);

    // Show results
    dom.sectionProgress.classList.add('hidden');
    dom.sectionResults.classList.remove('hidden');
    dom.btnExport.disabled = false;

    updateStats();
    updateTabCounts();
    renderUserList();

    dom.statusText.textContent = `${allUsers.length} loaded`;

    // Update button to show "Reload" with fresh timestamp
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
          if (result.results[user.id]) {
            user.followsBack = result.results[user.id].followsBack;
          }
        }
      }
    } catch (e) {
      console.warn('[X Unfollower] Mutual check batch failed:', e);
    }
  }
}

// ─── Activity: Extract from inline data (v1.1 includes last tweet) ──────────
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

    // v1.1 /friends/list includes the user's last status inline
    if (user.lastTweetRaw && user.lastTweetRaw.created_at) {
      const lastDate = new Date(user.lastTweetRaw.created_at);
      user.lastTweetDate = lastDate.toISOString();
      user.lastTweetAgo = getTimeAgo(lastDate);
      user.activityStatus = lastDate < cutoffDate ? 'inactive' : 'active';
    } else {
      // No inline status — will check individually later
      user.activityStatus = 'needs_check';
    }
  }
}

// ─── Activity: Check remaining users that had no inline data ────────────────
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

    if (checked % 5 === 0) {
      await new Promise(r => setTimeout(r, randomInt(500, 1500)));
    }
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

function updateTabCounts() {
  const counts = { all: allUsers.length, inactive: 0, active: 0, nonmutual: 0 };
  for (const u of allUsers) {
    if (u.activityStatus === 'inactive' || u.activityStatus === 'no_tweets') counts.inactive++;
    if (u.activityStatus === 'active') counts.active++;
    if (!u.followsBack) counts.nonmutual++;
  }
  dom.tabAll.querySelector('.tab-count').textContent = counts.all;
  dom.tabInactive.querySelector('.tab-count').textContent = counts.inactive;
  dom.tabActive.querySelector('.tab-count').textContent = counts.active;
  dom.tabNonMutual.querySelector('.tab-count').textContent = counts.nonmutual;
}

function filterUsers() {
  let list = [...allUsers];

  // Tab filter
  if (activeTab === 'inactive') {
    list = list.filter(u => u.activityStatus === 'inactive' || u.activityStatus === 'no_tweets');
  } else if (activeTab === 'active') {
    list = list.filter(u => u.activityStatus === 'active');
  } else if (activeTab === 'nonmutual') {
    list = list.filter(u => !u.followsBack);
  }

  // Sort
  const sortVal = dom.sortSelect.value;
  list.sort((a, b) => {
    switch (sortVal) {
      case 'inactive-first':
        return activityScore(a) - activityScore(b);
      case 'active-first':
        return activityScore(b) - activityScore(a);
      case 'name-az':
        return a.name.localeCompare(b.name);
      case 'name-za':
        return b.name.localeCompare(a.name);
      case 'followers-low':
        return a.followers - b.followers;
      case 'followers-high':
        return b.followers - a.followers;
      default:
        return 0;
    }
  });

  return list;
}

function activityScore(user) {
  if (user.activityStatus === 'no_tweets') return 0;
  if (user.activityStatus === 'inactive') return 1;
  if (user.activityStatus === 'unknown') return 2;
  return 3; // active
}

function renderUserList() {
  filteredUsers = filterUsers();
  dom.userList.innerHTML = '';

  if (filteredUsers.length === 0) {
    dom.userList.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:20px;">No accounts found</p>';
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const user of filteredUsers) {
    const isSelected = selectedIds.has(user.id);
    const isWhitelisted = whitelist.includes(user.id);

    const item = document.createElement('div');
    item.className = 'user-item';
    item.dataset.userId = user.id;

    // Checkbox
    const checkboxClass = isWhitelisted ? 'user-checkbox whitelisted' : (isSelected ? 'user-checkbox checked' : 'user-checkbox');

    // Status pill
    let statusHTML = '';
    if (user.activityStatus === 'no_tweets') {
      statusHTML = '<span class="pill pill-red">No tweets</span>';
    } else if (user.activityStatus === 'inactive') {
      statusHTML = `<span class="pill pill-yellow">Inactive</span><span class="pill-time">${user.lastTweetAgo || ''}</span>`;
    } else if (user.activityStatus === 'active') {
      statusHTML = '<span class="pill pill-green">Active</span>';
    }

    // Mutual badge
    let mutualHTML = '';
    if (user.followsBack === true) {
      mutualHTML = '<span class="mutual-badge">Follows you</span>';
    } else if (user.followsBack === false) {
      mutualHTML = '<span class="mutual-badge" style="color:var(--accent-orange)">Not following back</span>';
    }

    item.innerHTML = `
      <div class="${checkboxClass}" data-user-id="${user.id}"></div>
      <img class="user-avatar" src="${escapeHtml(user.avatar || '')}" alt="" loading="lazy" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22><rect width=%2240%22 height=%2240%22 fill=%22%231d1f23%22/></svg>'">
      <div class="user-info">
        <div class="user-name">${escapeHtml(user.name)}</div>
        <div class="user-handle">@${escapeHtml(user.screen_name)}</div>
      </div>
      <div class="user-status">
        ${statusHTML}
        ${mutualHTML}
      </div>
    `;

    // Click handler for checkbox
    item.addEventListener('click', (e) => {
      if (isWhitelisted) return;
      toggleSelection(user.id);
    });

    // Right-click for whitelist
    item.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      toggleWhitelist(user.id, user.screen_name);
    });

    fragment.appendChild(item);
  }

  dom.userList.appendChild(fragment);
}

function toggleSelection(userId) {
  if (whitelist.includes(userId)) return;
  if (selectedIds.has(userId)) {
    selectedIds.delete(userId);
  } else {
    selectedIds.add(userId);
  }
  updateSelectedCount();
  // Update checkbox visual
  const checkbox = dom.userList.querySelector(`[data-user-id="${userId}"].user-checkbox`);
  if (checkbox) {
    checkbox.classList.toggle('checked', selectedIds.has(userId));
  }
}

async function toggleWhitelist(userId, screenName) {
  if (whitelist.includes(userId)) {
    whitelist = await Storage.removeFromWhitelist(userId);
  } else {
    whitelist = await Storage.addToWhitelist(userId);
    selectedIds.delete(userId); // Remove from selection if whitelisted
  }
  renderUserList();
  updateSelectedCount();
}

function selectAllInactive() {
  for (const user of allUsers) {
    if ((user.activityStatus === 'inactive' || user.activityStatus === 'no_tweets') && !whitelist.includes(user.id)) {
      selectedIds.add(user.id);
    }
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

  const usersToUnfollow = allUsers.filter(u => selectedIds.has(u.id));
  dom.unfollowProgressText.textContent = `0 / ${usersToUnfollow.length}`;
  dom.unfollowProgressFill.style.width = '0%';

  chrome.runtime.sendMessage({
    type: 'START_UNFOLLOW',
    users: usersToUnfollow,
    settings: { minDelay: settings.minDelay, maxDelay: settings.maxDelay },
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

    // Remove from our local lists
    selectedIds.delete(user.id);
    allUsers = allUsers.filter(u => u.id !== user.id);
    return;
  }

  if (msg.type === 'unfollow_error') {
    addLogEntry('error', `Failed: @${msg.user.screen_name} — ${msg.error}`);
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

    // After a moment, switch back to results
    setTimeout(() => {
      dom.sectionUnfollow.classList.add('hidden');
      dom.sectionResults.classList.remove('hidden');
      updateStats();
      updateTabCounts();
      renderUserList();
    }, 2000);
    return;
  }
}

function addLogEntry(type, text) {
  const entry = document.createElement('div');
  entry.className = `log-entry log-${type}`;
  const icon = type === 'success' ? '\u2713' : type === 'error' ? '\u2717' : '\u23F3';
  entry.textContent = `${icon} ${text}`;
  dom.unfollowLog.appendChild(entry);
  dom.unfollowLog.scrollTop = dom.unfollowLog.scrollHeight;
}

// ─── Settings ────────────────────────────────────────────────────────────────
function openSettings() {
  dom.settingMinDelay.value = settings.minDelay;
  dom.settingMaxDelay.value = settings.maxDelay;
  dom.settingInactiveDays.value = settings.inactiveDays;
  renderWhitelist();
  dom.settingsModal.classList.remove('hidden');
}

async function saveSettings() {
  settings.minDelay = parseInt(dom.settingMinDelay.value) || 3;
  settings.maxDelay = parseInt(dom.settingMaxDelay.value) || 8;
  settings.inactiveDays = parseInt(dom.settingInactiveDays.value) || 30;

  if (settings.minDelay > settings.maxDelay) {
    settings.maxDelay = settings.minDelay + 1;
    dom.settingMaxDelay.value = settings.maxDelay;
  }

  await Storage.saveSettings(settings);
  dom.inactiveDays.value = settings.inactiveDays;
  dom.settingsModal.classList.add('hidden');
}

function renderWhitelist() {
  const container = dom.whitelistContainer;
  if (whitelist.length === 0) {
    container.innerHTML = '<p class="empty-msg">No whitelisted accounts. Right-click any account to whitelist it.</p>';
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
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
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
  if (diffDays < 365) {
    const months = Math.floor(diffDays / 30);
    return `${months}mo ago`;
  }
  const years = Math.floor(diffDays / 365);
  return `${years}y ago`;
}
