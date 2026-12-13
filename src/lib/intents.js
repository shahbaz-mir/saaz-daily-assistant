// Fast intents understood on the phone with no AI call (pure functions: unit-tested in test/).
// "5 minute ka timer", "subah 6 baje alarm laga do": done on the phone with no AI call (works on a slow net).
export const HI_NUM = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12, pandrah: 15, bees: 20, tees: 30, aadha: 0.5 };
export function quickClock(text, lang = 'hi') {
  const t = text.toLowerCase().replace(/[.!?।]/g, ' ').trim();
  const num = w => w == null ? NaN : /^\d+$/.test(w) ? +w : HI_NUM[w] ?? NaN;
  let m = t.match(/^(?:saaz\s+)?(\d+|[a-z]+)\s*(second|sec|seconds|minute|minutes|min|mins|ghante|ghanta|hour|hours)\s*(?:ka|ki|for)?\s*(?:ek\s+)?timer\s*(?:laga\s*do|lagao|set\s*karo|set\s*kar\s*do|chalu\s*karo|start\s*karo)?$/);
  if (m) { const n = num(m[1]); if (!(n > 0)) return null; const sec = Math.round(n * (/^s/.test(m[2]) ? 1 : /^m/.test(m[2]) ? 60 : 3600));
    return { args: { action: 'set_timer', seconds: sec, label: '' }, say: (lang || 'hi').startsWith('hi') ? `ठीक है बॉस, ${m[1]} ${/^s/.test(m[2]) ? 'सेकंड' : /^m/.test(m[2]) ? 'मिनट' : 'घंटे'} का टाइमर लगा दिया।` : 'Timer set, boss.' }; }
  m = t.match(/^(?:saaz\s+)?(?:(subah|sube|savere|morning|dopahar|dopehar|shaam|sham|evening|raat|night)\s+(?:ke\s+|ko\s+)?)?(\d{1,2}|[a-z]+)(?:[:.](\d{2}))?\s*(am|pm|a\.?\s?m\.?|p\.?\s?m\.?)?\s*(?:baje|bje|o'?clock)?\s*(?:ka|ki|ke)?\s*alarm\s*(?:laga\s*do|lagao|laga\s*de|set\s*karo|set\s*kar\s*do|set)?$/);
  if (m) { let h = num(m[2]); const mi = +(m[3] || 0); if (!(h >= 0 && h <= 23) || mi > 59) return null;
    const part = m[1] || '', ap = (m[4] || '').replace(/[^ap]/g, '');
    if (ap) { if (h > 12 || h === 0) return null; h = ap === 'a' ? h % 12 : (h % 12) + 12; }
    else if (/raat|night/.test(part)) { if (h === 12) h = 0; else if (h >= 5 && h < 12) h += 12; }
    else if (/shaam|sham|evening/.test(part)) { if (h < 12) h += 12; }
    else if (/dopahar|dopehar/.test(part)) { if (h >= 1 && h <= 5) h += 12; }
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
// Safe by design: any negation ("call mat uthana", "don't pick up") does nothing, and a bare verb only counts
// when it is the whole command ("uthao", "pick up") so "pick up the groceries" never answers a call.
// The same patterns live in android/.../WakeService.java (ring listener): keep the two in step.
export const NEG_RE = /\b(mat|matt|na|nahi|nahin|nhi|nai|don'?t|dont|do\s+not|not|never|no)\b|मत|नहीं|नही|(?:^|\s)ना(?=\s|$|[.!।])/i;
const CALLW = '(?:call|कॉल|phone|फ़ोन|फोन)';
const ANS = '(?:utha(?:o|a|\\s*lo|\\s*do)?|उठा(?:ओ|\\s*लो|\\s*दो)?|receive|recieve|रिसीव|answer|आंसर|pick(?:\\s*up)?|accept)';
const DEC = '(?:kaat(?:o|\\s*do)?|kato|काट(?:ो|\\s*दो)?|cut|कट|reject|रिजेक्ट|decline)';
const TAIL = '(?:\\s*(?:karo|kar\\s*do|kar\\s*lo|lo|do|please|it|करो|कर\\s*दो|लो|दो))?[\\s.!।]*$';
export const RING_ANSWER_RE = new RegExp(`${CALLW}\\s*(?:ko\\s*|को\\s*)?${ANS}|${ANS}\\s*(?:kar(?:o|\\s*do)?\\s*)?(?:the\\s*|this\\s*)?${CALLW}|^(?:saaz[\\s,]*)?(?:haan?\\s*|हाँ\\s*)?${ANS}${TAIL}`, 'i');
export const RING_DECLINE_RE = new RegExp(`${CALLW}\\s*(?:ko\\s*|को\\s*)?${DEC}|${DEC}\\s*(?:kar(?:o|\\s*do)?\\s*)?(?:the\\s*|this\\s*)?${CALLW}|^(?:saaz[\\s,]*)?${DEC}${TAIL}`, 'i');
// A trailing "na" is a soft "please" ("uthao na", "bhej do na"), not a no.
const softNa = t => (t || '').trim().replace(/[\s,]+(?:na|naa|ना)[\s.!।]*$/i, '');
export function negated(text) { return NEG_RE.test(softNa(text)); }
export function quickCall(text) {
  const t = softNa(text);
  if (!t || t.length >= 40 || negated(t)) return '';
  return RING_DECLINE_RE.test(t) ? 'decline_call' : RING_ANSWER_RE.test(t) ? 'answer_call' : '';
}

// Did he say yes / no (for confirming a message before it is sent)?
export const YES_RE = /\b(haan?|ha|han|hn|yes|yeah|yep|yup|ok|okay|theek|thik|bhej|send|sent|kar\s*do|kardo|de\s*do|dedo|pakka|sure|ji)\b|हाँ|हां|हा\b|भेज|ठीक|जी|ओके|कर दो|दे दो|पक्का/i;
// A send only goes out on a clear yes: a yes word and no negation anywhere ("do not send", "nahi mat bhejo" are a no).
export function isYes(text) { const t = softNa(text); return !!t && YES_RE.test(t) && !NO_RE.test(t) && !negated(t); }
export const NO_RE = /\b(nahi|nahin|nhi|mat|no|nope|cancel|ruko|ruk)\b|नहीं|नही|मत|रुको/i;
// Is this the draft Saaz just read out to him? (So a "haan" approves that exact text and nothing else.)
const words = t => (t || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
export function draftMatches(text, said) {
  const w = words(text), s = new Set(words(said));
  if (!w.length || !s.size) return false;
  return w.filter(x => s.has(x)).length / w.length >= 0.8;
}
// "stop", "bas", "ok" end a conversation.
export const STOP_WORDS = /^\s*(stop|ok|okay|ok thanks|thanks|thank you|bas|bas karo|ruk|ruko|ruk jao|chup|chup karo|band karo|cancel|enough|no thanks|nothing|kuch nahi|rehne do|shukriya|धन्यवाद|शुक्रिया|बस|रुको|रुक जाओ|चुप|चुप करो|बंद करो|ओके|कुछ नहीं|रहने दो)[\s.!,]*$/i;

// Camera open: "ye Arman hai", "iska naam Arman hai", "this is Arman", "ye mera dost Arman hai jo mere saath rehta hai",
// or just "Arman" right after Saaz asked the name -> teach that face (never contacts, never a call).
const NOT_NAME = /^(kya|kaun|kon|kaise|kaisa|kaisi|kahan|kab|kitna|mera|meri|mere|tera|teri|aap|tum|wo|woh|vo|ye|yeh|is|us|kuch|sab|bahut|accha|acha|theek|haan|nahi|ok|okay|camera|phone|call|message|chai|cup|laptop|kitaab|what|who|this|that|the|a|an|my|it)$/i;
const cap = w => w.charAt(0).toUpperCase() + w.slice(1);
export function faceTeach(text, justAsked = false) {
  const t = (text || '').trim().replace(/[.!?।]+$/, '').replace(/^(?:saaz[\s,]+)?(?:yaad\s+(?:rakh(?:o|na|\s*lo)?|kar(?:o|\s*lo)?)[\s,]+)?/i, '');
  if (!t || t.length > 90 || /\b(call|phone|message|msg|whatsapp|bhejo|bhej|karo\s+call)\b|कॉल|फोन/i.test(t)) return null;
  const REL = '(?:mera|meri|mere|hamara|hamari)\\s+(?:\\w+\\s+)?(?:dost|friend|bhai|bhaiya|behen|didi|papa|abbu|ammi|mummy|maa|chacha|chachi|mama|mami|beta|beti|biwi|wife|husband|cousin|padosi|neighbour|boss|colleague|sir|madam)';
  const NAME = '([A-Za-z\\u0900-\\u097F]{2,20}(?:\\s+[A-Za-z\\u0900-\\u097F]{2,20})?)';
  let m = t.match(new RegExp(`^(?:ye|yeh|ye\\s+to|yeh\\s+to|ise|isko|inko|ye\\s+jo\\s+hai)\\s+(?:(${REL})\\s+)?${NAME}\\s+(?:hai|hain|he|h)\\b(.*)$`, 'i'))
    || t.match(new RegExp(`^(?:iska|iski|inka|inki|is\\s*ka|is\\s*ki)\\s+naam\\s+${NAME}\\s+(?:hai|hain|he|h)\\b()()(.*)$`, 'i'))
    || t.match(new RegExp(`^this\\s+is\\s+(?:my\\s+\\w+\\s+)?${NAME}()()(.*)$`, 'i'))
    || t.match(new RegExp(`^${NAME}\\s+(?:hai|hain|he|h)\\s+(?:ye|yeh)\\b()()(.*)$`, 'i'));
  let name = '', rel = '', rest = '';
  if (m) { if (m.length === 4) { rel = m[1] || ''; name = m[2]; rest = m[3] || ''; } else { name = m[1]; rest = m[4] || m[3] || ''; } }
  else if (justAsked && /^[A-Za-zऀ-ॿ]{2,20}(?:\s+[A-Za-zऀ-ॿ]{2,20})?$/.test(t)) name = t; // just the name, right after "iska naam kya hai?"
  if (!name) return null;
  const words = name.split(/\s+/);
  if (words.some(w => NOT_NAME.test(w))) return null;
  let about = (rest || '').replace(/^[\s,]*(?:aur\s+)?(?:jo|ye|yeh)\s+/i, '').trim();
  if (rel) about = (about ? rel + ', ' + about : rel);
  // say it about the owner: "mere saath rehta hai" -> "malik ke saath rehte hain"
  about = about.replace(/\bmer[aie]\b/gi, 'malik ke').replace(/\bmujhse\b/gi, 'malik se').replace(/\bmalik ke\s+(dost|bhai|friend)\b/gi, 'malik ke $1').replace(/\s+/g, ' ').trim();
  return { name: words.map(cap).join(' '), about };
}
