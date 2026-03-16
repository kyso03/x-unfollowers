/**
 * X Unfollower — CSV Export Utility
 */

function exportToCSV(users) {
  const headers = ['Username', 'Display Name', 'Status', 'Last Tweet', 'Follows Back', 'Followers', 'Following', 'Tweets'];
  const rows = users.map(u => [
    '@' + u.screen_name,
    '"' + (u.name || '').replace(/"/g, '""') + '"',
    u.activityStatus || 'Unknown',
    u.lastTweetDate || 'N/A',
    u.followsBack ? 'Yes' : 'No',
    u.followers || 0,
    u.following_count || 0,
    u.statuses || 0,
  ]);

  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `x_unfollower_export_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
