export const budgetStatus = '₹0 · Cloud AI off';

export function localVoice(mode, fallback = 'phone') {
  return ['offline', 'phone', 'cartoon'].includes(mode) ? mode : fallback;
}

const legacyCredentials = ['key', 'groqKey', 'geminiKey', 'orKey', 'dsKey', 'xaiKey',
  'elKey', 'indicKey', 'indicUrl', 'linkedUrl'];

export function hasLegacyKeys(settings) {
  return legacyCredentials.some(field => !!settings[field]);
}

export function forgetLegacyKeys(settings) {
  for (const field of legacyCredentials) delete settings[field];
}
