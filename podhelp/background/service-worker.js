// PodHelp Background Service Worker (Manifest V3)

const DEFAULT_STATE = {
  isListening: false,
  showOverlay: true,
  detectedTerms: [],
  savedTerms: [],
  customDictionary: []
};

async function initSidePanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('PodHelp: Failed to set sidePanel behavior:', err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await initSidePanelBehavior();
  const existing = await chrome.storage.local.get(Object.keys(DEFAULT_STATE));
  const toSet = {};
  for (const [key, val] of Object.entries(DEFAULT_STATE)) {
    if (existing[key] === undefined) {
      toSet[key] = val;
    }
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.local.set(toSet);
  }
  await updateBadge(existing.isListening ?? false);
});

chrome.runtime.onStartup.addListener(async () => {
  await initSidePanelBehavior();
  const { isListening = false } = await chrome.storage.local.get('isListening');
  await updateBadge(isListening);
});

async function updateBadge(isListening) {
  try {
    if (isListening) {
      await chrome.action.setBadgeText({ text: 'ON' });
      await chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {
    console.error('PodHelp: Failed to update badge:', err);
  }
}

async function broadcastStateUpdate() {
  const state = await chrome.storage.local.get(Object.keys(DEFAULT_STATE));
  // Notify extension pages (sidepanel)
  try {
    await chrome.runtime.sendMessage({ type: 'PODHELP_STATE_UPDATED', state });
  } catch {
    // Sidepanel may be closed; ignore
  }
  // Notify YouTube tabs
  const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
  for (const tab of tabs) {
    if (tab.id) {
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'PODHELP_STATE_UPDATED', state });
      } catch {
        // Tab may not have content script ready
      }
    }
  }
}

async function lookupWordOnline(word) {
  const clean = word.trim().toLowerCase().replace(/[^a-z-]/g, '');
  if (!clean || clean.length < 4) return null;

  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) return null;

    const entry = data[0];
    const phonetic = entry.phonetic || entry.phonetics?.find(p => p.text)?.text || '';
    const firstMeaning = entry.meanings?.[0];
    const firstDef = firstMeaning?.definitions?.[0];
    if (!firstDef?.definition) return null;

    return {
      term: entry.word.charAt(0).toUpperCase() + entry.word.slice(1),
      aliases: [],
      category: firstMeaning.partOfSpeech
        ? firstMeaning.partOfSpeech.charAt(0).toUpperCase() + firstMeaning.partOfSpeech.slice(1)
        : 'Vocabulary',
      pronunciation: phonetic,
      simpleMeaning: firstDef.definition,
      example: firstDef.example || '',
      isCustom: true
    };
  } catch {
    return null;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      switch (message.type) {
        case 'PODHELP_GET_STATE': {
          const state = await chrome.storage.local.get(Object.keys(DEFAULT_STATE));
          sendResponse({ ok: true, state: { ...DEFAULT_STATE, ...state } });
          break;
        }

        case 'PODHELP_TOGGLE_LISTENING': {
          const { isListening = false } = await chrome.storage.local.get('isListening');
          const next = typeof message.value === 'boolean' ? message.value : !isListening;
          await chrome.storage.local.set({ isListening: next });
          await updateBadge(next);
          await broadcastStateUpdate();
          sendResponse({ ok: true, isListening: next });
          break;
        }

        case 'PODHELP_TOGGLE_OVERLAY': {
          const { showOverlay = true } = await chrome.storage.local.get('showOverlay');
          const next = typeof message.value === 'boolean' ? message.value : !showOverlay;
          await chrome.storage.local.set({ showOverlay: next });
          await broadcastStateUpdate();
          sendResponse({ ok: true, showOverlay: next });
          break;
        }

        case 'PODHELP_TERM_DETECTED': {
          const incoming = message.entry;
          if (!incoming?.term) {
            sendResponse({ ok: false });
            break;
          }
          const { detectedTerms = [] } = await chrome.storage.local.get('detectedTerms');
          const now = Date.now();
          const filtered = detectedTerms.filter(
            (item) => item.term.toLowerCase() !== incoming.term.toLowerCase()
          );
          const updated = [
            {
              ...incoming,
              detectedAt: now,
              videoTime: message.videoTime || '',
              snippet: message.snippet || ''
            },
            ...filtered
          ].slice(0, 100);

          await chrome.storage.local.set({ detectedTerms: updated });
          await broadcastStateUpdate();
          sendResponse({ ok: true });
          break;
        }

        case 'PODHELP_SAVE_TERM': {
          const incoming = message.entry;
          if (!incoming?.term) {
            sendResponse({ ok: false });
            break;
          }
          const { savedTerms = [] } = await chrome.storage.local.get('savedTerms');
          const exists = savedTerms.some(
            (item) => item.term.toLowerCase() === incoming.term.toLowerCase()
          );
          if (!exists) {
            const updated = [{ ...incoming, savedAt: Date.now() }, ...savedTerms];
            await chrome.storage.local.set({ savedTerms: updated });
            await broadcastStateUpdate();
          }
          sendResponse({ ok: true });
          break;
        }

        case 'PODHELP_REMOVE_SAVED': {
          const { savedTerms = [] } = await chrome.storage.local.get('savedTerms');
          const updated = savedTerms.filter(
            (item) => item.term.toLowerCase() !== (message.term || '').toLowerCase()
          );
          await chrome.storage.local.set({ savedTerms: updated });
          await broadcastStateUpdate();
          sendResponse({ ok: true });
          break;
        }

        case 'PODHELP_ADD_CUSTOM_TERM': {
          const incoming = message.entry;
          if (!incoming?.term || !incoming?.simpleMeaning) {
            sendResponse({ ok: false });
            break;
          }
          const { customDictionary = [] } = await chrome.storage.local.get('customDictionary');
          const filtered = customDictionary.filter(
            (item) => item.term.toLowerCase() !== incoming.term.toLowerCase()
          );
          const updated = [{ ...incoming, isCustom: true }, ...filtered];
          await chrome.storage.local.set({ customDictionary: updated });
          await broadcastStateUpdate();
          sendResponse({ ok: true, entry: incoming });
          break;
        }

        case 'PODHELP_LOOKUP_WORD': {
          const result = await lookupWordOnline(message.word || '');
          if (result && message.saveToCustom) {
            const { customDictionary = [] } = await chrome.storage.local.get('customDictionary');
            const exists = customDictionary.some(
              (item) => item.term.toLowerCase() === result.term.toLowerCase()
            );
            if (!exists) {
              await chrome.storage.local.set({
                customDictionary: [result, ...customDictionary].slice(0, 300)
              });
            }
          }
          sendResponse({ ok: Boolean(result), entry: result });
          break;
        }

        case 'PODHELP_CLEAR_DETECTED': {
          await chrome.storage.local.set({ detectedTerms: [] });
          await broadcastStateUpdate();
          sendResponse({ ok: true });
          break;
        }

        default:
          sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      console.error('PodHelp SW error:', err);
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true;
});
