// US equity session from the New York clock: pre-market 4:00, open 9:30, close 16:00, after hours to 20:00.
// Holidays are not known here, so a holiday reads as an ordinary weekday.
export function marketStatus(now = new Date()) {
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const day = et.getDay();
  const minutes = et.getHours() * 60 + et.getMinutes();
  const weekday = day >= 1 && day <= 5;
  if (weekday && minutes >= 570 && minutes < 960) return { key: 'open', label: 'Market Open', line: 'Market open', color: '#30D158' };
  if (weekday && minutes >= 240 && minutes < 570) return { key: 'pre', label: 'Pre-Market', line: 'Pre-market', color: '#FF9F0A' };
  if (weekday && minutes >= 960 && minutes < 1200) return { key: 'post', label: 'After Hours', line: 'After hours. At close 4:00 PM ET', color: '#FF9F0A' };
  return { key: 'closed', label: 'Market Closed', line: 'Market closed. At close 4:00 PM ET', color: '#8e8e93' };
}
