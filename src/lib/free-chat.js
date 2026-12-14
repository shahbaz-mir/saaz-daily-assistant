// The order, destinations and models are fixed. Never read them from saved settings.
export const chatProviders = [
  { id: 'groq', name: 'Groq', key: 'groqKey', model: 'openai/gpt-oss-20b',
    url: 'https://api.groq.com/openai/v1/chat/completions' },
  { id: 'gemini', name: 'Gemini', key: 'geminiKey',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent' },
  { id: 'openrouter', name: 'OpenRouter Free', key: 'orKey', model: 'openrouter/free',
    url: 'https://openrouter.ai/api/v1/chat/completions' },
];

export function activeChats(settings) {
  return chatProviders.filter(p => settings.chatEnabled?.[p.id] === true &&
    typeof settings[p.key] === 'string' && settings[p.key].trim());
}

const instructions = 'You are Saaz, a friendly personal assistant. Reply briefly in the language of the question, including Hinglish or Hindi when appropriate. Use plain text suitable for speaking. You can only answer in text. You cannot browse, see the camera, access personal data or perform actions. Never pretend to have done so.';

function requestBody(p, messages) {
  if (p.id === 'gemini') {
    return {
      systemInstruction: { parts: [{ text: instructions }] },
      contents: messages.map(({ role, content }) => ({
        role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }],
      })),
      generationConfig: { maxOutputTokens: 1200 },
    };
  }
  const body = { model: p.model, messages: [{ role: 'system', content: instructions }, ...messages] };
  if (p.id === 'groq') {
    return { ...body, max_completion_tokens: 1200, reasoning_effort: 'low', include_reasoning: false };
  }
  return { ...body, max_tokens: 1200, provider: { max_price: { prompt: 0, completion: 0 } } };
}

async function attempt(p, key, messages, signal) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  // Three attempts must fit inside the voice screen's 45-second deadline.
  const timer = setTimeout(stop, 12000);
  try {
    const auth = p.id === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key };
    const response = await fetch(p.url, {
      method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify(requestBody(p, messages)), signal: controller.signal,
    });
    if (!response.ok) return { status: response.status };
    const json = await response.json();
    if (controller.signal.aborted) return {};
    const choice = json.choices?.[0], candidate = json.candidates?.[0];
    if (json.promptFeedback?.blockReason || choice?.finish_reason === 'content_filter' ||
        (candidate?.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason))) {
      return { blocked: true };
    }
    const text = p.id === 'gemini'
      ? candidate?.content?.parts?.filter(part => !part.thought && typeof part.text === 'string')
          .map(part => part.text).join('')
      : choice?.message?.content;
    return { answer: typeof text === 'string' ? text.trim() : '' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

const offlineHelp = 'I can still help with tasks, notes and timers.';

export async function freeChat(settings, turns, text, signal, onStatus) {
  const ready = activeChats(settings);
  if (!ready.length) return { notice: 'For AI chat, add a free-tier key in Settings → AI chat. ' + offlineHelp };
  // Only recent text exchanges from this feature. No old histories, phone data or tool messages.
  const messages = turns.slice(-3).flatMap(({ question, answer }) =>
    [{ role: 'user', content: question }, { role: 'assistant', content: answer }]);
  messages.push({ role: 'user', content: text });
  let lastStatus;
  for (const p of ready) {
    if (signal.aborted) return {};
    if (navigator.onLine === false) break;
    onStatus?.('Asking ' + p.name + '…');
    let result;
    try {
      result = await attempt(p, settings[p.key].trim(), messages, signal);
    } catch {
      // A network failure, timeout or invalid response can be retried on the next service.
      continue;
    }
    if (signal.aborted) return {};
    if (result.blocked) return { notice: 'I can’t answer that request.' };
    if (result.answer) return { answer: result.answer };
    lastStatus = result.status;
  }
  const reason = navigator.onLine === false ? 'You’re offline.' :
    lastStatus === 401 || lastStatus === 403 ? 'Check your keys in Settings → AI chat.' :
    lastStatus === 429 ? 'AI quota reached. Try again later.' : 'AI chat is unavailable right now.';
  return { notice: reason + ' ' + offlineHelp };
}
