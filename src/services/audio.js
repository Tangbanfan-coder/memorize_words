// 真人词典双发音与例句朗读服务（有道词典 HTTPS 音频流 + Web Speech API 离线兜底）

import { normalizeAudioQuery } from "../core/models.js";

let activeAudio = null;
let playingState = { wordId: null, accent: null };
const listeners = new Set();

function notify() {
  for (const fn of listeners) {
    try {
      fn({ ...playingState });
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeAudioState(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAudioState() {
  return { ...playingState };
}

export function stopAudio() {
  if (activeAudio) {
    try {
      activeAudio.pause();
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  if (playingState.wordId !== null) {
    playingState = { wordId: null, accent: null };
    notify();
  }
}

function speakWithWebSpeech(text, accentType, onDone) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onDone();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = accentType === 1 ? "en-GB" : "en-US";
    utter.rate = 0.94;
    utter.onend = onDone;
    utter.onerror = onDone;
    window.speechSynthesis.speak(utter);
  } catch {
    onDone();
  }
}

/**
 * 播放单词或短语发音
 * @param {object} entry 词条对象 { id, word, audioQuery }
 * @param {number} accentType 1 = 英式发音, 2 = 美式发音
 */
export function playWordAudio(entry, accentType = 2) {
  const query = normalizeAudioQuery(entry?.word, entry?.audioQuery);
  if (!query) return;

  stopAudio();

  const wordId = entry?.id ?? entry?.word ?? null;
  const type = accentType === 1 ? 1 : 2;
  playingState = { wordId, accent: type };
  notify();

  const finish = () => {
    if (playingState.wordId === wordId && playingState.accent === type) {
      playingState = { wordId: null, accent: null };
      notify();
    }
  };

  if (typeof Audio === "undefined") {
    finish();
    return;
  }

  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(query)}&type=${type}`;
  const audio = new Audio(url);
  activeAudio = audio;

  let fallbackTriggered = false;
  const triggerFallback = () => {
    if (fallbackTriggered) return;
    fallbackTriggered = true;
    speakWithWebSpeech(query, type, finish);
  };

  audio.onended = finish;
  audio.onerror = triggerFallback;

  const playPromise = audio.play();
  if (playPromise && typeof playPromise.catch === "function") {
    playPromise.catch(triggerFallback);
  }
}

/**
 * 播放例句朗读
 */
export function playSentenceAudio(sentence, accentType = 2) {
  const clean = String(sentence || "").trim();
  if (!clean) return;
  stopAudio();

  const type = accentType === 1 ? 1 : 2;
  if (typeof Audio === "undefined") return;

  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(clean)}&type=${type}`;
  const audio = new Audio(url);
  activeAudio = audio;
  audio.onerror = () => speakWithWebSpeech(clean, type, () => {});
  audio.play().catch(() => speakWithWebSpeech(clean, type, () => {}));
}
