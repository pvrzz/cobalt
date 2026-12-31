const VALID_KINDS = new Set(['phishing', 'scam', 'cryptojacking', 'malware', 'ip', 'multi']);
let activeAudio = null;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || msg?.type !== 'PLAY_AUDIO') return false;
  const kind = VALID_KINDS.has(msg.kind) ? msg.kind : 'phishing';
  try {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    }
    const audio = new Audio(chrome.runtime.getURL(`sounds/${kind}.wav`));
    audio.volume = 0.78;
    activeAudio = audio;
    audio.play().then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  } catch {
    sendResponse({ ok: false });
    return false;
  }
});
