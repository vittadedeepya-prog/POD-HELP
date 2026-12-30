// PodHelp Side Panel Script

let bundledDictionary = [];
let state = {
  isListening: false,
  showOverlay: true,
  detectedTerms: [],
  savedTerms: [],
  customDictionary: []
};
let activeTab = 'live';
let searchQuery = '';
let recognition = null;
let isMicActive = false;

const els = {
  statusPill: document.getElementById('status-pill'),
  toggleListenBtn: document.getElementById('toggle-listen-btn'),
  toggleListenLabel: document.getElementById('toggle-listen-label'),
  toggleOverlayChk: document.getElementById('toggle-overlay-chk'),
  micListenBtn: document.getElementById('mic-listen-btn'),
  quickSearchInput: document.getElementById('quick-search-input'),
  quickLookupBtn: document.getElementById('quick-lookup-btn'),
  liveCount: document.getElementById('live-count'),
  savedCount: document.getElementById('saved-count'),
  dictCount: document.getElementById('dict-count'),
  liveList: document.getElementById('live-list'),
  savedList: document.getElementById('saved-list'),
  dictionaryList: document.getElementById('dictionary-list'),
  clearLiveBtn: document.getElementById('clear-live-btn'),
  exportSavedBtn: document.getElementById('export-saved-btn'),
  addWordToggleBtn: document.getElementById('add-word-toggle-btn'),
  addTermForm: document.getElementById('add-term-form'),
  newTermInput: document.getElementById('new-term-input'),
  newCategoryInput: document.getElementById('new-category-input'),
  newMeaningInput: document.getElementById('new-meaning-input')
};

async function loadBundledDictionary() {
  try {
    const res = await fetch(chrome.runtime.getURL('dictionary/terminology.json'));
    bundledDictionary = await res.json();
  } catch (err) {
    console.error('PodHelp: Failed to load dictionary:', err);
    bundledDictionary = [];
  }
}

function getAllDictionaryTerms() {
  return [...(state.customDictionary || []), ...bundledDictionary];
}

function createTermCard(item, savedSet) {
  const card = document.createElement('div');
  card.className = 'term-card';

  const head = document.createElement('div');
  head.className = 'term-card-head';

  const titleWrap = document.createElement('div');
  const title = document.createElement('span');
  title.className = 'term-title';
  title.textContent = item.term;
  titleWrap.appendChild(title);

  if (item.pronunciation) {
    const pron = document.createElement('span');
    pron.className = 'term-pron';
    pron.textContent = item.pronunciation;
    titleWrap.appendChild(pron);
  }

  const isSaved = savedSet.has(item.term.toLowerCase());
  const saveBtn = document.createElement('button');
  saveBtn.className = `save-btn ${isSaved ? 'saved' : ''}`;
  saveBtn.textContent = isSaved ? 'Saved' : 'Save';
  saveBtn.addEventListener('click', async () => {
    if (isSaved) {
      await chrome.runtime.sendMessage({ type: 'PODHELP_REMOVE_SAVED', term: item.term });
    } else {
      await chrome.runtime.sendMessage({ type: 'PODHELP_SAVE_TERM', entry: item });
    }
  });

  head.appendChild(titleWrap);
  head.appendChild(saveBtn);

  const meta = document.createElement('div');
  meta.className = 'term-meta';
  const cat = document.createElement('span');
  cat.className = 'cat-badge';
  cat.textContent = item.category || 'Terminology';
  meta.appendChild(cat);

  if (item.videoTime) {
    const time = document.createElement('span');
    time.className = 'time-badge';
    time.textContent = `@ ${item.videoTime}`;
    meta.appendChild(time);
  }

  const meaning = document.createElement('p');
  meaning.className = 'term-meaning';
  meaning.textContent = item.simpleMeaning;

  card.appendChild(head);
  card.appendChild(meta);
  card.appendChild(meaning);

  if (item.example) {
    const example = document.createElement('p');
    example.className = 'term-example';
    example.textContent = `"${item.example}"`;
    card.appendChild(example);
  }

  return card;
}

function renderList(container, items, emptyMessage, savedSet) {
  container.innerHTML = '';
  if (!items || items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = emptyMessage;
    container.appendChild(empty);
    return;
  }
  for (const item of items) {
    container.appendChild(createTermCard(item, savedSet));
  }
}

function render() {
  // Controls
  els.statusPill.textContent = state.isListening ? 'LISTENING' : 'OFF';
  els.statusPill.className = `status-pill ${state.isListening ? 'on' : 'off'}`;
  els.toggleListenBtn.classList.toggle('active', state.isListening);
  els.toggleListenLabel.textContent = state.isListening ? 'Listening to Podcast (Turn Off)' : 'Turn On PodHelp';
  els.toggleOverlayChk.checked = state.showOverlay !== false;

  const savedTerms = state.savedTerms || [];
  const detectedTerms = state.detectedTerms || [];
  const allDict = getAllDictionaryTerms();
  const savedSet = new Set(savedTerms.map((t) => t.term.toLowerCase()));

  els.liveCount.textContent = String(detectedTerms.length);
  els.savedCount.textContent = String(savedTerms.length);
  els.dictCount.textContent = String(allDict.length);

  const q = searchQuery.trim().toLowerCase();
  const filterFn = (item) => {
    if (!q) return true;
    return (
      item.term.toLowerCase().includes(q) ||
      (item.simpleMeaning || '').toLowerCase().includes(q) ||
      (item.category || '').toLowerCase().includes(q)
    );
  };

  renderList(
    els.liveList,
    detectedTerms.filter(filterFn),
    state.isListening
      ? 'Listening... Play a YouTube podcast and heavy terms will appear here automatically as they are spoken.'
      : 'Click "Turn On PodHelp" above while watching a YouTube podcast to start detecting heavy terminology.',
    savedSet
  );

  renderList(
    els.savedList,
    savedTerms.filter(filterFn),
    'No saved terms yet. Click "Save" on any word to build your personal podcast vocabulary.',
    savedSet
  );

  renderList(
    els.dictionaryList,
    allDict.filter(filterFn),
    'No dictionary terms matched your search.',
    savedSet
  );
}

function switchTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
}

async function handleQuickLookup() {
  const query = els.quickSearchInput.value.trim();
  if (!query) return;

  const allDict = getAllDictionaryTerms();
  const localMatch = allDict.find(
    (item) =>
      item.term.toLowerCase() === query.toLowerCase() ||
      (item.aliases || []).some((a) => a.toLowerCase() === query.toLowerCase())
  );

  if (localMatch) {
    await chrome.runtime.sendMessage({ type: 'PODHELP_TERM_DETECTED', entry: localMatch });
    switchTab('live');
    return;
  }

  els.quickLookupBtn.textContent = '...';
  const res = await chrome.runtime.sendMessage({
    type: 'PODHELP_LOOKUP_WORD',
    word: query,
    saveToCustom: true
  });
  els.quickLookupBtn.textContent = 'Look up';

  if (res?.ok && res.entry) {
    await chrome.runtime.sendMessage({ type: 'PODHELP_TERM_DETECTED', entry: res.entry });
    switchTab('live');
  } else {
    switchTab('dictionary');
  }
}

function toggleMicListen() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    alert('Speech recognition is not supported in this browser context.');
    return;
  }

  if (isMicActive && recognition) {
    isMicActive = false;
    recognition.stop();
    els.micListenBtn.classList.remove('active');
    els.micListenBtn.textContent = '🎙️ Mic Listen: Off';
    return;
  }

  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.lang = 'en-US';

  recognition.onresult = async (event) => {
    const last = event.results[event.results.length - 1];
    const transcript = last?.[0]?.transcript?.trim();
    if (!transcript) return;

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      try {
        await chrome.tabs.sendMessage(tabs[0].id, {
          type: 'PODHELP_PROCESS_SPEECH',
          text: transcript
        });
      } catch {
        // Active tab may not be YouTube; check locally
        const allDict = getAllDictionaryTerms();
        const lower = transcript.toLowerCase();
        for (const entry of allDict) {
          if (lower.includes(entry.term.toLowerCase())) {
            await chrome.runtime.sendMessage({ type: 'PODHELP_TERM_DETECTED', entry });
          }
        }
      }
    }
  };

  recognition.onerror = () => {
    isMicActive = false;
    els.micListenBtn.classList.remove('active');
    els.micListenBtn.textContent = '🎙️ Mic Listen: Off';
  };

  recognition.onend = () => {
    if (isMicActive) {
      try { recognition.start(); } catch {}
    }
  };

  isMicActive = true;
  recognition.start();
  els.micListenBtn.classList.add('active');
  els.micListenBtn.textContent = '🎙️ Mic Listen: On';
}

// Event Listeners
els.toggleListenBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'PODHELP_TOGGLE_LISTENING' });
});

els.toggleOverlayChk.addEventListener('change', async (e) => {
  await chrome.runtime.sendMessage({ type: 'PODHELP_TOGGLE_OVERLAY', value: e.target.checked });
});

els.micListenBtn.addEventListener('click', toggleMicListen);

els.quickSearchInput.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  render();
});

els.quickSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleQuickLookup();
});

els.quickLookupBtn.addEventListener('click', handleQuickLookup);

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

els.clearLiveBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'PODHELP_CLEAR_DETECTED' });
});

els.exportSavedBtn.addEventListener('click', () => {
  const dataStr = JSON.stringify(state.savedTerms || [], null, 2);
  const blob = new Blob([dataStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'podhelp-saved-vocabulary.json';
  a.click();
  URL.revokeObjectURL(url);
});

els.addWordToggleBtn.addEventListener('click', () => {
  els.addTermForm.classList.toggle('hidden');
});

els.addTermForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const term = els.newTermInput.value.trim();
  const category = els.newCategoryInput.value.trim() || 'Custom';
  const simpleMeaning = els.newMeaningInput.value.trim();
  if (!term || !simpleMeaning) return;

  await chrome.runtime.sendMessage({
    type: 'PODHELP_ADD_CUSTOM_TERM',
    entry: { term, aliases: [], category, pronunciation: '', simpleMeaning, example: '' }
  });

  els.newTermInput.value = '';
  els.newCategoryInput.value = '';
  els.newMeaningInput.value = '';
  els.addTermForm.classList.add('hidden');
});

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'PODHELP_STATE_UPDATED' && message.state) {
    state = { ...state, ...message.state };
    render();
  }
});

(async () => {
  await loadBundledDictionary();
  const res = await chrome.runtime.sendMessage({ type: 'PODHELP_GET_STATE' });
  if (res?.ok && res.state) {
    state = { ...state, ...res.state };
  }
  render();
})();
