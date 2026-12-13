// Saaz's "robot eye", in layers (like a robot's software stack, but on a phone):
//   1. perception  (main.js): camera frames -> motion level, scene change, on-device objects (MediaPipe) and faces (face-api)
//   2. events      (this file, pure, unit-tested): decide WHEN something worth talking about happened
//   3. reasoning   (main.js): Gemini looks at two frames and talks like a person, with a tip
// Hinglish names for the COCO objects the on-device detector knows (used in prompts and when there is no AI key).
export const OBJ_HI = { person: 'insaan', cup: 'cup', bottle: 'bottle', laptop: 'laptop', 'cell phone': 'phone', book: 'kitaab', chair: 'kursi', tv: 'TV', keyboard: 'keyboard', mouse: 'mouse', remote: 'remote', bowl: 'katori', spoon: 'chammach', knife: 'chaaku', fork: 'kaanta', banana: 'kela', apple: 'seb', orange: 'santra', 'wine glass': 'glass', dog: 'kutta', cat: 'billi', bird: 'chidiya', car: 'gaadi', motorcycle: 'bike', bicycle: 'cycle', backpack: 'bag', handbag: 'handbag', umbrella: 'chhata', clock: 'ghadi', scissors: 'kainchi', toothbrush: 'brush', bed: 'bed', couch: 'sofa', 'potted plant': 'paudha', oven: 'oven', microwave: 'microwave', refrigerator: 'fridge', sink: 'sink', 'dining table': 'table', pizza: 'pizza', cake: 'cake', sandwich: 'sandwich', 'hair drier': 'hair dryer', 'teddy bear': 'teddy', vase: 'guldaan', 'sports ball': 'ball' };
export const hiName = l => OBJ_HI[l] || l;
export function newEyeState() { return { seen: new Map(), moveSince: 0, lastLook: -1e12, lastActivity: 0, main: '', mainSince: 0, talkedMain: '' }; }
/**
 * obs: { now, move (0-255 mean change since last tick), changed (change vs the last view described), labels: [..], main (biggest object in view),
 *        hands (count), handMove (palm speed, frame-widths per second), busy (Saaz is thinking or he is speaking), camTalking (Saaz is only chatting about the view: a new focus may cut in) }
 * returns { look, reason: 'new-focus' | 'new-object' | 'new-view' | 'activity' | '', fresh: [labels that just appeared], interrupt }
 */
export function eyeDecide(st, o) {
  const now = o.now;
  if (o.move > 3) st.moveSince ||= now; else if (o.move < 1.5) st.moveSince = 0;
  const fresh = [];
  for (const l of o.labels || []) { if (!st.seen.has(l) || now - st.seen.get(l) > 10000) fresh.push(l); st.seen.set(l, now); }
  // Focus = the biggest thing in view. When the camera moves on to something else and holds it ~0.6s, that is the new subject.
  const main = o.main || '';
  if (main !== st.main) { st.main = main; st.mainSince = now; }
  const newFocus = main && main !== st.talkedMain && now - st.mainSince > 600;
  const since = now - st.lastLook, moving = st.moveSince && now - st.moveSince > 300;
  if (o.busy && !(o.camTalking && newFocus && since > 1500)) return { look: false, reason: '', fresh };
  let reason = '';
  if (newFocus && since > 1500) reason = 'new-focus';                                 // focus moved to another object: talk about that one now
  else if (fresh.some(l => l !== 'person') && since > 2000) reason = 'new-object';    // a new thing came in view: look at once
  else if (o.changed > 10 && since > 2500) reason = 'new-view';                       // the camera turned to something else
  else if ((o.handMove || 0) > 0.08 && since > 8000) reason = 'activity';              // hands busy (cooking, typing, writing...) even with no full person in view
  else if (moving && (o.labels || []).includes('person') && since > 8000) reason = 'activity'; // someone is busy doing something
  else if (moving && since > 12000) reason = 'activity';
  if (reason) { st.lastLook = now; if (main) st.talkedMain = main; if (reason === 'activity') st.lastActivity = now; }
  return { look: !!reason, reason, fresh, interrupt: !!reason && !!o.busy };
}
