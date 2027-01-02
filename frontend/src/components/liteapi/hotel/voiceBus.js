import { useEffect, useRef } from 'react';

/**
 * Link between the voice assistant and the hotel pages (results list, hotel page, booking review).
 * Each page puts what it shows into the context (sent to the AI with every question) and listens for
 * the assistant's commands (search, open, photos, rooms, room_info, book, guest, back).
 */
// cars / car / car_booking: Jenny on the self-drive cars list, a car's page and its booking form
const ctx = { list: null, hotel: null, review: null, flights: null, flight_checkout: null, cars: null, car: null, car_booking: null };

export const voiceCtx = () => ctx;

export function setVoiceCtx(key, value) {
  ctx[key] = value;
  window.dispatchEvent(new CustomEvent('wowgoa:voice-ctx', { detail: { key } }));
}

/** Assistant -> pages. */
export function sendVoiceCmd(action) {
  window.dispatchEvent(new CustomEvent('wowgoa:voice-cmd', { detail: action }));
}

/** Pages: run handler(action) for every assistant command (the latest handler is always used). */
export function useVoiceCmd(handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const fn = (e) => { try { ref.current(e.detail || {}); } catch (err) { /* a page error must not stop the assistant */ } };
    window.addEventListener('wowgoa:voice-cmd', fn);
    return () => window.removeEventListener('wowgoa:voice-cmd', fn);
  }, []);
}

/** Pages -> assistant: read out a summary of these facts ('results' | 'hotel'), in the customer's language. */
export function voiceSay(kind, facts, turn) {
  window.dispatchEvent(new CustomEvent('wowgoa:voice-say', { detail: { kind, facts, turn } }));
}

/** Pages -> assistant: a short note shown in the chat (e.g. "that stay is not in the list"). */
export function voiceNote(text, wait = false) {
  // wait: Jenny first finishes the line she is saying, then says this one
  window.dispatchEvent(new CustomEvent('wowgoa:voice-note', { detail: { text, wait } }));
}

export const canRecord = () => typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined'
  && Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
