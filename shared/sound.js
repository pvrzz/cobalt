export const WARNING_SOUND_KINDS = [
  { id: 'phishing', label: 'Phishing' },
  { id: 'scam', label: 'Scam & fake sites' },
  { id: 'cryptojacking', label: 'Cryptojacking' },
  { id: 'malware', label: 'Malware' },
  { id: 'ip', label: 'Malicious IP' },
  { id: 'multi', label: 'Multiple threats' },
];

const VALID_KINDS = new Set(WARNING_SOUND_KINDS.map((k) => k.id));
let activeAudio = null;

export async function playWarningSound(kind = 'phishing') {
  const key = VALID_KINDS.has(kind) ? kind : 'phishing';
  try {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    }
    const url = chrome.runtime.getURL(`sounds/${key}.wav`);
    const audio = new Audio(url);
    audio.volume = 0.78;
    activeAudio = audio;
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

export const playCalmWarningChime = () => playWarningSound('phishing');
