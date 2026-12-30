// PodHelp YouTube Content Script — Live Podcast Listener & Floating Side Popup

(() => {
  let dictionary = [];
  let customDictionary = [];
  let state = {
    isListening: false,
    showOverlay: true,
    detectedTerms: [],
    savedTerms: []
  };

  let lastProcessedCaption = '';
  let lastSnippet = '';
  const recentlyTriggered = new Map(); // term -> timestamp
  const recentlyLookedUp = new Set();
  let captionObserver = null;
  let pollInterval = null;

  const COMMON_WORDS = new Set([
    'something', 'everything', 'anything', 'understand', 'understanding', 'important',
    'different', 'interesting', 'actually', 'basically', 'literally', 'definitely',
    'probably', 'especially', 'experience', 'government', 'community', 'technology',
    'information', 'development', 'environment', 'remembering', 'considering',
    'conversation', 'production', 'management', 'relationship', 'organization',
    'opportunity', 'immediately', 'university', 'individual', 'particular',
    'significant', 'performance', 'perspective', 'background', 'impossible',
    'wonderful', 'beautiful', 'successful', 'comfortable', 'traditional'
  ]);

  function formatVideoTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const mm = String(mins).padStart(hrs > 0 ? 2 : 1, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function getCurrentVideoTime() {
    const video = document.querySelector('video.html5-main-video');
    return video ? formatVideoTime(video.currentTime) : '';
  }

  async function loadDictionaries() {
    try {
      const url = chrome.runtime.getURL('dictionary/terminology.json');
      const res = await fetch(url);
      dictionary = await res.json();
    } catch (err) {
      console.error('PodHelp: Failed to load bundled dictionary:', err);
      dictionary = [];
    }
  }

  function ensureCaptionsEnabled() {
    const ccBtn = document.querySelector('.ytp-subtitles-button');
    if (ccBtn && ccBtn.getAttribute('aria-pressed') === 'false') {
      ccBtn.click();
    }
  }

  function getMergedDictionary() {
    return [...customDictionary, ...dictionary];
  }

  async function processTextChunk(rawText) {
    if (!state.isListening || !rawText) return;
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text || text === lastProcessedCaption) return;

    lastProcessedCaption = text;
    lastSnippet = text;
    updateHeardBar(text);

    const lowerText = text.toLowerCase();
    const now = Date.now();
    const allEntries = getMergedDictionary();

    let matchedAny = false;
    for (const entry of allEntries) {
      const candidates = [entry.term, ...(entry.aliases || [])].filter(Boolean);
      const matched = candidates.some((c) => {
        const escaped = c.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\b${escaped}\\b`, 'i');
        return regex.test(lowerText);
      });

      if (matched) {
        matchedAny = true;
        const key = entry.term.toLowerCase();
        const lastTime = recentlyTriggered.get(key) || 0;
        if (now - lastTime > 25000) {
          recentlyTriggered.set(key, now);
          await chrome.runtime.sendMessage({
            type: 'PODHELP_TERM_DETECTED',
            entry,
            videoTime: getCurrentVideoTime(),
            snippet: text
          });
        }
      }
    }

    // Fallback: detect uncommon heavy academic/technical words (>= 10 chars) not yet in dictionary
    if (!matchedAny) {
      const words = lowerText.match(/\b[a-z]{10,}\b/g) || [];
      for (const word of words) {
        if (COMMON_WORDS.has(word) || recentlyLookedUp.has(word)) continue;
        recentlyLookedUp.add(word);
        const response = await chrome.runtime.sendMessage({
          type: 'PODHELP_LOOKUP_WORD',
          word,
          saveToCustom: true
        });
        if (response?.ok && response.entry) {
          recentlyTriggered.set(response.entry.term.toLowerCase(), now);
          await chrome.runtime.sendMessage({
            type: 'PODHELP_TERM_DETECTED',
            entry: response.entry,
            videoTime: getCurrentVideoTime(),
            snippet: text
          });
          break;
        }
      }
    }
  }

  function readVisibleCaptions() {
    const segments = document.querySelectorAll('.ytp-caption-segment');
    if (!segments || segments.length === 0) return '';
    return Array.from(segments)
      .map((el) => el.textContent || '')
      .join(' ')
      .trim();
  }

  function startCaptionWatcher() {
    if (captionObserver) captionObserver.disconnect();
    if (pollInterval) clearInterval(pollInterval);

    const player = document.querySelector('#movie_player') || document.body;
    captionObserver = new MutationObserver(() => {
      if (!state.isListening) return;
      const caption = readVisibleCaptions();
      if (caption) processTextChunk(caption);
    });

    captionObserver.observe(player, {
      childList: true,
      subtree: true,
      characterData: true
    });

    pollInterval = setInterval(() => {
      if (!state.isListening) return;
      const caption = readVisibleCaptions();
      if (caption) processTextChunk(caption);
    }, 800);
  }

  function createOverlay() {
    if (document.getElementById('podhelp-floating-aside')) return;

    const aside = document.createElement('aside');
    aside.id = 'podhelp-floating-aside';
    aside.className = 'podhelp-hidden';

    aside.innerHTML = `
      <div class="podhelp-header" id="podhelp-drag-handle">
        <div class="podhelp-brand">
          <span class="podhelp-pulse"></span>
          <div>
            <div class="podhelp-title">PodHelp</div>
            <div class="podhelp-subtitle">Listening to podcast</div>
          </div>
        </div>
        <div class="podhelp-header-actions">
          <button class="podhelp-icon-btn" id="podhelp-collapse-btn" title="Minimize/Expand">–</button>
          <button class="podhelp-icon-btn" id="podhelp-close-overlay-btn" title="Hide floating popup">×</button>
        </div>
      </div>
      <div class="podhelp-heard-bar" id="podhelp-heard-bar">
        <strong>Hearing:</strong> Waiting for podcast speech/captions...
      </div>
      <div class="podhelp-body" id="podhelp-cards-container"></div>
    `;

    document.body.appendChild(aside);

    document.getElementById('podhelp-collapse-btn').addEventListener('click', () => {
      aside.classList.toggle('podhelp-collapsed');
    });

    document.getElementById('podhelp-close-overlay-btn').addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'PODHELP_TOGGLE_OVERLAY', value: false });
    });

    makeDraggable(aside, document.getElementById('podhelp-drag-handle'));
  }

  function makeDraggable(el, handle) {
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      isDragging = true;
      const rect = el.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      el.style.right = 'auto';
      el.style.left = `${startLeft}px`;
      el.style.top = `${startTop}px`;
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      el.style.left = `${Math.max(8, startLeft + dx)}px`;
      el.style.top = `${Math.max(8, startTop + dy)}px`;
    });

    window.addEventListener('mouseup', () => {
      isDragging = false;
    });
  }

  function updateHeardBar(text) {
    const bar = document.getElementById('podhelp-heard-bar');
    if (!bar) return;
    bar.innerHTML = '';
    const strong = document.createElement('strong');
    strong.textContent = 'Hearing: ';
    bar.appendChild(strong);
    bar.appendChild(document.createTextNode(text));
  }

  function renderOverlay() {
    createOverlay();
    const aside = document.getElementById('podhelp-floating-aside');
    const container = document.getElementById('podhelp-cards-container');
    if (!aside || !container) return;

    const shouldShow = state.isListening && state.showOverlay && location.pathname === '/watch';
    aside.classList.toggle('podhelp-hidden', !shouldShow);
    if (!shouldShow) return;

    container.innerHTML = '';
    const terms = state.detectedTerms || [];
    if (terms.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'podhelp-empty';
      empty.textContent = 'Listening to the podcast... Heavy terms and their plain-English meanings will pop up here automatically.';
      container.appendChild(empty);
      return;
    }

    const savedSet = new Set((state.savedTerms || []).map((t) => t.term.toLowerCase()));

    for (const item of terms.slice(0, 12)) {
      const card = document.createElement('div');
      card.className = 'podhelp-card';

      const top = document.createElement('div');
      top.className = 'podhelp-card-top';

      const titleWrap = document.createElement('div');
      const termSpan = document.createElement('span');
      termSpan.className = 'podhelp-term-name';
      termSpan.textContent = item.term;
      titleWrap.appendChild(termSpan);

      if (item.pronunciation) {
        const pron = document.createElement('span');
        pron.className = 'podhelp-pronunciation';
        pron.textContent = item.pronunciation;
        titleWrap.appendChild(pron);
      }

      const isSaved = savedSet.has(item.term.toLowerCase());
      const saveBtn = document.createElement('button');
      saveBtn.className = `podhelp-save-btn ${isSaved ? 'saved' : ''}`;
      saveBtn.textContent = isSaved ? 'Saved' : 'Save';
      saveBtn.addEventListener('click', async () => {
        if (isSaved) {
          await chrome.runtime.sendMessage({ type: 'PODHELP_REMOVE_SAVED', term: item.term });
        } else {
          await chrome.runtime.sendMessage({ type: 'PODHELP_SAVE_TERM', entry: item });
        }
      });

      top.appendChild(titleWrap);
      top.appendChild(saveBtn);

      const meta = document.createElement('div');
      meta.className = 'podhelp-meta-row';
      const badge = document.createElement('span');
      badge.className = 'podhelp-badge';
      badge.textContent = item.category || 'Terminology';
      meta.appendChild(badge);

      if (item.videoTime) {
        const time = document.createElement('span');
        time.className = 'podhelp-time';
        time.textContent = `@ ${item.videoTime}`;
        meta.appendChild(time);
      }

      const meaning = document.createElement('p');
      meaning.className = 'podhelp-meaning';
      meaning.textContent = item.simpleMeaning;

      card.appendChild(top);
      card.appendChild(meta);
      card.appendChild(meaning);
      container.appendChild(card);
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'PODHELP_STATE_UPDATED' && message.state) {
      state = { ...state, ...message.state };
      customDictionary = state.customDictionary || [];
      if (state.isListening && location.pathname === '/watch') {
        ensureCaptionsEnabled();
      }
      renderOverlay();
    } else if (message.type === 'PODHELP_PROCESS_SPEECH' && message.text) {
      processTextChunk(message.text);
    }
  });

  // Handle YouTube SPA navigation
  document.addEventListener('yt-navigate-finish', () => {
    lastProcessedCaption = '';
    if (state.isListening && location.pathname === '/watch') {
      ensureCaptionsEnabled();
    }
    startCaptionWatcher();
    renderOverlay();
  });

  (async () => {
    await loadDictionaries();
    const res = await chrome.runtime.sendMessage({ type: 'PODHELP_GET_STATE' });
    if (res?.ok && res.state) {
      state = { ...state, ...res.state };
      customDictionary = state.customDictionary || [];
    }
    if (state.isListening && location.pathname === '/watch') {
      ensureCaptionsEnabled();
    }
    startCaptionWatcher();
    renderOverlay();
  })();
})();
