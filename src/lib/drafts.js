// A model may propose a draft. Only the next explicit user response can approve it.
// Never reconstruct a recipient, channel or message from the model's next turn.
export function makeDraft(kind, input, notifications, phone, now = Date.now()) {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) throw new Error('A message needs some text.');
  const draft = { kind, text, expires: now + 180000 };
  if (kind === 'reply_message') {
    const n = notifications?.find(n => n.id === input.id);
    if (!n?.can_reply || !n.id || !n.app || !n.from) throw new Error('Read the notification again before replying.');
    return Object.freeze({ ...draft, id: n.id, app: n.app, from: n.from, target: n.app + ' · ' + n.from });
  }
  if (!/^\+?[\d ()-]+$/.test(input.phone || '') || !/^\d{7,15}$/.test(phone)) {
    throw new Error('Choose a contact with a valid phone number.');
  }
  const channel = kind === 'voice_note' ? 'WhatsApp voice note' : 'WhatsApp';
  return Object.freeze({ ...draft, phone, target: channel + ' · +' + phone });
}

export function sameNotification(draft, list) {
  return list.some(n => n.id === draft.id && n.can_reply && n.app === draft.app && n.title === draft.from);
}
