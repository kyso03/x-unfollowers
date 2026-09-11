<p align="center">
  <img src="assets/icon128.png" alt="X Unfollower Logo" width="80" height="80">
</p>

<h1 align="center">X Unfollower</h1>

<p align="center">
  <strong>Clean your X/Twitter Following list — detect inactive accounts, check mutuals, batch unfollow safely.</strong>
</p>

<p align="center">
  <a href="https://x.com/KysooG">
    <img src="https://img.shields.io/badge/Made%20by-@KysooG-1d9bf0?style=flat-square&logo=x&logoColor=white" alt="Made by @KysooG">
  </a>
  <img src="https://img.shields.io/badge/Manifest-V3-4285f4?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3">
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="MIT License">
  <img src="https://img.shields.io/badge/Version-1.2.0-orange?style=flat-square" alt="Version">
</p>

---

## Features

- **Load Following List** — Fetches your entire following list (handles 2000+ accounts with pagination)
- **Inactive Detection** — Detects accounts with no tweets or last activity older than X days
- **Mutual Check** — Shows who follows you back and who doesn't
- **🤝 Interaction Protection** — Optionally scans your replies, mentions, likes & DMs and automatically locks those accounts out of the unfollow list, so you never drop someone you actually talk to *(opt-in)*
- **Search & Combined Filters** — Find any account by name/@handle, and stack filters (Inactive · No tweets · Non-mutual · Verified · Interacted) with AND logic
- **Batch Unfollow** — Select multiple accounts and unfollow them safely with random delays
- **Resumable Batches** — The queue is persisted; if the browser suspends the extension mid-run, it picks up where it left off
- **Daily Unfollow Cap** — Automatically pauses after a configurable number of unfollows per day to reduce account-restriction risk
- **Undo / Re-follow** — Keeps a history of who you unfollowed with one-click follow-back
- **Whitelist** — Protect accounts you never want to accidentally unfollow (one-click star per row)
- **Export to CSV** — Download your following list with all activity data
- **Side Panel Support** — Open as a sidebar alongside X.com for easy access
- **Cache System** — Data persists when you close/reopen the extension (no need to re-fetch)
- **Rate Limit Protection** — Built-in random delays and bounded exponential backoff to keep your account safe
- **Light / Dark Theme** — Matches X.com's native look in either mode

## Installation

### From Source (Developer Mode)

1. **Download** this repository:
   ```
   git clone https://github.com/kysoog/x-unfollowers.git
   ```
   Or click **Code > Download ZIP** and extract it.

2. Open Chrome and navigate to:
   ```
   chrome://extensions/
   ```

3. Enable **Developer mode** (toggle in the top-right corner).

4. Click **"Load unpacked"** and select the `x-unfollowers` folder.

5. The extension icon will appear in your toolbar. Pin it for easy access.

6. **Open [x.com](https://x.com)** in a tab and make sure you are logged in.

7. Click the extension icon or right-click it and select **"Open in side panel"**.

## Usage

### Basic Workflow

1. **Open x.com** and make sure you're logged in
2. Click the extension icon — it should show **"Connected"** with your user ID
3. Set the **inactive threshold** (default: 30 days)
4. *(Optional)* Enable **🤝 Protect accounts I've interacted with** in Settings to shield people you reply to, mention, like, or DM
5. Click **"Load Following"** — wait for it to fetch all accounts
6. Use the **search box** and **filter chips** to narrow down (e.g. tap *Inactive* + *Non-mutual* to see exactly those)
7. Select accounts to unfollow (checkboxes or **"Select all visible"**)
8. Click **"Unfollow Selected"** — confirm and watch the progress

### Tips

- Click the **☆ star** on any row to whitelist an account (it'll never be selected); click **↗** to open the profile
- Filter chips **stack** — combine *Inactive* and *Non-mutual* to target dead accounts that don't follow you back
- Accidentally unfollowed someone? Open the **history** (clock icon) and hit **Follow back**
- Use the **Sort** dropdown to organize by activity, name, or followers
- **Export to CSV** to keep a backup before mass unfollowing
- The data is **cached** — closing and reopening the popup won't lose your results
- Set a sensible **daily cap** and **longer delays** in Settings if you're worried about rate limits (recommended: 5-15 seconds)

### Side Panel Mode

Click the extension icon to open it as a **side panel** alongside X.com. This gives you a much better experience with more screen space.

## Project Structure

```
x-unfollowers/
├── manifest.json          # Chrome Extension Manifest V3
├── background.js          # Service worker — API calls, batch unfollow engine
├── content.js             # Content script — extracts auth tokens from x.com
├── popup/
│   ├── popup.html         # Main UI
│   ├── popup.js           # UI logic, state management, rendering
│   └── popup.css          # Dark theme styles (X-style)
├── utils/
│   ├── storage.js         # Chrome storage wrapper (settings, cache, whitelist)
│   └── csv.js             # CSV export utility
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── LICENSE
├── CHANGELOG.md
├── SECURITY.md
└── README.md
```

## How It Works

### Authentication
The extension reads your existing X.com session cookies (`ct0` CSRF token and `twid` user ID) directly from the page — it does **NOT** ask for your password or create any new sessions.

### API Calls
Uses X's internal REST v1.1 API endpoints:
| Endpoint | Purpose |
|---|---|
| `GET /1.1/friends/list.json` | Fetch following list (paginated, 200/page) |
| `GET /1.1/statuses/user_timeline.json` | Check last tweet date / your replies & mentions |
| `GET /1.1/favorites/list.json` | Interaction scan — authors of tweets you liked |
| `GET /1.1/dm/inbox_initial_state.json` | Interaction scan — DM participants *(best-effort)* |
| `GET /1.1/friendships/lookup.json` | Check mutual follow status |
| `POST /1.1/friendships/destroy.json` | Unfollow an account |
| `POST /1.1/friendships/create.json` | Re-follow (undo) an account |

### Safety Measures
- Random delays between API calls (configurable, default 3-8 seconds for unfollow)
- Bounded exponential backoff with a max-retry limit on rate limits (429 response)
- Daily unfollow cap that auto-pauses the batch
- Persistent, resumable queue that survives service-worker suspension
- Auth-failure detection that pauses and prompts to reconnect instead of burning the queue
- Confirmation dialog before batch unfollow
- Pause/Cancel buttons during unfollow process
- Whitelist + interaction protection for accounts you care about

## Configuration

Open **Settings** (gear icon) to configure:

| Setting | Default | Description |
|---|---|---|
| Unfollow delay | 3-8 seconds | Random delay between each unfollow action |
| Inactive threshold | 30 days | Days since last tweet to consider inactive |
| Daily unfollow limit | 200 | Auto-pauses the batch after this many unfollows per day (0 = unlimited) |
| Protect interacted accounts | Off | Scan replies, mentions, likes & DMs and lock those accounts from unfollowing |
| Whitelist | Empty | Accounts protected from accidental unfollow |

## FAQ

<details>
<summary><strong>Is this safe to use?</strong></summary>

This extension runs locally in your browser. It does NOT send your data to any external server. All API calls go directly to x.com. However, using any automation tool carries inherent risks — X may rate-limit or restrict accounts that unfollow too aggressively. Use reasonable delays and don't unfollow hundreds of accounts at once.
</details>

<details>
<summary><strong>Will this get my account banned?</strong></summary>

The risk is low if you use sensible settings (5+ second delays, no more than 50-100 unfollows per session). The extension mimics normal user behavior with random delays. However, there is always some risk with any automation tool. Use at your own discretion.
</details>

<details>
<summary><strong>Why does it show "Not connected"?</strong></summary>

Make sure you have x.com open in a tab and you are logged in. If it still doesn't connect, try refreshing x.com (F5) and then reopening the extension.
</details>

<details>
<summary><strong>Can I use this with private/protected accounts?</strong></summary>

Yes, the extension uses your own authenticated session, so it can see all accounts you follow, including protected ones. However, it cannot check the last tweet of protected accounts.
</details>

## Disclaimer

> **Using this tool may risk your X/Twitter account. Use at your own risk.**
>
> This extension is provided "as is" without warranty of any kind. The author is not responsible for any consequences resulting from the use of this tool, including but not limited to account restrictions, suspensions, or bans by X/Twitter.
>
> This tool uses X's internal (unofficial) API. These endpoints may change or break at any time without notice.

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Commit your changes: `git commit -m "Add my feature"`
4. Push to the branch: `git push origin feature/my-feature`
5. Open a Pull Request

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

## Author

[@KysooG](https://x.com/KysooG)

---

<p align="center">
  <sub>If you find this useful, consider giving it a ⭐ on GitHub!</sub>
</p>
