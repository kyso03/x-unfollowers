/**
 * X Unfollower — Storage Utilities
 * Wrapper around chrome.storage.local for settings, whitelist, and cached data.
 */

const Storage = {
  async get(key, fallback = null) {
    return new Promise((resolve) => {
      chrome.storage.local.get(key, (result) => {
        resolve(result[key] !== undefined ? result[key] : fallback);
      });
    });
  },

  async set(key, value) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: value }, resolve);
    });
  },

  async remove(key) {
    return new Promise((resolve) => {
      chrome.storage.local.remove(key, resolve);
    });
  },

  // ─── Settings ─────────────────────────────────────────────────────────
  async getSettings() {
    const s = await this.get('settings', {});
    return {
      inactiveDays: 30,
      minDelay: 3,
      maxDelay: 8,
      dailyLimit: 200, // 0 = unlimited
      protectInteracted: false,
      ...s,
    };
  },

  async saveSettings(settings) {
    return this.set('settings', settings);
  },

  // ─── Whitelist ────────────────────────────────────────────────────────
  async getWhitelist() {
    return this.get('whitelist', []);
  },

  async addToWhitelist(userId) {
    const list = await this.getWhitelist();
    if (!list.includes(userId)) {
      list.push(userId);
      await this.set('whitelist', list);
    }
    return list;
  },

  async removeFromWhitelist(userId) {
    let list = await this.getWhitelist();
    list = list.filter(id => id !== userId);
    await this.set('whitelist', list);
    return list;
  },

  // ─── Cached Following Data ────────────────────────────────────────────
  async getCachedData() {
    return this.get('cachedFollowing', null);
  },

  async saveCachedData(data) {
    return this.set('cachedFollowing', {
      timestamp: Date.now(),
      users: data,
    });
  },

  // ─── Theme ────────────────────────────────────────────────────────────
  async getTheme() {
    return this.get('theme', 'dark');
  },

  async saveTheme(theme) {
    return this.set('theme', theme);
  },

  // ─── Unfollow History (enables re-follow / undo) ──────────────────────
  async getHistory() {
    return this.get('unfollowHistory', []);
  },

  async addHistory(entry) {
    const list = await this.getHistory();
    // De-dupe: drop any earlier entry for the same account, keep newest on top
    const filtered = list.filter(e => e.id !== entry.id);
    filtered.unshift({ ...entry, at: Date.now() });
    if (filtered.length > 500) filtered.length = 500; // cap growth
    await this.set('unfollowHistory', filtered);
    return filtered;
  },

  async removeFromHistory(userId) {
    let list = await this.getHistory();
    list = list.filter(e => e.id !== userId);
    await this.set('unfollowHistory', list);
    return list;
  },

  async clearHistory() {
    await this.set('unfollowHistory', []);
    return [];
  },

  // ─── Daily unfollow counter (for the safety cap) ──────────────────────
  async getDailyCount() {
    const today = new Date().toISOString().slice(0, 10);
    const d = await this.get('dailyUnfollow', null);
    if (!d || d.date !== today) return { date: today, count: 0 };
    return d;
  },
};
