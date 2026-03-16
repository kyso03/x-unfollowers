/**
 * X Unfollower — Background Service Worker
 * Uses X's internal REST v1.1 API (stable) instead of GraphQL (IDs change frequently).
 */

// ─── State ───────────────────────────────────────────────────────────────────
let authTokens = null;        // { csrf, bearer, cookie, userId }
let unfollowQueue = [];
let isUnfollowing = false;
let isPaused = false;
let unfollowProgress = { done: 0, total: 0, current: null };

// ─── Helpers ─────────────────────────────────────────────────────────────────
function randomDelay(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function makeHeaders() {
  if (!authTokens) throw new Error('Not authenticated — open x.com first');
  return {
    'authorization':         authTokens.bearer,
    'x-csrf-token':          authTokens.csrf,
    'x-twitter-auth-type':   'OAuth2Session',
    'x-twitter-active-user': 'yes',
    'content-type':          'application/json',
    'cookie':                authTokens.cookie,
  };
}

// ─── API: Fetch Following List (REST v1.1, paginated) ───────────────────────
async function fetchFollowingPage(userId, cursor) {
  const params = new URLSearchParams({
    user_id: userId,
    count: '200',           // v1.1 allows up to 200
    skip_status: 'false',   // include last tweet info
    include_user_entities: 'true',
  });
  if (cursor && cursor !== '-1') {
    params.set('cursor', cursor);
  }

  const url = `https://x.com/i/api/1.1/friends/list.json?${params}`;
  console.log('[X Unfollower] Fetching:', url);

  const res = await fetch(url, { headers: makeHeaders(), credentials: 'include' });

  if (res.status === 429) {
    const wait = randomDelay(60000, 90000);
    console.warn(`[X Unfollower] Rate limited. Waiting ${Math.round(wait / 1000)}s...`);
    await sleep(wait);
    return fetchFollowingPage(userId, cursor);
  }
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
        // v1.1 includes last tweet status inline — extract it
        lastTweetRaw:    u.status || null,
      });
    }

    // next_cursor_str is "0" when there are no more pages
    const nextCursor = json.next_cursor_str || '0';
    if (nextCursor === '0' || users.length === 0) break;
    cursor = nextCursor;

    // Delay between pages to stay safe
    await sleep(randomDelay(1500, 3000));
  }

  return allUsers;
}

// ─── API: Fetch user's last tweet (REST v1.1) ──────────────────────────────
async function fetchUserLastTweet(userId) {
  const params = new URLSearchParams({
    user_id: userId,
    count: '1',
    include_rts: 'true',
    tweet_mode: 'extended',
  });
  const url = `https://x.com/i/api/1.1/statuses/user_timeline.json?${params}`;

  const res = await fetch(url, { headers: makeHeaders(), credentials: 'include' });
  if (res.status === 429) {
    await sleep(randomDelay(30000, 60000));
    return fetchUserLastTweet(userId);
  }
  if (res.status === 401 || res.status === 403) return null; // protected or suspended
  if (!res.ok) return null;

  const tweets = await res.json();
  if (Array.isArray(tweets) && tweets.length > 0) {
    return tweets[0].created_at ? new Date(tweets[0].created_at) : null;
  }
  return null;
}

// ─── API: Unfollow (REST v1.1) ──────────────────────────────────────────────
async function unfollowUser(userId) {
  const url = 'https://x.com/i/api/1.1/friendships/destroy.json';
  const body = new URLSearchParams({ user_id: userId });

  const headers = makeHeaders();
  headers['content-type'] = 'application/x-www-form-urlencoded';

  const res = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: body.toString(),
  });

  if (res.status === 429) {
    await sleep(randomDelay(60000, 120000));
    return unfollowUser(userId);
  }
  if (!res.ok) throw new Error(`Unfollow failed: ${res.status}`);
  return res.json();
}

// ─── Batch Unfollow Engine ──────────────────────────────────────────────────
async function runBatchUnfollow(users, settings, sendUpdate) {
  const minDelay = (settings.minDelay || 3) * 1000;
  const maxDelay = (settings.maxDelay || 8) * 1000;

  unfollowQueue = [...users];
  isUnfollowing = true;
  isPaused = false;
  unfollowProgress = { done: 0, total: users.length, current: null };

  for (let i = 0; i < unfollowQueue.length; i++) {
    if (!isUnfollowing) {
      sendUpdate({ type: 'unfollow_cancelled', progress: unfollowProgress });
      return;
    }
    while (isPaused && isUnfollowing) {
      await sleep(500);
    }
    if (!isUnfollowing) {
      sendUpdate({ type: 'unfollow_cancelled', progress: unfollowProgress });
      return;
    }

    const user = unfollowQueue[i];
    unfollowProgress.current = user;
    sendUpdate({ type: 'unfollow_progress', progress: { ...unfollowProgress }, user });

    try {
      await unfollowUser(user.id);
      unfollowProgress.done++;
      sendUpdate({ type: 'unfollow_success', user, progress: { ...unfollowProgress } });
    } catch (err) {
      sendUpdate({ type: 'unfollow_error', user, error: err.message, progress: { ...unfollowProgress } });
    }

    if (i < unfollowQueue.length - 1) {
      const delay = randomDelay(minDelay, maxDelay);
      sendUpdate({ type: 'unfollow_waiting', delay, progress: { ...unfollowProgress } });
      await sleep(delay);
    }
  }

  isUnfollowing = false;
  sendUpdate({ type: 'unfollow_complete', progress: unfollowProgress });
}

// ─── API: Mutual check (REST v1.1, batch) ───────────────────────────────────
async function checkMutuals(userIds) {
  const results = {};
  const chunks = [];
  for (let i = 0; i < userIds.length; i += 100) {
    chunks.push(userIds.slice(i, i + 100));
  }

  for (const chunk of chunks) {
    const url = `https://x.com/i/api/1.1/friendships/lookup.json?user_id=${chunk.join(',')}`;
    const res = await fetch(url, { headers: makeHeaders(), credentials: 'include' });

    if (res.status === 429) {
      await sleep(randomDelay(60000, 90000));
      return checkMutuals(userIds);
    }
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

// ─── Programmatic injection on install/update ───────────────────────────────
async function injectIntoExistingTabs() {
  const tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
  for (const tab of tabs) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js'],
      });
      console.log(`[X Unfollower] Injected into tab ${tab.id}`);
    } catch (e) {
      console.warn(`[X Unfollower] Could not inject into tab ${tab.id}:`, e.message);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => injectIntoExistingTabs());
injectIntoExistingTabs();

// ─── Side Panel: open on extension icon click ───────────────────────────────
// Remove default_popup so we can toggle the side panel instead.
// The action.onClicked only fires when there is NO default_popup.
chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ windowId: tab.windowId });
});

// ─── Message Router ─────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'AUTH_TOKENS') {
    authTokens = msg.tokens;
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'GET_AUTH_STATUS') {
    sendResponse({ authenticated: !!authTokens, userId: authTokens?.userId || null });
    return;
  }

  if (msg.type === 'FETCH_FOLLOWING') {
    const { userId } = msg;
    (async () => {
      try {
        const users = await fetchAllFollowing(userId, (progress) => {
          chrome.runtime.sendMessage({ type: 'FOLLOWING_PROGRESS', ...progress }).catch(() => {});
        });
        sendResponse({ ok: true, users });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true; // async
  }

  if (msg.type === 'CHECK_ACTIVITY') {
    const { userId } = msg;
    (async () => {
      try {
        const lastTweet = await fetchUserLastTweet(userId);
        sendResponse({ ok: true, lastTweet: lastTweet ? lastTweet.toISOString() : null });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'CHECK_MUTUALS') {
    const { userIds } = msg;
    (async () => {
      try {
        const results = await checkMutuals(userIds);
        sendResponse({ ok: true, results });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'START_UNFOLLOW') {
    const { users, settings } = msg;
    runBatchUnfollow(users, settings, (update) => {
      chrome.runtime.sendMessage(update).catch(() => {});
    });
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'PAUSE_UNFOLLOW') {
    isPaused = true;
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'RESUME_UNFOLLOW') {
    isPaused = false;
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'CANCEL_UNFOLLOW') {
    isUnfollowing = false;
    isPaused = false;
    sendResponse({ ok: true });
    return;
  }
});
