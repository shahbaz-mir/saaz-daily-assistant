// Match complete, explicit commands only. Unknown requests have no side effects.
export function localIntent(raw) {
  const text = raw.trim().replace(/^(?:hey\s+)?saaz[\s,]+/i, '');
  const q = text.replace(/[.!?।]+$/, '').trim();
  const spend = q.match(/^(?:expenses|my expenses|what did i spend)(?: (today|this week|this month|last month))?$/i);
  if (spend) {
    const periods = { today: 'today', 'this week': 'week', 'this month': 'month', 'last month': 'last_month' };
    return { type: 'expenses', period: periods[spend[1]?.toLowerCase()] || 'month' };
  }
  if (/^(?:stop (?:the )?timer|timer (?:band karo|rok do)|टाइमर बंद करो)$/i.test(q)) return { type: 'stop_timer' };
  const task = text.match(/^(?:add to my list|add task|task add karo)\s*[:,-]?\s+(.+)$/i)
    || text.match(/^add (.+) to my (?:to-do )?list[.!]?$/i)
    || text.match(/^list (?:me|mein) (.+) add (?:karo|kar do)[.!]?$/i);
  if (task?.[1].trim()) return { type: 'task', text: task[1].trim() };
  const note = text.match(/^(?:save (?:a )?note|note karo|yaad rakhna|remember that|याद रखना|नोट करो)\s*[:,]?\s+(.+)$/i);
  if (note?.[1].trim()) return { type: 'note', text: note[1].trim() };
  if (/^(?:my tasks|list tasks|what['’]s on my (?:to-do )?list|meri list dikhao|मेरी लिस्ट दिखाओ)$/i.test(q)) return { type: 'tasks' };
  if (/^(?:my notes|show (?:my )?notes|notes dikhao|mere notes dikhao|नोट्स दिखाओ)$/i.test(q)) return { type: 'notes' };
  if (/^(?:give me my morning brief|morning brief|aaj ka plan)$/i.test(q)) return { type: 'brief' };
  if (/^(?:what['’]s the weather today|weather|aaj ka mausam)$/i.test(q)) return { type: 'weather' };
  if (/^(?:what time is it|time|time kya hai|kitne baje hain|समय बताओ)$/i.test(q)) return { type: 'time' };
  if (/^(?:help|hi|hey|hello|namaste|नमस्ते)$/i.test(q)) return { type: 'help' };
  return null;
}
