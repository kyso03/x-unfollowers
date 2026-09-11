/**
 * X Unfollower — Background Service Worker
 * Uses X's internal REST v1.1 API (stable) instead of GraphQL (IDs change frequently).
 *
 * MV3 service workers can be terminated at any time. To survive that, the
 * batch-unfollow queue, progress, auth tokens and daily counter all live in
 * chrome.storage.local, and the worker resumes an in-flight batch on startup /
 * via a keep-alive alarm.
 */

// ─── State (memory is a cache; storage is the source of truth) ────────────────
let authTokens = null;        // { csrf, bearer, cookie, userId }
let running = false;          // in-memory guard so only one queue loop runs

const KEEPALIVE_ALARM = 'unfollow-keepalive';

// ─── Storage helpers ──────────────────────────────────────────────────────────
function getStored(key, fallback = null) {
  return new Promise(r => chrome.storage.local.get(key, o =>
    r(o[key] !== undefined ? o[key] : fallback)));
}
function setStored(key, value) {
  return new Promise(r => chrome.storage.local.set({ [key]: value }, r));
}
function clearStored(key) {
  return new Promise(r => chrome.storage.local.remove(key, r));
}

// ─── Misc helpers ─────────────────────────────────────────────────────────────
function randomDelay(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
function broadcast(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {}); // ignore "no receiver"
}
function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

// ─── Auth ─────────────────────────────────────────────────────────────────────
async function ensureAuth() {
  if (!authTokens) authTokens = await getStored('authTokens', null);
  if (!authTokens || !authTokens.csrf) {
    throw new Error('Not authenticated — open x.com in a tab first');
  }
  return authTokens;
}

function makeHeaders() {
  return {
    'authorization':         authTokens.bearer,
    'x-csrf-token':          authTokens.csrf,
    'x-twitter-auth-type':   'OAuth2Session',
    'x-twitter-active-user': 'yes',
    'content-type':          'application/json',
    'cookie':                authTokens.cookie,
  };
}

class AuthError extends Error {}

// ─── Fetch with bounded backoff (429 + transient network) ─────────────────────
async function apiFetch(url, options = {}, cfg = {}) {
  const maxRetries = cfg.maxRetries ?? 4;
  const baseMin = cfg.baseMin ?? 45000;
  const baseMax = cfg.baseMax ?? 75000;
  let attempt = 0;

  while (true) {
    let res;
    try {
      res = await fetch(url, { ...options, credentials: 'include' });
    } catch (netErr) {
      // Transient network failure — retry a few times then give up
      if (attempt++ >= maxRetries) throw new Error(`Network error: ${netErr.message}`);
      await sleep(randomDelay(2000, 5000) * attempt);
      continue;
    }

    if (res.status === 429) {
      if (attempt++ >= maxRetries) {
        throw new Error('Rate limited (429) — X is throttling. Try again later.');
      }
      const wait = randomDelay(baseMin, baseMax) * attempt;
      console.warn(`[X Unfollower] 429 — backing off ${Math.round(wait / 1000)}s (attempt ${attempt})`);
      broadcast({ type: 'rate_limited', wait });
      await sleep(wait);
      continue;
    }

    return res;
  }
}

// ─── API: Fetch Following List (REST v1.1, paginated) ───────────────────────
async function fetchFollowingPage(userId, cursor) {
  await ensureAuth();
  const params = new URLSearchParams({
    user_id: userId,
    count: '200',
    skip_status: 'false',
    include_user_entities: 'true',
  });
  if (cursor && cursor !== '-1') params.set('cursor', cursor);

  const url = `https://x.com/i/api/1.1/friends/list.json?${params}`;
  const res = await apiFetch(url, { headers: makeHeaders() });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Following API error ${res.status}: ${text.substring(0, 200)}`);
  }
  return res.json();
}

async function fetchAllFollowing(userId, sendProgress) {
  const allUsers = [];
  let cursor = '-1';
  let page = 0;

  while (true) {
    page++;
    sendProgress({ phase: 'following', page, count: allUsers.length });

    const json = await fetchFollowingPage(userId, cursor);
    const users = json.users || [];

    for (const u of users) {
      allUsers.push({
        id:              u.id_str,
        name:            u.name || '',
        screen_name:     u.screen_name || '',
        avatar:          (u.profile_image_url_https || '').replace('_normal', '_200x200'),
        followers:       u.followers_count || 0,
        following_count: u.friends_count || 0,
        statuses:        u.statuses_count || 0,
        protected:       u.protected || false,
        verified:        u.verified || u.is_blue_verified || false,
        description:     u.description || '',
        created_at:      u.created_at || '',
        lastTweetRaw:    u.status || null,
      });
    }

    const nextCursor = json.next_cursor_str || '0';
    if (nextCursor === '0' || users.length === 0) break;
    cursor = nextCursor;

    await sleep(randomDelay(1500, 3000));
  }

  return allUsers;
}

// ─── API: Fetch user's last tweet (REST v1.1) ──────────────────────────────
async function fetchUserLastTweet(userId) {
  await ensureAuth();
  const params = new URLSearchParams({
    user_id: userId,
    count: '1',
    include_rts: 'true',
    tweet_mode: 'extended',
  });
  const url = `https://x.com/i/api/1.1/statuses/user_timeline.json?${params}`;

  const res = await apiFetch(url, { headers: makeHeaders() }, { baseMin: 30000, baseMax: 60000 });
  if (res.status === 401 || res.status === 403) return null; // protected or suspended
  if (!res.ok) return null;

  const tweets = await res.json();
  if (Array.isArray(tweets) && tweets.length > 0) {
    return tweets[0].created_at ? new Date(tweets[0].created_at) : null;
  }
  return null;
}

// ─── API: follow / unfollow (REST v1.1) ─────────────────────────────────────
async function friendshipAction(kind, userId) {
  // kind: 'create' (follow) | 'destroy' (unfollow)
  await ensureAuth();
  const url = `https://x.com/i/api/1.1/friendships/${kind}.json`;
  const headers = makeHeaders();
  headers['content-type'] = 'application/x-www-form-urlencoded';

  const res = await apiFetch(url, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ user_id: userId }).toString(),
  }, { baseMin: 60000, baseMax: 120000 });

  if (res.status === 401 || res.status === 403) {
    throw new AuthError(`Auth expired (${res.status}) — reconnect x.com`);
  }
  if (!res.ok) throw new Error(`${kind} failed: ${res.status}`);
  return res.json();
}

// ─── API: Mutual check (REST v1.1, batch) ───────────────────────────────────
async function checkMutuals(userIds) {
  await ensureAuth();
  const results = {};

  for (let i = 0; i < userIds.length; i += 100) {
    const chunk = userIds.slice(i, i + 100);
    const url = `https://x.com/i/api/1.1/friendships/lookup.json?user_id=${chunk.join(',')}`;
    const res = await apiFetch(url, { headers: makeHeaders() });

    if (!res.ok) {
      console.warn(`[X Unfollower] Mutual check failed: ${res.status}`);
      continue;
    }
    const json = await res.json();
    for (const entry of json) {
      const connections = entry.connections || [];
      results[entry.id_str] = {
        followsBack: connections.includes('followed_by'),
        blocking:    connections.includes('blocking'),
        muting:      connections.includes('muting'),
      };
    }
    await sleep(randomDelay(1000, 2000));
  }
  return results;
}

// ─── API: Build "accounts I've interacted with" set ─────────────────────────
// Sources: my replies + mentions (my timeline), my likes, and DM participants.
// These accounts get auto-protected from unfollow when the option is enabled.
async function fetchInteractions(myUserId, sendProgress) {
  await ensureAuth();
  const ids = new Set();

  // 1. My own tweets → who I replied to + who I mentioned
  let maxId = null;
  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({
      user_id: myUserId, count: '200', include_rts: 'false',
      tweet_mode: 'extended', exclude_replies: 'false',
    });
    if (maxId) params.set('max_id', maxId);
    const res = await apiFetch(
      `https://x.com/i/api/1.1/statuses/user_timeline.json?${params}`,
      { headers: makeHeaders() }, { baseMin: 30000, baseMax: 60000 });
    if (!res.ok) break;
    const tweets = await res.json().catch(() => null);
    if (!Array.isArray(tweets) || tweets.length === 0) break;
    for (const t of tweets) {
      if (t.in_reply_to_user_id_str) ids.add(t.in_reply_to_user_id_str);
      for (const m of (t.entities?.user_mentions || [])) if (m.id_str) ids.add(m.id_str);
    }
    sendProgress?.({ phase: 'interactions', source: 'tweets', page: page + 1, count: ids.size });
    const last = tweets[tweets.length - 1];
    if (!last?.id_str || tweets.length < 200) break;
    try { maxId = (BigInt(last.id_str) - 1n).toString(); } catch { break; }
    await sleep(randomDelay(1500, 3000));
  }

  // 2. My likes → authors of tweets I liked
  maxId = null;
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({ user_id: myUserId, count: '200', tweet_mode: 'extended' });
    if (maxId) params.set('max_id', maxId);
    const res = await apiFetch(
      `https://x.com/i/api/1.1/favorites/list.json?${params}`,
      { headers: makeHeaders() }, { baseMin: 30000, baseMax: 60000 });
    if (!res.ok) break;
    const tweets = await res.json().catch(() => null);
    if (!Array.isArray(tweets) || tweets.length === 0) break;
    for (const t of tweets) if (t.user?.id_str) ids.add(t.user.id_str);
    sendProgress?.({ phase: 'interactions', source: 'likes', page: page + 1, count: ids.size });
    const last = tweets[tweets.length - 1];
    if (!last?.id_str || tweets.length < 200) break;
    try { maxId = (BigInt(last.id_str) - 1n).toString(); } catch { break; }
    await sleep(randomDelay(1500, 3000));
  }

  // 3. DM participants (best-effort — endpoint/flags may change)
  try {
    const dmUrl = 'https://x.com/i/api/1.1/dm/inbox_initial_state.json'
      + '?include_groups=true&include_inbox_timelines=true&dm_users=true&tweet_mode=extended';
    const res = await apiFetch(dmUrl, { headers: makeHeaders() }, { baseMin: 30000, baseMax: 60000 });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      const usersMap = json?.inbox_initial_state?.users || json?.user_events?.users || {};
      for (const id of Object.keys(usersMap)) ids.add(id);
      sendProgress?.({ phase: 'interactions', source: 'dm', count: ids.size });
    }
  } catch (e) { /* DMs unavailable — skip */ }

  ids.delete(myUserId);
  return [...ids];
}

// ─── Daily cap ──────────────────────────────────────────────────────────────
async function getDaily() {
  const d = await getStored('dailyUnfollow', null);
  if (!d || d.date !== todayStr()) return { date: todayStr(), count: 0 };
  return d;
}
async function bumpDaily() {
  const d = await getDaily();
  d.count++;
  await setStored('dailyUnfollow', d);
  return d;
}

// ─── Batch Unfollow Engine (persistent + resumable) ──────────────────────────
async function startBatchUnfollow(users, settings) {
  const state = {
    active: true,
    paused: false,
    queue: users,
    done: 0,
    total: users.length,
    settings,
    current: null,
    startedAt: Date.now(),
  };
  await setStored('unfollowState', state);
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
  processQueue();
}

async function processQueue() {
  if (running) return;
  running = true;

  try {
    let state = await getStored('unfollowState', null);

    while (state && state.active && !state.paused && state.queue.length > 0) {
      const limit = state.settings.dailyLimit || 0;
      if (limit > 0) {
        const daily = await getDaily();
        if (daily.count >= limit) {
          state.paused = true;
          state.cappedAt = Date.now();
          await setStored('unfollowState', state);
          broadcast({
            type: 'unfollow_capped',
            limit,
            count: daily.count,
            progress: { done: state.done, total: state.total },
          });
          return;
        }
      }

      const user = state.queue[0];
      state.current = user;
      broadcast({
        type: 'unfollow_progress',
        user,
        progress: { done: state.done, total: state.total, current: user },
      });

      try {
        await friendshipAction('destroy', user.id);
        state.queue.shift();
        state.done++;
        await setStored('unfollowState', state);
        await bumpDaily();
        await addToHistory(user);
        broadcast({
          type: 'unfollow_success',
          user,
          progress: { done: state.done, total: state.total },
        });
      } catch (err) {
        if (err instanceof AuthError) {
          // Don't burn through the queue on an auth failure — pause and ask to reconnect
          state.paused = true;
          await setStored('unfollowState', state);
          broadcast({ type: 'unfollow_auth_error', error: err.message,
            progress: { done: state.done, total: state.total } });
          return;
        }
        // Other errors: skip this account and move on
        state.queue.shift();
        await setStored('unfollowState', state);
        broadcast({
          type: 'unfollow_error',
          user,
          error: err.message,
          progress: { done: state.done, total: state.total },
        });
      }

      // Re-read state so pause/cancel issued mid-iteration take effect
      state = await getStored('unfollowState', null);
      if (!state || !state.active || state.paused || state.queue.length === 0) break;

      const min = (state.settings.minDelay || 3) * 1000;
      const max = (state.settings.maxDelay || 8) * 1000;
      const delay = randomDelay(min, max);
      broadcast({ type: 'unfollow_waiting', delay,
        progress: { done: state.done, total: state.total } });
      await sleep(delay);

      state = await getStored('unfollowState', null);
    }

    // Loop ended — figure out why
    const finalState = await getStored('unfollowState', null);
    if (finalState && finalState.active && finalState.queue.length === 0) {
      broadcast({ type: 'unfollow_complete',
        progress: { done: finalState.done, total: finalState.total } });
      await clearStored('unfollowState');
      chrome.alarms.clear(KEEPALIVE_ALARM);
    } else if (!finalState || !finalState.active) {
      // cancelled
      chrome.alarms.clear(KEEPALIVE_ALARM);
    }
    // if paused, keep state + alarm so it can resume
  } finally {
    running = false;
  }
}

async function addToHistory(user) {
  const list = await getStored('unfollowHistory', []);
  const filtered = list.filter(e => e.id !== user.id);
  filtered.unshift({
    id: user.id,
    screen_name: user.screen_name,
    name: user.name,
    avatar: user.avatar,
    at: Date.now(),
  });
  if (filtered.length > 500) filtered.length = 500;
  await setStored('unfollowHistory', filtered);
}

// ─── Resume after SW restart ─────────────────────────────────────────────────
async function resumeIfNeeded() {
  const state = await getStored('unfollowState', null);
  if (state && state.active && !state.paused && !running) {
    console.log('[X Unfollower] Resuming interrupted batch:', state.queue.length, 'left');
    processQueue();
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) resumeIfNeeded();
});
chrome.runtime.onStartup.addListener(resumeIfNeeded);
resumeIfNeeded(); // also on cold worker load

// ─── Programmatic injection on install/update ───────────────────────────────
async function injectIntoExistingTabs() {
  const tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
  for (const tab of tabs) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    } catch (e) {
      console.warn(`[X Unfollower] Could not inject into tab ${tab.id}:`, e.message);
    }
  }
}
chrome.runtime.onInstalled.addListener(() => injectIntoExistingTabs());
injectIntoExistingTabs();

// ─── Side Panel: open on extension icon click ───────────────────────────────
chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ windowId: tab.windowId });
});

// ─── Message Router ─────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'AUTH_TOKENS') {
    authTokens = msg.tokens;
    setStored('authTokens', msg.tokens).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'GET_AUTH_STATUS') {
    (async () => {
      if (!authTokens) authTokens = await getStored('authTokens', null);
      sendResponse({ authenticated: !!authTokens, userId: authTokens?.userId || null });
    })();
    return true;
  }

  if (msg.type === 'FETCH_FOLLOWING') {
    (async () => {
      try {
        const users = await fetchAllFollowing(msg.userId, (progress) => {
          broadcast({ type: 'FOLLOWING_PROGRESS', ...progress });
        });
        sendResponse({ ok: true, users });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'CHECK_ACTIVITY') {
    (async () => {
      try {
        const lastTweet = await fetchUserLastTweet(msg.userId);
        sendResponse({ ok: true, lastTweet: lastTweet ? lastTweet.toISOString() : null });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'CHECK_MUTUALS') {
    (async () => {
      try {
        const results = await checkMutuals(msg.userIds);
        sendResponse({ ok: true, results });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'START_UNFOLLOW') {
    startBatchUnfollow(msg.users, msg.settings);
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'PAUSE_UNFOLLOW') {
    (async () => {
      const state = await getStored('unfollowState', null);
      if (state) { state.paused = true; await setStored('unfollowState', state); }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'RESUME_UNFOLLOW') {
    (async () => {
      const state = await getStored('unfollowState', null);
      if (state) {
        state.paused = false;
        delete state.cappedAt;
        await setStored('unfollowState', state);
        chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
        processQueue();
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'CANCEL_UNFOLLOW') {
    (async () => {
      const state = await getStored('unfollowState', null);
      await clearStored('unfollowState');
      chrome.alarms.clear(KEEPALIVE_ALARM);
      broadcast({
        type: 'unfollow_cancelled',
        progress: { done: state?.done || 0, total: state?.total || 0 },
      });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'GET_UNFOLLOW_STATE') {
    (async () => {
      const state = await getStored('unfollowState', null);
      const daily = await getDaily();
      sendResponse({ ok: true, state, daily });
    })();
    return true;
  }

  if (msg.type === 'GET_DAILY') {
    (async () => sendResponse({ ok: true, daily: await getDaily() }))();
    return true;
  }

  if (msg.type === 'FETCH_INTERACTIONS') {
    (async () => {
      try {
        const ids = await fetchInteractions(msg.userId, (p) => {
          broadcast({ type: 'INTERACTIONS_PROGRESS', ...p });
        });
        sendResponse({ ok: true, ids });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'REFOLLOW_USER') {
    (async () => {
      try {
        await friendshipAction('create', msg.user.id);
        const list = (await getStored('unfollowHistory', [])).filter(e => e.id !== msg.user.id);
        await setStored('unfollowHistory', list);
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }
});
