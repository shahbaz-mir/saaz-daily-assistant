// Fast intents understood on the phone with no AI call (pure functions: unit-tested in test/).
// "5 minute ka timer", "subah 6 baje alarm laga do": done on the phone with no AI call (works on a slow net).
export const HI_NUM = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12, pandrah: 15, bees: 20, tees: 30, aadha: 0.5 };
export function quickClock(text, lang = 'hi') {
  const t = text.toLowerCase().replace(/[.!?।]/g, ' ').trim();
  const num = w => w == null ? NaN : /^\d+$/.test(w) ? +w : HI_NUM[w] ?? NaN;
  let m = t.match(/^(?:saaz\s+)?(\d+|[a-z]+)\s*(second|sec|seconds|minute|minutes|min|mins|ghante|ghanta|hour|hours)\s*(?:ka|ki|for)?\s*(?:ek\s+)?timer\s*(?:laga\s*do|lagao|set\s*karo|set\s*kar\s*do|chalu\s*karo|start\s*karo)?$/);
  if (m) { const n = num(m[1]); if (!(n > 0)) return null; const sec = Math.round(n * (/^s/.test(m[2]) ? 1 : /^m/.test(m[2]) ? 60 : 3600));
    return { args: { action: 'set_timer', seconds: sec, label: '' }, say: (lang || 'hi').startsWith('hi') ? `ठीक है बॉस, ${m[1]} ${/^s/.test(m[2]) ? 'सेकंड' : /^m/.test(m[2]) ? 'मिनट' : 'घंटे'} का टाइमर लगा दिया।` : 'Timer set, boss.' }; }
  m = t.match(/^(?:saaz\s+)?(?:(subah|sube|savere|morning|dopahar|dopehar|shaam|sham|evening|raat|night)\s+(?:ke\s+|ko\s+)?)?(\d{1,2}|[a-z]+)(?:[:.](\d{2}))?\s*(?:baje|bje|o'?clock|am|pm|a m|p m)?\s*(?:ka|ki|ke)?\s*alarm\s*(?:laga\s*do|lagao|laga\s*de|set\s*karo|set\s*kar\s*do|set)?$/);
  if (m) { let h = num(m[2]); const mi = +(m[3] || 0); if (!(h >= 0 && h <= 23) || mi > 59) return null;
    const part = m[1] || '', pm = /\bpm|p m/.test(t);
    if ((/dopahar|dopehar/.test(part) && h < 12 && h !== 12 && h <= 5) || (/shaam|sham|evening|raat|night/.test(part) && h < 12 && !(/raat|night/.test(part) && h >= 1 && h <= 4)) || (pm && h < 12)) h += 12;
    const hh = h % 24; const say = (lang || 'hi').startsWith('hi') ? `ठीक है बॉस, ${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')} का अलार्म लगा दिया।` : `Alarm set for ${hh}:${String(mi).padStart(2, '0')}, boss.`;
    return { args: { action: 'set_alarm', hour: hh, minute: mi, label: '', days: '' }, say }; }
  return null;
}
// "YouTube kholo" / "open Instagram": open straight away, no AI call at all.
export const OPEN_RE = /^(?:(?:hey\s+)?saaz[\s,]+)?(?:open\s+(.+?)|(.+?)\s+(?:kholo|khol\s*do|khol\s*de|kholiye|open\s*kar(?:o|\s*do|\s*de)?|open|चालू\s*करो|खोलो|खोल\s*दो|खोल\s*दे|ओपन\s*करो))(?:\s+(?:please|plz|na|zara|जरा|ना))?[\s.!।]*$/i;
export function quickOpen(text) {
  const m = text.trim().match(OPEN_RE); if (!m) return '';
  const app = (m[1] || m[2] || '').replace(/^(?:zara|please|जरा)\s+/i, '').trim();
  if (!app || /camera|कैमरा/i.test(app) || app.split(/\s+/).length > 3 || /\b(ko|ke|ki|me|mein|aur|and|se|par|pe|chat|message|msg|order|email|mail|notification)\b|को|में|और|से|पर/i.test(app)) return '';
  return app;
}

// "call uthao" / "call kaat do": answer or cut a ringing call with no AI call.
export function quickCall(text) {
  if (text.length >= 40) return '';
  return (/(call|कॉल|phone|फ़ोन|फोन).{0,10}(utha|उठा|receive|rec[ie]{2}ve|रिसीव|answer|आंसर|pick)|^(uthao|utha lo|उठाओ|उठा लो|receive karo|रिसीव करो|answer karo|pick up)(?![a-z])/i.test(text) ? 'answer_call'
    : /(call|कॉल|phone|फ़ोन|फोन).{0,10}(kaat|काट|cut|कट|reject|decline)|^(kaat do|काट दो|cut karo|reject karo)(?![a-z])/i.test(text) ? 'decline_call' : '');
}

// Did he say yes / no (for confirming a message before it is sent)?
export const YES_RE = /\b(haan?|ha|han|hn|yes|yeah|yep|yup|ok|okay|theek|thik|bhej|send|sent|kar\s*do|kardo|de\s*do|dedo|pakka|sure|ji)\b|हाँ|हां|हा\b|भेज|ठीक|जी|ओके|कर दो|दे दो|पक्का/i;
export const NO_RE = /\b(nahi|nahin|nhi|mat|no|nope|cancel|ruko|ruk)\b|नहीं|नही|मत|रुको/i;
// "stop", "bas", "ok" end a conversation.
export const STOP_WORDS = /^\s*(stop|ok|okay|ok thanks|thanks|thank you|bas|bas karo|ruk|ruko|ruk jao|chup|chup karo|band karo|cancel|enough|no thanks|nothing|kuch nahi|rehne do|shukriya|धन्यवाद|शुक्रिया|बस|रुको|रुक जाओ|चुप|चुप करो|बंद करो|ओके|कुछ नहीं|रहने दो)[\s.!,]*$/i;
