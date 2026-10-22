// 真人发音音源，按优先级依次尝试；type=1 英音 / type=2 美音
export type Accent = "us" | "uk";

const ACCENT_KEY = "wq-accent";

export function getAccent(): Accent {
  return (localStorage.getItem(ACCENT_KEY) as Accent) || "us";
}

export function setAccent(a: Accent) {
  localStorage.setItem(ACCENT_KEY, a);
}

const AUDIO_SOURCES = (accent: Accent) => [
  (word: string) =>
    `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${accent === "uk" ? 1 : 2}`,
  (word: string) =>
    `https://api.dictionaryapi.dev/media/pronunciations/en/${encodeURIComponent(word)}-${accent}.mp3`,
];

/** 选一个最自然的英语合成语音（在线音源不可用时的兜底） */
function pickSystemVoice(lang: string): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.filter((v) => v.lang.startsWith(lang));
  return (
    preferred.find((v) => /natural|neural|online/i.test(v.name)) ??
    preferred.find((v) => /samantha|aria|google/i.test(v.name)) ??
    preferred[0] ??
    null
  );
}

// 在线音源都不可用时，回退到浏览器自带的合成语音
const speakWithSystemVoice = (text: string, rate = 0.9) => {
  window.speechSynthesis.cancel();
  const accent = getAccent();
  const lang = accent === "uk" ? "en-GB" : "en-US";

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  const voice = pickSystemVoice(lang);
  if (voice) utterance.voice = voice;
  // 语速稍微放慢一点，更适合学习
  utterance.rate = rate;

  window.speechSynthesis.speak(utterance);
};

export const playWordSound = (word: string) => {
  const sources = AUDIO_SOURCES(getAccent());
  const trySource = (index: number) => {
    if (index >= sources.length) {
      speakWithSystemVoice(word);
      return;
    }

    const audio = new Audio(sources[index](word));
    audio.onerror = () => trySource(index + 1);
    audio.play().catch(() => trySource(index + 1));
  };

  trySource(0);
};

/** 整句朗读（合成语音），用于例句 / 填空句 */
export const playSentenceSound = (sentence: string) => {
  speakWithSystemVoice(sentence.replace(/_{2,}/g, "blank"), 0.95);
};
