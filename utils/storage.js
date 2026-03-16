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
    return this.get('settings', {
      inactiveDays: 30,
      minDelay: 3,
      maxDelay: 8,
    });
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
};
