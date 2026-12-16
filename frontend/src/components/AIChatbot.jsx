import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X, Send, Mic, Volume2, VolumeX, Sparkles, AlertCircle,
  Compass, Hotel, Car, Users, Calendar, ArrowRight, CheckCircle2, ShieldCheck,
  Maximize2, Minimize2
} from 'lucide-react';
import chatbotAvatar from '../assets/luzia-avatar-icon.webp';
import chatbotAnimationVideo from '../assets/chatbot-animation.mp4';
// 772x540 HD version (shown at 240x168 → sharp even on 3x phone screens): 2.2 MB instead of 4.2 MB
import chatbotAnimationWebm from '../assets/chatbot-animation-hd.webm';
import tara3dAvatar from '../assets/tara-concierge-3d.webp';
import { chatWithAI, createAiLead, updateAiLeadChat, getAIChatbotSettings } from '../services/api';
import { lockScroll, unlockScroll } from '../utils/scrollLock';
import { normalizeUrl } from '../utils/bookingImageHelper';
import { useIntroDone } from '../utils/introGate';
import { HANNAH_AVATAR } from './HannahLauncher';

const aiMessages = [
  "Hi! I'm Luzia 👋",
  "Ask Luzia Concierge ✨",
  "Plan Your Goa Trip 🌴",
  "Rent Thar & Self Drive 🚙",
  "Book Airport Cabs 🚕",
  "Scuba & Water Sports 🌊",
  "Secret Beaches & Resorts 🏖️"
];
// shown 2nd in the speech pill when Hannah (video) is on the page, so visitors know video help exists
const HANNAH_PILL_MESSAGE = "Chat or Video Call? 🎥";
// WhatsApp Chat option in the help box (this replaced the old floating green WhatsApp button)
const WHATSAPP_CHAT_URL = "https://wa.me/917676573476?text=" + encodeURIComponent("Hi Wow Goa Concierge, I would like to inquire about holiday services, airport cabs, and vehicle rentals.");

const CRAFT_SUGGESTIONS = [
  'Plan trip for 4 people',
  'I want an SUV',
  '5-star beach resort',
  'Include Scuba Diving'
];

const DEFAULT_SUGGESTIONS = [
  '🏨 Best Beach Resorts',
  '🚙 Rent a Thar / SUV',
  '🛵 Rent a Bike / Scooter',
  '🌴 4-Day Tour Packages',
  '🤿 Scuba & Water Sports',
  '🤖 Craft My Trip with AI'
];

const BG_WHITE_MIN = 232;
const BG_WHITE_SPREAD = 28;
const FRINGE_WHITE_MIN = 155;
const FRINGE_WHITE_SPREAD = 45;

function isNeutralWhite(r, g, b, minChannel, maxSpread) {
  const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
  if (min < minChannel) return false;
  const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
  return max - min <= maxSpread;
}

/**
 * Draws the current video frame onto `#ai-avatar-canvas` and removes any opaque
 * white rectangle (from `.mp4` fallback or Windows GPU VP9 alpha-drop) using a
 * border-seeded BFS flood-fill so internal whites (blouse/flower) stay intact.
 */
function drawTransparentAvatarFrame(video, canvas, scratch) {
  if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return false;
  }
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!ctx) return false;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(video, 0, 0, w, h);

  try {
    const tl = ctx.getImageData(0, 0, 1, 1).data;
    const tr = ctx.getImageData(w - 1, 0, 1, 1).data;
    // Fast path: native VP9 alpha leaves corners transparent; keep frames untouched.
    if (tl[3] < 30 && tr[3] < 30) {
      return true;
    }
    const tlWhite = tl[3] >= 180 && isNeutralWhite(tl[0], tl[1], tl[2], 230, 28);
    const trWhite = tr[3] >= 180 && isNeutralWhite(tr[0], tr[1], tr[2], 230, 28);
    if (!tlWhite && !trWhite) {
      return true;
    }

    const total = w * h;
    if (!scratch.visited || scratch.visited.length !== total) {
      scratch.visited = new Uint8Array(total);
      scratch.queue = new Int32Array(total);
    }
    const { visited, queue } = scratch;
    visited.fill(0);

    const frame = ctx.getImageData(0, 0, w, h);
    const d = frame.data;
    let head = 0;
    let tail = 0;

    const trySeed = (idx) => {
      if (visited[idx]) return;
      const o = idx * 4;
      const a = d[o + 3];
      if (a === 0 || (a >= 180 && isNeutralWhite(d[o], d[o + 1], d[o + 2], BG_WHITE_MIN, BG_WHITE_SPREAD))) {
        visited[idx] = 1;
        d[o + 3] = 0;
        queue[tail++] = idx;
      }
    };

    // Seed top and side borders only; the lower corners connect into bottom-left/right
    // margins without seeding from where Tara's blouse reaches the bottom edge.
    for (let x = 0; x < w; x++) trySeed(x);
    for (let y = 1; y < h; y++) {
      trySeed(y * w);
      trySeed(y * w + (w - 1));
    }

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) trySeed(idx - 1);
      if (x + 1 < w) trySeed(idx + 1);
      if (y > 0) trySeed(idx - w);
      if (y + 1 < h) trySeed(idx + w);
    }

    // Soften 2px anti-aliased fringe beside the cleared exterior against white matte.
    const fringeRing = [];
    const softenEdge = (nIdx, minThresh, maxSpread, markVal, pushNext) => {
      if (visited[nIdx]) return;
      visited[nIdx] = markVal;
      const o = nIdx * 4;
      const r = d[o], g = d[o + 1], b = d[o + 2], a = d[o + 3];
      if (a === 0 || !isNeutralWhite(r, g, b, minThresh, maxSpread)) return;
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const factor = Math.max(0, Math.min(1, (BG_WHITE_MIN - minC) / (BG_WHITE_MIN - minThresh)));
      const newAlpha = Math.round(a * factor * factor);
      if (newAlpha > 0 && newAlpha < 255) {
        const inv = 255 - newAlpha;
        d[o] = Math.max(0, Math.min(255, Math.round(((r - inv) * 255) / newAlpha)));
        d[o + 1] = Math.max(0, Math.min(255, Math.round(((g - inv) * 255) / newAlpha)));
        d[o + 2] = Math.max(0, Math.min(255, Math.round(((b - inv) * 255) / newAlpha)));
      }
      d[o + 3] = newAlpha;
      if (pushNext) fringeRing.push(nIdx);
    };

    for (let i = 0; i < tail; i++) {
      const idx = queue[i];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) softenEdge(idx - 1, FRINGE_WHITE_MIN, FRINGE_WHITE_SPREAD, 2, true);
      if (x + 1 < w) softenEdge(idx + 1, FRINGE_WHITE_MIN, FRINGE_WHITE_SPREAD, 2, true);
      if (y > 0) softenEdge(idx - w, FRINGE_WHITE_MIN, FRINGE_WHITE_SPREAD, 2, true);
      if (y + 1 < h) softenEdge(idx + w, FRINGE_WHITE_MIN, FRINGE_WHITE_SPREAD, 2, true);
    }

    for (let i = 0; i < fringeRing.length; i++) {
      const idx = fringeRing[i];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) softenEdge(idx - 1, 200, 32, 3, false);
      if (x + 1 < w) softenEdge(idx + 1, 200, 32, 3, false);
      if (y > 0) softenEdge(idx - w, 200, 32, 3, false);
      if (y + 1 < h) softenEdge(idx + w, 200, 32, 3, false);
    }

    ctx.putImageData(frame, 0, 0);
  } catch {
    // Fallback if canvas pixel reads are restricted
  }
  return true;
}

export default function AIChatbot() {
  const [isChatbotEnabled, setIsChatbotEnabled] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [videoLoaded, setVideoLoaded] = useState(false);
  const [msgIndex, setMsgIndex] = useState(0);
  const [fade, setFade] = useState(true);
  const [leadId, setLeadId] = useState(null);
  const [aiLeadId, setAiLeadId] = useState(null);
  const [activeContext, setActiveContext] = useState(null);
  const [activeProposal, setActiveProposal] = useState(null);
  const [showConfirmReplace, setShowConfirmReplace] = useState(false);
  const [chatMode, setChatMode] = useState('normal');
  // Quick-reply chips sent by the server with each reply (real item names from the inventory)
  const [serverChips, setServerChips] = useState(null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dragDeltaY, setDragDeltaY] = useState(0);
  // "How would you like help?" box, opened on every page: WhatsApp Chat, Live Interact (Hannah, video)
  // and Chat with Luzia. Live Interact is listed only when HannahLauncher is on the page (not on staff portals).
  const [hannahAvailable, setHannahAvailable] = useState(() => typeof window !== 'undefined' && !!window.__wgHannahAvailable);
  const [chooserOpen, setChooserOpen] = useState(false);
  const triggerRef = useRef(null);
  const chooserRef = useRef(null);
  const pillMessages = hannahAvailable ? [aiMessages[0], HANNAH_PILL_MESSAGE, ...aiMessages.slice(1)] : aiMessages;
  const pillCountRef = useRef(pillMessages.length);
  pillCountRef.current = pillMessages.length;

  const avatarVideoRef = useRef(null);
  // The animated avatar (2+ MB) is fetched ~2s after the brand intro has gone; the still
  // avatar picture is shown until then, so the first page load stays light and smooth.
  const avatarVideoAllowed = useIntroDone(2000);
  const canvasRef = useRef(null);
  const avatarScratchRef = useRef({ visited: null, queue: null });
  const chatWindowRef = useRef(null);
  const chatBodyRef = useRef(null);
  const inputRef = useRef(null);
  const headerRef = useRef(null);
  const dragStartYRef = useRef(0);
  const isDraggingRef = useRef(false);
  const lastDeltaYRef = useRef(0);

  // Auto-focus helper to ensure cursor is ALWAYS in the input box
  const focusInput = useCallback(() => {
    setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus();
      }
    }, 60);
  }, []);

  // Clear stale session on fresh browser load so every page refresh is a clean new chatbot session
  useEffect(() => {
    try {
      sessionStorage.removeItem('tg_lead_submitted_session');
      sessionStorage.removeItem('tg_lead_id');
      sessionStorage.removeItem('tg_ai_lead_id');
      localStorage.removeItem('tg_customer_lead');
    } catch (e) { }
  }, []);

  // Chat state
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showLeadForm, setShowLeadForm] = useState(false);
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadError, setLeadError] = useState('');
  const [hasSubmittedLead, setHasSubmittedLead] = useState(false);
  const pendingQueryRef = useRef('');

  // Voice state
  const [isListening, setIsListening] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const recognitionRef = useRef(null);
  const lastSpokenMsgRef = useRef(null);
  const activeUtteranceRef = useRef(null);
  const isStartingMicRef = useRef(false);
  const pendingVoiceTranscriptRef = useRef(null);
  const [availableVoices, setAvailableVoices] = useState([]);

  const SpeechRecognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

  // Helper to verify if customer name and 10-digit phone have already been captured for this session
  const checkContactCollected = useCallback(() => {
    try {
      const sessionDone = sessionStorage.getItem('tg_lead_submitted_session') === 'true';
      const cleanP = (leadPhone || '').replace(/\D/g, '').slice(-10);
      if (sessionDone && leadName?.trim() && cleanP.length === 10) {
        return true;
      }
    } catch (e) { }
    return false;
  }, [leadName, leadPhone]);

  // Open chatbot window
  const handleOpenChat = useCallback((extraOptions = {}) => {
    setIsOpen(true);
    const isCraftMode = extraOptions?.mode === 'craft_my_trip';
    if (isCraftMode) {
      setChatMode('craft_my_trip');
      setActiveContext(prev => ({ ...(prev || {}), mode: 'craft_my_trip' }));
      if (!checkContactCollected()) {
        setShowLeadForm(true);
      }
      setMessages(prev => {
        if (prev.length === 0) {
          return [{
            role: 'assistant',
            content: "Hello! I’m **Luzia** 🌴, your luxury Goa Travel Concierge. Let's craft your dream Goa trip together!\n\nAre you looking for accommodation, a self-drive vehicle, experiences, or a complete Goa holiday?"
          }];
        }
        return prev;
      });
    }
  }, [checkContactCollected]);

  // Handle drag gesture on the chatbot header (drag up -> fullscreen, drag down -> restore/close)
  const handleHeaderPointerDown = useCallback((e) => {
    // Don't drag if clicking buttons, inputs, links, or audio controls
    if (e.target.closest('button') || e.target.closest('input') || e.target.closest('a') || e.target.closest('.btn')) {
      return;
    }

    // Only respond to primary button (left mouse click) or touch
    if (e.button !== undefined && e.button !== 0) return;

    dragStartYRef.current = e.clientY;
    isDraggingRef.current = true;
    lastDeltaYRef.current = 0;
    setIsDragging(true);
    setDragDeltaY(0);

    const onPointerMove = (ev) => {
      if (!isDraggingRef.current) return;
      const delta = ev.clientY - dragStartYRef.current;
      lastDeltaYRef.current = delta;

      if (!isFullScreen) {
        // Normal mode: dragging UP is negative delta
        // Allow visual travel up to -260px and down to 180px
        setDragDeltaY(Math.max(-260, Math.min(180, delta)));
      } else {
        // Fullscreen mode: dragging DOWN is positive delta
        setDragDeltaY(Math.max(-40, Math.min(260, delta)));
      }
    };

    const onPointerUp = (ev) => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      setIsDragging(false);

      const finalDelta = lastDeltaYRef.current;
      setDragDeltaY(0);

      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      if (!isFullScreen) {
        // Dragged UP by >= 35px -> Expand to Full Screen!
        if (finalDelta < -35) {
          setIsFullScreen(true);
        } else if (finalDelta > 90) {
          // Dragged DOWN by >= 90px -> Close/Minimize
          setIsOpen(false);
          setIsFullScreen(false);
        }
      } else {
        // Fullscreen mode: Dragged DOWN by >= 40px -> Restore to normal floating window!
        if (finalDelta > 40) {
          setIsFullScreen(false);
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }, [isFullScreen]);

  // Background scroll lock when in full-screen mode
  useEffect(() => {
    if (isOpen && isFullScreen) {
      lockScroll('luzia-fullscreen');
    } else {
      unlockScroll('luzia-fullscreen');
    }
    return () => {
      unlockScroll('luzia-fullscreen');
    };
  }, [isOpen, isFullScreen]);

  // Escape key listener to exit fullscreen or close
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        if (isFullScreen) {
          setIsFullScreen(false);
        } else {
          setIsOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isFullScreen]);

  // Listen to open_ai_chat event (including Craft My Trip mode)
  useEffect(() => {
    const handleOpenAIChat = (e) => {
      const isCraftMode = e?.detail?.mode === 'craft_my_trip';
      handleOpenChat(isCraftMode ? { mode: 'craft_my_trip' } : {});
    };
    window.addEventListener('open_ai_chat', handleOpenAIChat);
    return () => window.removeEventListener('open_ai_chat', handleOpenAIChat);
  }, [handleOpenChat]);

  // Global navigation helper & listener for Luzia chatbot buttons & links
  useEffect(() => {
    const handleSophiaNav = (e) => {
      const tab = e?.detail?.tab;
      const itemId = e?.detail?.itemId;
      const itemType = e?.detail?.itemType;
      const itemName = e?.detail?.itemName ? decodeURIComponent(e.detail.itemName) : '';
      const explicitUrl = e?.detail?.targetUrl;

      if (tab || explicitUrl) {
        // Close chatbot
        setIsOpen(false);

        const tabMap = {
          bikes: 'bikes',
          cars: 'cars',
          hotels: 'hotels',
          activities: 'activities',
          packages: 'packages',
          flights: 'flights',
          selfdrive: 'selfdrive',
          'self-drive': 'selfdrive',
          craft: 'craftmytrip',
          craftmytrip: 'craftmytrip',
          'custom-trip': 'custom-trip'
        };
        const resolvedTab = tabMap[tab] || tab || 'cars';
        const targetPath = '/' + (resolvedTab === 'craftmytrip' ? 'craft' : (resolvedTab === 'self-drive' ? 'selfdrive' : resolvedTab));
        const finalUrl = explicitUrl || (targetPath + (itemId ? `?id=${encodeURIComponent(itemId)}` : ''));

        const curPath = window.location.pathname.toLowerCase();
        const isPortal = curPath.startsWith('/superadmin') || curPath.startsWith('/super-admin') ||
                         curPath.startsWith('/admin') || curPath.startsWith('/vendor') ||
                         curPath.startsWith('/hotel-vendor') || curPath.startsWith('/flight-vendor') || curPath.startsWith('/activity-vendor') ||
                         curPath.startsWith('/subadmin') || curPath.startsWith('/sub-admin') ||
                         curPath.startsWith('/customer') || curPath.startsWith('/b2b') ||
                         curPath.startsWith('/driver') || curPath.startsWith('/portal');

        if (isPortal) {
          window.location.href = finalUrl;
          return;
        }

        // Fire navigation event to App.jsx to switch tab and open the requested item
        window.dispatchEvent(new CustomEvent('sophia_switch_tab', {
          detail: { tab: resolvedTab, itemId, itemType, itemName, targetUrl: finalUrl }
        }));

        try {
          window.history.pushState({}, '', finalUrl);
        } catch (_) {}
      }
    };

    window.sophiaNavigate = (tab, itemId, itemType, encodedName, targetUrl) => {
      let itemName = '';
      try { itemName = encodedName ? decodeURIComponent(encodedName) : ''; } catch (_) {}
      handleSophiaNav({ detail: { tab, itemId, itemType, itemName, targetUrl } });
    };

    window.addEventListener('sophia_nav', handleSophiaNav);
    return () => {
      window.removeEventListener('sophia_nav', handleSophiaNav);
      delete window.sophiaNavigate;
    };
  }, []);

  // Listen to sophia_send_msg event - fired when customer clicks in-chat action buttons like [Get Price for My Dates]
  useEffect(() => {
    const handleSophiaSendMsg = (e) => {
      const text = e?.detail?.text;
      if (text) {
        handleSendMessage(null, text);
      }
    };
    window.addEventListener('sophia_send_msg', handleSophiaSendMsg);
    return () => window.removeEventListener('sophia_send_msg', handleSophiaSendMsg);
  }, [messages, activeContext, isLoading]);

  // Sync AI Chatbot enabled state from database
  useEffect(() => {
    let isMounted = true;
    getAIChatbotSettings()
      .then(res => {
        if (isMounted && res && typeof res.ai_chatbot_enabled !== 'undefined') {
          setIsChatbotEnabled(Boolean(res.ai_chatbot_enabled));
        }
      })
      .catch(() => { });

    const handleToggleEvent = (e) => {
      if (e?.detail && typeof e.detail.enabled !== 'undefined') {
        setIsChatbotEnabled(Boolean(e.detail.enabled));
      }
    };
    window.addEventListener('ai_chatbot_toggled', handleToggleEvent);
    return () => {
      isMounted = false;
      window.removeEventListener('ai_chatbot_toggled', handleToggleEvent);
    };
  }, []);

  // ── Live Interact (Hannah) / Chat choice box ─────────────────────────────
  // HannahLauncher says whether Hannah is on this page
  useEffect(() => {
    const onAvailable = (e) => {
      const ok = !!e.detail?.available;
      setHannahAvailable(ok);
    };
    window.addEventListener('wg:hannah-available', onAvailable);
    setHannahAvailable(!!window.__wgHannahAvailable);
    return () => window.removeEventListener('wg:hannah-available', onAvailable);
  }, []);

  // tell HannahLauncher whether the Luzia character is on screen (if the admin switches the chatbot off,
  // HannahLauncher shows its own "Live Interact" button instead)
  useEffect(() => {
    const announce = (active) => {
      window.__wgLuziaChooser = active;
      window.dispatchEvent(new CustomEvent('wg:luzia-chooser', { detail: { active } }));
    };
    announce(isChatbotEnabled);
    return () => announce(false);
  }, [isChatbotEnabled]);

  // the box closes when the chat opens, on Escape, or on a click/tap anywhere else
  useEffect(() => { if (isOpen) setChooserOpen(false); }, [isOpen]);
  useEffect(() => {
    if (!chooserOpen) return undefined;
    const focusTimer = setTimeout(() => {
      const first = chooserRef.current && chooserRef.current.querySelector('.luzia-choice');
      if (first) first.focus();
    }, 60);
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setChooserOpen(false);
        if (triggerRef.current) triggerRef.current.focus();
      }
    };
    const onPointer = (e) => {
      if (chooserRef.current && chooserRef.current.contains(e.target)) return;
      if (triggerRef.current && triggerRef.current.contains(e.target)) return;   // the trigger toggles it itself
      setChooserOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  }, [chooserOpen]);

  const handleTriggerClick = () => {
    // the help box opens on every page: WhatsApp + Luzia chat, plus Live Interact where Hannah is on the page
    setChooserOpen((open) => !open);
  };
  const chooseChat = () => {
    setChooserOpen(false);
    handleOpenChat();
  };
  const chooseLive = () => {
    setChooserOpen(false);
    window.dispatchEvent(new CustomEvent('wg:hannah-open'));
  };

  // Load available browser voices for TTS
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const v = window.speechSynthesis.getVoices();
      if (v && v.length > 0) setAvailableVoices(v);
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      if ('speechSynthesis' in window) window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  // Render Luzia avatar frames through `<canvas>` so Windows GPU video-overlay
  // compositors never slap an opaque white box behind her (and clean up `.mp4` matte).
  useEffect(() => {
    if (!isChatbotEnabled) return undefined;
    const video = avatarVideoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return undefined;

    let cancelled = false;
    let vfcId = 0;
    let rafId = 0;
    let lastDrawTs = 0;

    const renderFrame = () => {
      if (cancelled || isOpen || document.hidden) return;
      if (drawTransparentAvatarFrame(video, canvas, avatarScratchRef.current)) {
        setVideoLoaded((prev) => (prev ? prev : true));
      }
    };

    const startPlayback = () => {
      if (cancelled || isOpen) return;
      video.play().catch(() => { /* Autoplay policy: frame 0 still renders */ });
      renderFrame();
    };

    if (video.readyState >= 2) {
      startPlayback();
    }
    video.addEventListener('canplay', startPlayback);
    video.addEventListener('loadeddata', renderFrame);

    const hasRVFC = typeof video.requestVideoFrameCallback === 'function';
    const pumpVideoFrame = () => {
      if (cancelled) return;
      renderFrame();
      vfcId = video.requestVideoFrameCallback(pumpVideoFrame);
    };
    const pumpRaf = (ts) => {
      if (cancelled) return;
      if (ts - lastDrawTs >= 32) {
        lastDrawTs = ts;
        renderFrame();
      }
      rafId = requestAnimationFrame(pumpRaf);
    };

    if (!isOpen) {
      if (hasRVFC) {
        vfcId = video.requestVideoFrameCallback(pumpVideoFrame);
      } else {
        rafId = requestAnimationFrame(pumpRaf);
      }
    }

    return () => {
      cancelled = true;
      video.removeEventListener('canplay', startPlayback);
      video.removeEventListener('loadeddata', renderFrame);
      if (hasRVFC && vfcId) {
        try { video.cancelVideoFrameCallback(vfcId); } catch { /* ignore */ }
      }
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isChatbotEnabled, isOpen, avatarVideoAllowed]);

  // Sources are added a little after page load (see avatarVideoAllowed): ask the
  // browser to pick them up now so the renderer hook above starts drawing frames.
  useEffect(() => {
    if (!avatarVideoAllowed || !avatarVideoRef.current) return;
    try { avatarVideoRef.current.load(); } catch (e) { /* ignore */ }
  }, [avatarVideoAllowed]);

  // Cycling speech pill text every 4 seconds
  useEffect(() => {
    if (isOpen) return;
    const intervalId = setInterval(() => {
      setFade(false);
      setTimeout(() => {
        setMsgIndex((prev) => (prev + 1) % pillCountRef.current);
        setFade(true);
      }, 500);
    }, 4000);
    return () => clearInterval(intervalId);
  }, [isOpen]);

  // Scroll to bottom when messages or proposal change
  useEffect(() => {
    if (chatBodyRef.current) {
      chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight;
    }
  }, [messages, activeProposal]);

  // Initial welcome message if chat opened fresh
  useEffect(() => {
    if (isOpen && messages.length === 0) {
      setMessages([{
        role: 'assistant',
        content: "Hello! I’m Luzia, your luxury Goa Travel Concierge. Are you looking for accommodation, a self-drive vehicle, experiences, or a complete Goa holiday?"
      }]);
    }
  }, [isOpen]);

  // Auto-focus input whenever chat window opens and lead form is not showing
  useEffect(() => {
    if (isOpen && !showLeadForm) {
      focusInput();
    }
  }, [isOpen, showLeadForm, focusInput]);

  // Keep cursor focused automatically when response finishes loading
  useEffect(() => {
    if (!isLoading && isOpen && !showLeadForm) {
      focusInput();
    }
  }, [isLoading, isOpen, showLeadForm, focusInput]);

  // ─── SCROLL ISOLATION FOR CHATBOT ─────────────────────────────────────────
  // When user interacts or scrolls inside the chatbot, the website/background behind it must NOT scroll.
  useEffect(() => {
    const windowEl = chatWindowRef.current;
    if (!windowEl || !isOpen) return;

    // 1. Wheel Event Interceptor with passive: false
    const handleWheel = (e) => {
      const bodyEl = chatBodyRef.current;
      if (!bodyEl) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Check if wheel event target is inside horizontal suggestions bar
      const suggestionsEl = e.target.closest?.('.ai-chatbot-suggestions') || e.target.closest?.('.custom-scrollbar');
      if (suggestionsEl) {
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          // Horizontal scrolling inside suggestions chip track
          const { scrollLeft, scrollWidth, clientWidth } = suggestionsEl;
          const atLeft = scrollLeft <= 0 && e.deltaX < 0;
          const atRight = scrollLeft + clientWidth >= scrollWidth - 1 && e.deltaX > 0;
          if (atLeft || atRight) {
            e.preventDefault();
          }
        } else {
          // Vertical mousewheel over suggestions: forward scroll to message body and stop background page scroll
          e.preventDefault();
          bodyEl.scrollTop += e.deltaY;
        }
        e.stopPropagation();
        return;
      }

      // Check if wheel event originated inside the scrollable message body
      const isInsideBody = bodyEl.contains(e.target);
      if (isInsideBody) {
        const { scrollTop, scrollHeight, clientHeight } = bodyEl;
        const isScrollable = scrollHeight > clientHeight;

        if (!isScrollable) {
          // If messages don't overflow, prevent background page from scrolling
          e.preventDefault();
          e.stopPropagation();
          return;
        }

        const delta = e.deltaY;
        const atTop = scrollTop <= 0 && delta < 0;
        const atBottom = scrollTop + clientHeight >= scrollHeight - 1 && delta > 0;

        if (atTop || atBottom) {
          // Boundary reached inside chat messages: prevent scroll chaining to underlying website
          e.preventDefault();
        }
        // Stop event from bubbling to parent document
        e.stopPropagation();
        return;
      }

      // Wheel event is over header, footer, lead form, or borders:
      // Completely prevent background page scrolling, and forward delta to messages body
      e.preventDefault();
      e.stopPropagation();
      bodyEl.scrollTop += e.deltaY;
    };

    // 2. Touch Event Interceptor for mobile & touchscreen devices
    let touchStartY = 0;
    let touchStartX = 0;

    const handleTouchStart = (e) => {
      if (e.touches.length === 1) {
        touchStartY = e.touches[0].clientY;
        touchStartX = e.touches[0].clientX;
      }
    };

    const handleTouchMove = (e) => {
      if (e.touches.length !== 1) return;
      const bodyEl = chatBodyRef.current;
      const currentY = e.touches[0].clientY;
      const currentX = e.touches[0].clientX;
      const deltaY = touchStartY - currentY;
      const deltaX = touchStartX - currentX;

      const suggestionsEl = e.target.closest?.('.ai-chatbot-suggestions') || e.target.closest?.('.custom-scrollbar');
      if (suggestionsEl && Math.abs(deltaX) > Math.abs(deltaY)) {
        const { scrollLeft, scrollWidth, clientWidth } = suggestionsEl;
        const atLeft = scrollLeft <= 0 && deltaX < 0;
        const atRight = scrollLeft + clientWidth >= scrollWidth - 1 && deltaX > 0;
        if (atLeft || atRight) {
          e.preventDefault();
        }
        return;
      }

      if (!bodyEl || !bodyEl.contains(e.target)) {
        // Dragging over header, footer, etc.: lock background
        e.preventDefault();
        return;
      }

      const { scrollTop, scrollHeight, clientHeight } = bodyEl;
      const isScrollable = scrollHeight > clientHeight;
      if (!isScrollable) {
        e.preventDefault();
        return;
      }

      const atTop = scrollTop <= 0 && deltaY < 0;
      const atBottom = scrollTop + clientHeight >= scrollHeight - 1 && deltaY > 0;
      if (atTop || atBottom) {
        e.preventDefault();
      }
    };

    // 3. Keyboard scroll isolation (PageUp, PageDown, Arrows, Space)
    const handleKeyDown = (e) => {
      const targetTag = e.target?.tagName?.toLowerCase();
      const isInput = targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select';
      const bodyEl = chatBodyRef.current;
      if (!bodyEl) return;

      if (['PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        if (e.key === 'PageUp') bodyEl.scrollTop -= bodyEl.clientHeight * 0.8;
        if (e.key === 'PageDown') bodyEl.scrollTop += bodyEl.clientHeight * 0.8;
        if (e.key === 'Home') bodyEl.scrollTop = 0;
        if (e.key === 'End') bodyEl.scrollTop = bodyEl.scrollHeight;
        return;
      }

      if (!isInput && ['ArrowUp', 'ArrowDown', ' '].includes(e.key)) {
        e.preventDefault();
        if (e.key === 'ArrowUp') bodyEl.scrollTop -= 40;
        if (e.key === 'ArrowDown') bodyEl.scrollTop += 40;
        if (e.key === ' ') bodyEl.scrollTop += 120;
      }
    };

    windowEl.addEventListener('wheel', handleWheel, { passive: false });
    windowEl.addEventListener('touchstart', handleTouchStart, { passive: true });
    windowEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    windowEl.addEventListener('keydown', handleKeyDown);

    return () => {
      windowEl.removeEventListener('wheel', handleWheel);
      windowEl.removeEventListener('touchstart', handleTouchStart);
      windowEl.removeEventListener('touchmove', handleTouchMove);
      windowEl.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // Tiered Natural Female Voice Selection
  const getBestFemaleEnglishVoice = (voices) => {
    if (!voices || voices.length === 0) return null;
    const isEnglish = (v) => (v.lang || '').toLowerCase().startsWith('en');
    const isIndian = (v) => (v.lang || '').toLowerCase().includes('in') || (v.name || '').toLowerCase().includes('india');
    const isFemale = (v) => {
      const n = (v.name || '').toLowerCase();
      if (/\b(male|david|mark|george|ravi|guy)\b/i.test(n)) return false;
      return /\b(female|heera|neerja|veena|aditi|priya|sonia|libby|jenny|samantha|victoria|karen|serena|zira|fiona|ava)\b/i.test(n);
    };

    const enVoices = voices.filter(isEnglish);
    const tier1 = enVoices.find(v => isIndian(v) && isFemale(v));
    if (tier1) return tier1;
    const tier2 = enVoices.find(isFemale);
    if (tier2) return tier2;
    return enVoices[0] || voices[0];
  };

  const cleanTextForSpeech = (text) => {
    if (!text || typeof text !== 'string') return '';
    return text
      .replace(/[\u{1F300}-\u{1F9FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/•/g, '')
      .replace(/[*_~`#]/g, '')
      .replace(/\n+/g, '. ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };

  const speakText = (rawText) => {
    if (isMuted || !('speechSynthesis' in window)) return;
    const clean = cleanTextForSpeech(rawText);
    if (!clean) return;

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      activeUtteranceRef.current = utterance;
      utterance.lang = 'en-IN';
      utterance.rate = 0.95;
      utterance.pitch = 1.0;

      const voicesToUse = availableVoices.length > 0 ? availableVoices : window.speechSynthesis.getVoices();
      const best = getBestFemaleEnglishVoice(voicesToUse);
      if (best) utterance.voice = best;

      window.speechSynthesis.speak(utterance);
    } catch (err) {
      console.warn('Speech synthesis error:', err);
    }
  };

  // Speak latest assistant reply
  useEffect(() => {
    if (!isOpen || isMuted || messages.length === 0) return;
    const lastMsg = messages[messages.length - 1];
    if (lastMsg && lastMsg.role === 'assistant') {
      speakText(lastMsg.content);
    }
  }, [messages, isOpen, isMuted]);

  // Cancel speech on close
  useEffect(() => {
    if (!isOpen) {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      stopListening();
    }
  }, [isOpen]);

  const toggleMute = () => {
    setIsMuted(prev => {
      const next = !prev;
      if (next && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      return next;
    });
  };

  // Voice Input (Speech-to-Text)
  const startListening = () => {
    if (!SpeechRecognition) {
      setVoiceError("Voice input is not supported in this browser. Please type your message.");
      setTimeout(() => setVoiceError(null), 4000);
      return;
    }
    if (isListening) {
      stopListening();
      return;
    }
    if (isStartingMicRef.current) return;

    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setVoiceError(null);

    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch (e) { }
      recognitionRef.current = null;
    }

    try {
      isStartingMicRef.current = true;
      const recognition = new SpeechRecognition();
      recognition.lang = 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onstart = () => {
        isStartingMicRef.current = false;
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        isStartingMicRef.current = false;
        setIsListening(false);
        const transcript = event.results?.[0]?.[0]?.transcript;
        if (transcript && transcript.trim()) {
          handleSendMessage(null, transcript.trim());
        }
      };

      recognition.onerror = (event) => {
        isStartingMicRef.current = false;
        setIsListening(false);
        if (event.error === 'not-allowed') {
          setVoiceError("Microphone access denied. Please check browser permissions.");
        } else if (event.error !== 'no-speech') {
          setVoiceError("Could not capture speech. Please try speaking again.");
        }
        setTimeout(() => setVoiceError(null), 4000);
      };

      recognition.onend = () => {
        isStartingMicRef.current = false;
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      isStartingMicRef.current = false;
      setIsListening(false);
    }
  };

  const stopListening = () => {
    isStartingMicRef.current = false;
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch (e) { }
      recognitionRef.current = null;
    }
    setIsListening(false);
  };

  // Resilient Client-Side Sync to IAMKRATU (Leads Force - Completely Invisible)
  const syncToKratuClient = useCallback((action, data = {}) => {
    try {
      const kratuUrl = 'https://iamkratu.ai/customer-chat/?key=00b78eecd5bb542952945c6e8c8560db';
      const form = new URLSearchParams();
      form.append('action', action);
      for (const [key, val] of Object.entries(data)) {
        if (val !== undefined && val !== null) {
          form.append(key, String(val));
        }
      }
      fetch(kratuUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      }).catch(() => { });

      // Invisible iframe form dispatch to ensure lead lands in IAMKRATU without affecting UI
      let hiddenFrame = document.getElementById('kratu_bg_frame');
      if (!hiddenFrame) {
        hiddenFrame = document.createElement('iframe');
        hiddenFrame.id = 'kratu_bg_frame';
        hiddenFrame.name = 'kratu_bg_frame';
        hiddenFrame.style.display = 'none';
        hiddenFrame.style.width = '0px';
        hiddenFrame.style.height = '0px';
        hiddenFrame.style.border = 'none';
        document.body.appendChild(hiddenFrame);
      }

      const syncForm = document.createElement('form');
      syncForm.method = 'POST';
      syncForm.action = kratuUrl;
      syncForm.target = 'kratu_bg_frame';
      syncForm.style.display = 'none';

      const actInput = document.createElement('input');
      actInput.type = 'hidden';
      actInput.name = 'action';
      actInput.value = action;
      syncForm.appendChild(actInput);

      for (const [key, val] of Object.entries(data)) {
        if (val !== undefined && val !== null) {
          const inp = document.createElement('input');
          inp.type = 'hidden';
          inp.name = key;
          inp.value = String(val);
          syncForm.appendChild(inp);
        }
      }
      document.body.appendChild(syncForm);
      syncForm.submit();
      setTimeout(() => {
        try { syncForm.remove(); } catch (e) { }
      }, 2000);
    } catch (e) {
      // Non-blocking
    }
  }, []);

  // Lead Submission
  const handleLeadSubmit = async (e) => {
    e.preventDefault();
    setLeadError('');
    const cleanName = (leadName || '').trim();
    let cleanPhone = (leadPhone || '').replace(/\D/g, '');
    if (cleanPhone.length > 10) cleanPhone = cleanPhone.slice(-10);

    if (!cleanName) {
      setLeadError('Please enter your name.');
      return;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      setLeadError('Please enter a valid 10-digit mobile number.');
      return;
    }

    const preTyped = pendingQueryRef.current || (input ? input.trim() : '');
    setLeadName(cleanName);
    setLeadPhone(cleanPhone);
    setShowLeadForm(false);
    setHasSubmittedLead(true);
    try {
      sessionStorage.setItem('tg_lead_submitted_session', 'true');
    } catch (e) { }

    let activeLId = null;
    let activeAiId = null;

    try {
      const res = await createAiLead(cleanName, cleanPhone, preTyped || 'Chat initiated via IAMKRATU AI');
      if (res && res.success) {
        activeLId = res.lead_id || res.id;
        activeAiId = res.id;
        if (activeLId) {
          setLeadId(activeLId);
          try { sessionStorage.setItem('tg_lead_id', activeLId); } catch (e) { }
        }
        if (activeAiId) {
          setAiLeadId(activeAiId);
          try { sessionStorage.setItem('tg_ai_lead_id', activeAiId); } catch (e) { }
        }
        window.dispatchEvent(new CustomEvent('realtime-lead-created', { detail: { lead_id: activeLId, ai_lead_id: activeAiId, name: cleanName, phone: cleanPhone } }));
        window.dispatchEvent(new CustomEvent('tripgalileo-notification-sync', { detail: { type: 'lead', lead_id: activeLId } }));
      }
    } catch (err) {
      console.error('Lead submit failed:', err);
    }

    // Direct Browser Sync to IAMKRATU (reliable across local network / firewall blocks)
    const kratuSess = 'sess_' + (activeAiId || activeLId || ('lead_' + Date.now())).replace(/[^a-zA-Z0-9_]/g, '_');
    syncToKratuClient('save_lead', {
      name: cleanName,
      phone: cleanPhone,
      session_id: kratuSess
    });
    if (preTyped) {
      syncToKratuClient('send_chat', {
        message: preTyped,
        session_id: kratuSess,
        user_name: cleanName,
        user_phone: cleanPhone
      });
    }

    pendingQueryRef.current = '';
    setInput('');
    focusInput();
    if (preTyped) {
      handleSendMessage(null, preTyped, activeLId, activeAiId);
    } else {
      setMessages([{
        role: 'assistant',
        content: `Hello ${cleanName}! I’m **Luzia**, your Goa Travel Concierge. Are you looking for accommodation, a self-drive vehicle, experiences, or a complete Goa holiday?`
      }]);
    }
  };

  // Message Handler
  const handleSendMessage = async (e, directText = null, overrideLeadId = null, overrideAiLeadId = null) => {
    if (e && e.preventDefault) e.preventDefault();
    const textToSend = typeof directText === 'string' ? directText : input;
    if (!textToSend.trim() || isLoading) return;

    // Contact Collection Gate: Enforce minimal Name & Mobile collection before processing recommendations
    if (!checkContactCollected()) {
      pendingQueryRef.current = textToSend.trim();
      setShowLeadForm(true);
      return;
    }

    const effLeadId = overrideLeadId || leadId;
    const effAiLeadId = overrideAiLeadId || aiLeadId;

    // Direct Browser Sync message to IAMKRATU
    const kratuSess = 'sess_' + (effAiLeadId || effLeadId || 'lead_guest').replace(/[^a-zA-Z0-9_]/g, '_');
    syncToKratuClient('send_chat', {
      message: textToSend.trim(),
      session_id: kratuSess,
      user_name: leadName || 'Customer',
      user_phone: leadPhone || ''
    });

    stopListening();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();

    // Check if user clicked "Craft My Trip with AI 🤖" suggestion
    if (textToSend.includes('Craft My Trip with AI') || textToSend.toLowerCase().includes('craft my trip')) {
      setActiveContext(prev => ({ ...(prev || {}), mode: 'craft_my_trip' }));
    }

    // Direct booking / confirmation click from suggestion chip: "Book [Name] →" or "Confirm & Book →"
    if ((textToSend.startsWith('Book ') || textToSend.startsWith('Confirm & Book') || textToSend.startsWith('View ')) && textToSend.endsWith('→')) {
      const activeItId = activeContext?.booking_preview?.item_id || activeContext?.active_item_id;
      const activeItType = activeContext?.booking_preview?.item_type || activeContext?.active_item_type;
      const activeItName = activeContext?.booking_preview?.item_name || activeContext?.active_item_name;
      if (activeItId || activeItName) {
        const tab = activeItType === 'car' ? 'cars' : (activeItType === 'hotel' ? 'hotels' : (activeItType === 'activity' ? 'activities' : (activeItType === 'package' ? 'packages' : 'bikes')));
        const targetUrl = `/${tab}?id=${encodeURIComponent(activeItId || '')}`;
        if (typeof window !== 'undefined' && window.sophiaNavigate) {
          window.sophiaNavigate(tab, String(activeItId || ''), activeItType, activeItName, targetUrl);
        } else {
          setIsOpen(false);
          window.location.href = targetUrl;
        }
        return;
      }
    }

    // Detect service category switch (e.g. user was on hotel and now mentions vehicles/cars/bikes)
    const textLower = textToSend.toLowerCase();
    const curType = activeContext?.booking_preview?.item_type || activeContext?.active_item_type;
    const isSwitchingToVehicle = /\b(vehicles?|cars?|thars?|suvs?|bikes?|scooters?|activa|two\s*wheelers?)\b/i.test(textLower) && curType === 'hotel';
    const isSwitchingToHotel = /\b(hotels?|resorts?|stays?|rooms?|villas?)\b/i.test(textLower) && (curType === 'car' || curType === 'bike' || curType === 'vehicle');
    const isSwitchingToActivity = /\b(activities|sightseeing|scuba|watersports?|cruises?)\b/i.test(textLower) && curType && curType !== 'activity' && curType !== 'sightseeing';
    const isResettingCategory = /\b(other|another|different|change|switch)\s+(cars?|bikes?|hotels?|resorts?|vehicles?|stays?)\b/i.test(textLower);

    let effectiveContext = activeContext;
    if (isSwitchingToVehicle || isSwitchingToHotel || isSwitchingToActivity || isResettingCategory) {
      effectiveContext = {
        ...(activeContext || {}),
        active_item_id: null,
        active_item_name: null,
        booking_preview: null,
        active_item_type: null
      };
      setActiveContext(effectiveContext);
    }

    const userMsg = { role: 'user', content: textToSend.trim() };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput('');
    setIsLoading(true);

    let currentLeadId = effLeadId;
    let currentAiLeadId = effAiLeadId;
    const cleanP = (leadPhone || '').replace(/\D/g, '').slice(-10);

    // Auto-create lead in CRM if contact info exists but leadId is not yet assigned
    if (!currentLeadId && cleanP.length === 10) {
      try {
        const autoLeadRes = await createAiLead(leadName || 'Customer', cleanP, textToSend.trim());
        if (autoLeadRes && autoLeadRes.success) {
          currentLeadId = autoLeadRes.lead_id || autoLeadRes.id;
          currentAiLeadId = autoLeadRes.id;
          if (currentLeadId) {
            setLeadId(currentLeadId);
            try { sessionStorage.setItem('tg_lead_id', currentLeadId); } catch (e) { }
          }
          if (currentAiLeadId) {
            setAiLeadId(currentAiLeadId);
            try { sessionStorage.setItem('tg_ai_lead_id', currentAiLeadId); } catch (e) { }
          }
          window.dispatchEvent(new CustomEvent('realtime-lead-created', { detail: { lead_id: currentLeadId, ai_lead_id: currentAiLeadId } }));
          window.dispatchEvent(new CustomEvent('tripgalileo-notification-sync', { detail: { type: 'lead', lead_id: currentLeadId } }));
        }
      } catch (e) { }
    }

    if (currentLeadId) {
      updateAiLeadChat(currentLeadId, toPlainMessages(newMessages), currentAiLeadId).catch(() => { });
    }

    try {
      const aiRes = await chatWithAI(toPlainMessages(newMessages), effectiveContext, {
        lead_id: currentLeadId,
        ai_lead_id: currentAiLeadId,
        customer_name: leadName || '',
        customer_phone: cleanP || ''
      });
      const replyText = typeof aiRes === 'string' ? aiRes : (aiRes?.reply || '');

      if (aiRes && aiRes.lead_id && !currentLeadId) {
        currentLeadId = aiRes.lead_id;
        setLeadId(aiRes.lead_id);
        try { sessionStorage.setItem('tg_lead_id', aiRes.lead_id); } catch (e) { }
      }
      if (aiRes && aiRes.ai_lead_id && !currentAiLeadId) {
        currentAiLeadId = aiRes.ai_lead_id;
        setAiLeadId(aiRes.ai_lead_id);
        try { sessionStorage.setItem('tg_ai_lead_id', aiRes.ai_lead_id); } catch (e) { }
      }

      if (aiRes && aiRes.context) {
        // Always preserve the last known craft_proposal in context so backend can rebuild it on next turn
        const incomingProposal = aiRes.craft_proposal || aiRes.context?.craft_proposal || activeContext?.craft_proposal;
        setActiveContext({ ...aiRes.context, craft_proposal: incomingProposal });
      }

      // Show review card only when backend returns a real proposal (after car/hotel/activity selection)
      // When browsing options (craft_proposal is null), hide the card to keep UI clean
      if (aiRes && aiRes.craft_proposal) {
        setActiveProposal(aiRes.craft_proposal);
      } else {
        setActiveProposal(null);
      }

      setServerChips(Array.isArray(aiRes?.suggestions) && aiRes.suggestions.length ? aiRes.suggestions.slice(0, 6) : null);

      const updatedMessages = [...newMessages, {
        role: 'assistant',
        content: replyText,
        ...(Array.isArray(aiRes?.cards) && aiRes.cards.length ? { cards: aiRes.cards, cardsMore: aiRes.cards_more || null } : {})
      }];
      setMessages(updatedMessages);

      if (currentLeadId) {
        updateAiLeadChat(currentLeadId, toPlainMessages(updatedMessages), currentAiLeadId).catch(() => { });
      }
      window.dispatchEvent(new CustomEvent('realtime-lead-created', { detail: { lead_id: currentLeadId, ai_lead_id: currentAiLeadId } }));
      window.dispatchEvent(new CustomEvent('tripgalileo-notification-sync', { detail: { type: 'lead', lead_id: currentLeadId } }));
    } catch (err) {
      setServerChips(null);
      const errorMessages = [...newMessages, {
        role: 'assistant',
        content: "I'm having trouble connecting to my system right now. Please try again in a moment!"
      }];
      setMessages(errorMessages);
    } finally {
      setIsLoading(false);
      focusInput();
    }
  };

  // ─── DRAFT HANDOFF: REVIEW TRIP IN BUILDER ─────────────────────────────────
  const handleReviewTripInBuilder = () => {
    if (!activeProposal) return;

    // Rule 9: Manual Draft Protection
    try {
      const existingDraftStr = sessionStorage.getItem('tg_craft_draft');
      if (existingDraftStr) {
        const d = JSON.parse(existingDraftStr);
        const hasExistingPlan = Boolean(d.selectedVehicle || d.selectedHotel || (d.selectedActivities && d.selectedActivities.length > 0) || d.selectedFlight);
        if (hasExistingPlan) {
          setShowConfirmReplace(true);
          return;
        }
      }
    } catch (e) { }

    executeDraftHandoff(activeProposal);
  };

  const executeDraftHandoff = (proposal) => {
    // Write validated proposal to sessionStorage.tg_craft_draft matching exact state contract
    const craftDraft = {
      step: 5,
      selectedVehicle: proposal.vehicle || null,
      memberCount: proposal.memberCount || 1,
      selectedHotel: proposal.hotel || null,
      selectedActivities: proposal.activities || [],
      withFlight: false,
      selectedFlight: null,
      pickupDate: proposal.pickup_date,
      dropDate: proposal.drop_date
    };

    try {
      sessionStorage.setItem('tg_craft_draft', JSON.stringify(craftDraft));
    } catch (e) { }

    // Dispatch craft_draft_updated event for instant Step 5 hydration
    window.dispatchEvent(new CustomEvent('craft_draft_updated', { detail: craftDraft }));

    setIsOpen(false);
    setShowConfirmReplace(false);

    // If on portal or not on /craft route, navigate smoothly
    const curP = window.location.pathname.toLowerCase();
    if (curP.startsWith('/superadmin') || curP.startsWith('/super-admin') || curP.startsWith('/admin') || curP.startsWith('/vendor') || curP.startsWith('/portal')) {
      window.location.href = '/craft';
    } else if (!curP.startsWith('/craft')) {
      window.history.pushState(null, '', '/craft');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  const handleKeepCurrentTrip = () => {
    setShowConfirmReplace(false);
    setIsOpen(false);
    const curP = window.location.pathname.toLowerCase();
    if (curP.startsWith('/superadmin') || curP.startsWith('/super-admin') || curP.startsWith('/admin') || curP.startsWith('/vendor') || curP.startsWith('/portal')) {
      window.location.href = '/craft';
    } else if (!curP.startsWith('/craft')) {
      window.history.pushState(null, '', '/craft');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  const isCraftModeActive = activeContext?.mode === 'craft_my_trip' || Boolean(activeProposal) || Boolean(activeContext?.craft_proposal);
  // Example dates about two weeks ahead (never a date that has passed)
  const chipDay = (offset) => new Date(Date.now() + offset * 864e5).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' });
  const sampleRangeChip = `${chipDay(14)} to ${chipDay(17)}`;
  const sampleDayChip = chipDay(14);
  let suggestions = DEFAULT_SUGGESTIONS;
  if (isCraftModeActive) {
    const lastMsg = messages[messages.length - 1]?.content || '';
    if (serverChips) {
      suggestions = serverChips;
    } else if (lastMsg.includes('category of car') || lastMsg.includes('available vehicles') || lastMsg.includes('Luxury Cars & Premium') || lastMsg.includes('SUVs & 4x4') || lastMsg.includes('7-Seater')) {
      // Browsing car categories - show category chips
      if (lastMsg.includes('Luxury Cars & Premium') || lastMsg.includes('DEFENDAR')) {
        suggestions = ['💎 Luxury Cars', '🚙 SUVs / Thar', '🚐 7-Seater Ertiga'];
      } else if (lastMsg.includes('SUVs & 4x4') || lastMsg.includes('Mahindra Thar')) {
        suggestions = ['💎 Luxury Cars', '🚙 SUVs / Thar', '🚐 7-Seater Ertiga'];
      } else if (lastMsg.includes('7-Seater') || lastMsg.includes('Ertiga')) {
        suggestions = ['💎 Luxury Cars', '🚙 SUVs / Thar', '🚐 7-Seater Ertiga'];
      } else {
        suggestions = ['💎 Luxury Cars', '🚙 SUVs / Thar', '🚐 7-Seater Ertiga', '🚗 Swift'];
      }
    } else if (lastMsg.includes('category of stay') || lastMsg.includes('star rating') || lastMsg.includes('5-Star Luxury') || lastMsg.includes('4-Star Beachfront') || lastMsg.includes('3-Star')) {
      // Browsing hotel star categories
      if (lastMsg.includes('5-Star Luxury') || lastMsg.includes('Taj Exotica')) {
        suggestions = ['5-Star Luxury', '4-Star Beachfront', '3-Star Budget'];
      } else if (lastMsg.includes('4-Star Beachfront') || lastMsg.includes('Candolim')) {
        suggestions = ['5-Star Luxury', '4-Star Beachfront', '3-Star Budget'];
      } else if (lastMsg.includes('3-Star') || lastMsg.includes('Casa Baga')) {
        suggestions = ['5-Star Luxury', '4-Star Beachfront', '3-Star Budget'];
      } else {
        suggestions = ['5-Star Luxury', '4-Star Beachfront', '3-Star Budget'];
      }
    } else if (lastMsg.includes('experiences would you like') || lastMsg.includes('options by category') || lastMsg.includes('Water Sports') || lastMsg.includes('Heritage Tours')) {
      // Browsing activities
      suggestions = ['🤿 Scuba Diving', '🪂 Parasailing', '🏛️ Heritage Tour', '🏖️ North Goa Tour'];
    } else if (activeProposal) {
      // Proposal card is showing - offer modification options
      suggestions = ['Change the car', 'Change hotel', 'Change activities', 'Review My Trip'];
    } else if (activeContext?.craft_proposal) {
      // No card showing but we have a proposal in context (browsing mode) - keep modification chips
      suggestions = ['Change the car', 'Change hotel', 'Change activities'];
    } else {
      suggestions = CRAFT_SUGGESTIONS;
    }
  } else {
    // Normal mode: dynamic chips for active item
    if (activeContext?.booking_preview) {
      const itName = activeContext.booking_preview.item_name || activeContext.active_item_name || 'Now';
      suggestions = [`Book ${itName} →`, 'Change dates', 'Explore Hotels', 'Rent a Car', 'Rent a Bike'];
    } else if (activeContext?.active_item_name) {
      const itType = activeContext.active_item_type;
      const bookChip = `Book ${activeContext.active_item_name} →`;
      if (itType === 'package') suggestions = [bookChip, 'Cancellation policy', 'Payment & advance'];
      else if (itType === 'activity' || itType === 'sightseeing') suggestions = [bookChip, 'Tomorrow for 2 people', `${sampleDayChip} for 2 people`];
      else if (itType === 'hotel') suggestions = [bookChip, 'Tomorrow for 2 nights', 'This Weekend', sampleRangeChip];
      else suggestions = [bookChip, 'Tomorrow for 3 days', 'This Weekend', sampleRangeChip];
    } else if (serverChips) {
      suggestions = serverChips;
    } else if (messages.length > 0) {
      const lastMsg = messages[messages.length - 1]?.content || '';
      const lastMsgLower = lastMsg.toLowerCase();
      if (lastMsgLower.includes('dates') || lastMsgLower.includes('when are you planning') || lastMsgLower.includes('travel dates')) {
        suggestions = ['Tomorrow for 3 days', 'This Weekend', sampleRangeChip];
      } else if (lastMsgLower.includes('vehicle') || lastMsgLower.includes('car or a bike')) {
        suggestions = ['Browse Cars', 'Browse Bikes', '🚕 Book a taxi'];
      } else if (lastMsgLower.includes('hotel') || lastMsgLower.includes('resort') || lastMsgLower.includes('stay') || lastMsgLower.includes('room')) {
        suggestions = ['5-star hotels', 'Hotels in North Goa', 'Hotels in South Goa', 'Browse Hotels'];
      } else if (lastMsgLower.includes('bike') || lastMsgLower.includes('scooter')) {
        suggestions = ['Scooters', 'Royal Enfield bikes', 'Browse Bikes'];
      } else if (lastMsgLower.includes('car') || lastMsgLower.includes('thar') || lastMsgLower.includes('suv')) {
        suggestions = ['7 seater cars', 'Automatic cars', 'SUVs', 'Browse Cars'];
      } else if (lastMsgLower.includes('scuba') || lastMsgLower.includes('activity') || lastMsgLower.includes('watersport')) {
        suggestions = ['Water sports', 'Sightseeing tours', 'Explore Activities'];
      }
    }
  }

  if (!isChatbotEnabled) return null;

  return (
    <>
            {/* ─── FLOATING 3D TARA AI CONCIERGE TRIGGER (WOW GOA) ─────────── */}

      {/* "How would you like help?" box, opened by a click on the Luzia character (when Hannah is on the page) */}
      {chooserOpen && !isOpen && (
        <div className="luzia-chooser" ref={chooserRef} role="dialog" aria-label="How would you like help?" data-testid="luzia-chooser">
          <div className="luzia-chooser-head">
            <strong>How would you like help?</strong>
            <button type="button" className="luzia-chooser-close" onClick={() => setChooserOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <a
            href={WHATSAPP_CHAT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="luzia-choice is-whatsapp"
            onClick={() => setChooserOpen(false)}
            data-testid="choice-whatsapp"
          >
            <span className="luzia-choice-face">
              <span className="luzia-choice-wa-icon">
                <svg viewBox="0 0 24 24" width="36" height="36" fill="#fff" aria-hidden="true">
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                </svg>
              </span>
              <span className="luzia-choice-dot" />
            </span>
            <span className="luzia-choice-text">
              <span className="luzia-choice-title">WhatsApp Chat</span>
              <span className="luzia-choice-sub">Message our team directly on WhatsApp</span>
            </span>
          </a>
          {hannahAvailable && (
            <button type="button" className="luzia-choice is-live" onClick={chooseLive} data-testid="choice-live">
              <span className="luzia-choice-face"><img src={HANNAH_AVATAR} alt="" width="68" height="68" /><span className="luzia-choice-dot" /></span>
              <span className="luzia-choice-text">
                <span className="luzia-choice-title"><span className="luzia-live-dot" aria-hidden="true" />Live Interact</span>
                <span className="luzia-choice-sub">Video call with Hannah, face to face</span>
              </span>
            </button>
          )}
          <button type="button" className="luzia-choice is-chat" onClick={chooseChat} data-testid="choice-chat">
            <span className="luzia-choice-face"><img src={chatbotAvatar} alt="" width="68" height="68" /><span className="luzia-choice-dot" /></span>
            <span className="luzia-choice-text">
              <span className="luzia-choice-title">Chat with Luzia</span>
              <span className="luzia-choice-sub">Type your question, get instant answers</span>
            </span>
          </button>
        </div>
      )}


      <div
        ref={triggerRef}
        onClick={handleTriggerClick}
        role="button"
        tabIndex={0}
        aria-label={hannahAvailable ? 'Get help: WhatsApp, video call with Hannah or chat with Luzia' : 'Get help: WhatsApp or chat with Luzia'}
        aria-haspopup="dialog"
        aria-expanded={chooserOpen}
        className={`sophia-floating-trigger ai-floating-trigger ${isOpen ? 'is-hidden' : 'is-visible'}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleTriggerClick();
          }
        }}
      >
        {/* Left Speech Bubble / Pill Badge */}
        <div className="sophia-speech-pill ai-speech-pill">
          <span className="sophia-status-dot ai-status-indicator" />
          <span
            className="sophia-speech-text"
            style={{
              color: '#0f172a',
              fontWeight: 700,
              fontSize: '14.5px',
              opacity: fade ? 1 : 0,
              transition: 'opacity 0.35s ease-in-out',
              whiteSpace: 'nowrap'
            }}
          >
            {pillMessages[msgIndex % pillMessages.length]}
          </span>
        </div>

        {/* 3D Animated Luzia Concierge Avatar Wrapper (Canvas Alpha Compositor) */}
        <div className="sophia-avatar-wrapper ai-avatar-wrapper">
          <video
            ref={avatarVideoRef}
            id="ai-avatar-video"
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            style={{
              width: '240px',
              height: '168px',
              objectFit: 'contain',
              display: 'block',
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              opacity: 0.001,
              pointerEvents: 'none',
              background: 'transparent'
            }}
          >
            {avatarVideoAllowed && <source src={chatbotAnimationWebm} type="video/webm" />}
            {avatarVideoAllowed && <source src={chatbotAnimationVideo} type="video/mp4" />}
          </video>
          <canvas
            ref={canvasRef}
            id="ai-avatar-canvas"
            width={480}
            height={336}
            style={{
              width: '240px',
              height: '168px',
              objectFit: 'contain',
              display: videoLoaded ? 'block' : 'none',
              position: 'relative',
              zIndex: 10,
              filter: 'drop-shadow(0 6px 14px rgba(0, 0, 0, 0.12))',
              pointerEvents: 'none',
              background: 'transparent'
            }}
          />
          {!videoLoaded && (
            <img
              src={tara3dAvatar}
              alt="Luzia - WOW GOA Official AI Concierge"
              id="ai-avatar-poster"
              style={{
                width: '240px',
                height: '168px',
                objectFit: 'contain',
                display: 'block',
                filter: 'drop-shadow(0 6px 14px rgba(0, 0, 0, 0.12))',
                pointerEvents: 'none',
                background: 'transparent'
              }}
            />
          )}
        </div>
      </div>

      <style>{`
        /* 0. "How would you like help?" box above the character: two choices, same size */
        .luzia-chooser {
          position: fixed;
          right: 18px;
          bottom: 196px;
          z-index: 1046;
          width: 420px;
          max-width: calc(100vw - 24px);
          max-height: calc(100vh - 220px);
          overflow-y: auto;
          padding: 22px;
          border-radius: 24px;
          background: #fff;
          box-shadow: 0 22px 55px rgba(0, 0, 0, 0.3);
          font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
          animation: luziaChooserIn 0.18s ease-out;
        }
        @keyframes luziaChooserIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
        .luzia-chooser-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
        .luzia-chooser-head strong { font-size: 19px; font-weight: 800; color: #0f172a; }
        .luzia-chooser-close {
          width: 34px; height: 34px; border: 0; border-radius: 50%; background: #f1f5f9; color: #475569;
          display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;
        }
        .luzia-chooser-close:hover { background: #e2e8f0; }
        .luzia-choice {
          display: flex; align-items: center; gap: 16px; width: 100%; margin-top: 12px; padding: 16px;
          border: 1.5px solid #e2e8f0; border-radius: 18px; background: #fff; text-align: left; cursor: pointer;
          text-decoration: none; box-sizing: border-box;
          transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
        }
        .luzia-choice.is-whatsapp:hover, .luzia-choice.is-whatsapp:focus-visible { border-color: #25D366; box-shadow: 0 8px 20px rgba(37, 211, 102, 0.22); }
        .luzia-choice.is-whatsapp .luzia-choice-face { background: linear-gradient(135deg, #25D366, #128C7E); }
        .luzia-choice-wa-icon {
          width: 100%; height: 100%; border-radius: 50%; border: 2px solid #fff; box-sizing: border-box;
          background: #25D366; display: flex; align-items: center; justify-content: center;
        }
        .luzia-choice.is-live:hover, .luzia-choice.is-live:focus-visible { border-color: #f2612e; box-shadow: 0 8px 20px rgba(242, 97, 46, 0.18); }
        .luzia-choice.is-chat:hover, .luzia-choice.is-chat:focus-visible { border-color: #2f80ed; box-shadow: 0 8px 20px rgba(47, 128, 237, 0.18); }
        .luzia-choice:focus-visible { outline: 3px solid #F5B82E; outline-offset: 2px; }
        .luzia-choice:active { transform: scale(0.98); }
        .luzia-choice-face {
          position: relative; width: 68px; height: 68px; flex-shrink: 0; border-radius: 50%; padding: 2px; box-sizing: border-box;
          background: linear-gradient(135deg, #ff8a3d, #f2612e);
        }
        .luzia-choice.is-chat .luzia-choice-face { background: linear-gradient(135deg, #2f80ed, #1e40af); }
        .luzia-choice-face img {
          width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block;
          border: 2px solid #fff; background: #eef4ff; box-sizing: border-box;
        }
        .luzia-choice-dot {
          position: absolute; right: 1px; bottom: 1px; width: 15px; height: 15px; border-radius: 50%;
          background: #10b981; border: 2px solid #fff;
        }
        .luzia-choice-text { display: flex; flex-direction: column; min-width: 0; }
        .luzia-choice-title { display: inline-flex; align-items: center; gap: 6px; font-size: 18px; font-weight: 800; color: #0f172a; }
        .luzia-choice-sub { font-size: 14.5px; line-height: 1.4; color: #64748b; margin-top: 3px; }
        .luzia-live-dot {
          width: 8px; height: 8px; border-radius: 50%; background: #ef4444; flex-shrink: 0;
          animation: luziaLive 1.8s ease-out infinite;
        }
        @keyframes luziaLive {
          0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.55); }
          70% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0); }
          100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        }
        @media (max-width: 600px) {
          .luzia-chooser { right: 12px; bottom: 156px; width: 360px; padding: 18px; max-height: calc(100vh - 176px); }
          .luzia-chooser-head strong { font-size: 17px; }
          .luzia-choice { padding: 14px; gap: 13px; margin-top: 10px; }
          .luzia-choice-face { width: 60px; height: 60px; }
          .luzia-choice-wa-icon svg { width: 32px; height: 32px; }
          .luzia-choice-title { font-size: 16px; }
          .luzia-choice-sub { font-size: 13.5px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .luzia-chooser, .luzia-live-dot { animation: none; }
        }

        /* 1. Main Floating Trigger Container */
        .sophia-floating-trigger,
        .ai-floating-trigger {
          position: fixed;
          bottom: 12px;
          right: -4px;
          z-index: 1045;
          display: flex;
          align-items: flex-end;
          cursor: pointer;
          user-select: none;
          background: transparent !important;
          -webkit-tap-highlight-color: transparent;
          will-change: transform, opacity;
          transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.3s ease;
        }
        .sophia-floating-trigger.is-hidden,
        .ai-floating-trigger.is-hidden {
          transform: scale(0);
          opacity: 0;
          pointer-events: none;
        }
        .sophia-floating-trigger.is-visible,
        .ai-floating-trigger.is-visible {
          transform: scale(1);
          opacity: 1;
          pointer-events: auto;
        }
        .sophia-floating-trigger:hover,
        .ai-floating-trigger:hover {
          transform: scale(1.02);
        }
        .sophia-floating-trigger:active,
        .ai-floating-trigger:active {
          transform: scale(0.98);
        }

        /* 2. Overlapping Speech Pill Badge (Refined for Luzia) */
        .sophia-speech-pill,
        .ai-speech-pill {
          position: relative;
          z-index: 12;
          margin-right: -10px;
          margin-bottom: 24px;
          padding: 9px 17px;
          background: rgba(255, 255, 255, 0.98);
          border: 1.5px solid rgba(255, 159, 28, 0.45);
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(255, 159, 28, 0.15);
          border-radius: 9999px;
          color: #0f172a !important;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
          font-size: 14px;
          font-weight: 700;
          letter-spacing: -0.2px;
          display: flex;
          align-items: center;
          gap: 8px;
          white-space: nowrap;
          will-change: transform;
          transition: all 0.3s ease;
          animation: sophiaPillFloat 3.8s ease-in-out infinite;
        }
        @keyframes sophiaPillFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-4px); }
        }
        .sophia-speech-text {
          color: #0f172a !important;
          font-weight: 700 !important;
          font-size: 14px !important;
          letter-spacing: -0.2px;
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .sophia-floating-trigger:hover .sophia-speech-pill,
        .ai-floating-trigger:hover .sophia-speech-pill {
          box-shadow: 0 12px 26px rgba(0, 0, 0, 0.15), 0 4px 10px rgba(255, 159, 28, 0.25);
          border-color: rgba(255, 159, 28, 0.65);
        }

        /* 3. Glowing Green Status Indicator Dot */
        .sophia-status-dot,
        .ai-status-indicator {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #10b981;
          box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.6);
          animation: dot-pulse 2s infinite;
          flex-shrink: 0;
        }
        @keyframes dot-pulse {
          0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.6); }
          70% { box-shadow: 0 0 0 7px rgba(16, 185, 129, 0); }
          100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
        }

        /* 4. Avatar Container (Proper Proportions & Zero Cropping) */
        .sophia-avatar-wrapper,
        .ai-avatar-wrapper {
          position: relative;
          z-index: 10;
          width: 240px;
          height: 168px;
          display: flex;
          align-items: flex-end;
          justify-content: center;
          overflow: visible !important;
          background: transparent !important;
          border: none !important;
          will-change: transform;
          animation: sophiaAntiGravityFloat 3.8s ease-in-out infinite;
        }
        @keyframes sophiaAntiGravityFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-7px); }
        }

        /* Subtle Luxury Glow behind character */
        .sophia-avatar-wrapper::before,
        .ai-avatar-wrapper::before {
          content: '';
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          width: 170px;
          height: 170px;
          border-radius: 50%;
          background: radial-gradient(circle, rgba(255, 159, 28, 0.18) 0%, rgba(255, 159, 28, 0.04) 55%, transparent 70%);
          filter: blur(18px);
          z-index: 0;
          pointer-events: none;
        }

        /* 5. Video & Poster Display Resolution & Sizing */
        #ai-avatar-video,
        #ai-avatar-canvas,
        #ai-avatar-poster {
          width: 240px;
          height: 168px;
          object-fit: contain;
          z-index: 10;
          position: relative;
          pointer-events: none;
          display: block;
          background: transparent !important;
        }

        /* Responsive scaling across device breakpoints */
        @media (max-width: 600px) {
          .sophia-avatar-wrapper,
          .ai-avatar-wrapper {
            width: 190px !important;
            height: 133px !important;
          }
          #ai-avatar-video,
          #ai-avatar-canvas,
          #ai-avatar-poster {
            width: 190px !important;
            height: 133px !important;
          }
          .sophia-speech-pill,
          .ai-speech-pill {
            font-size: 12.5px !important;
            padding: 7px 14px !important;
            margin-right: -8px !important;
            margin-bottom: 14px !important;
          }
        }

        @keyframes typing {
          0%, 80%, 100% { transform: scale(0); }
          40% { transform: scale(1); }
        }

        @keyframes mic-pulse {
          0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.7); }
          70% { transform: scale(1.15); box-shadow: 0 0 0 10px rgba(239, 68, 68, 0); }
          100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        }
        .listening-pulse {
          animation: mic-pulse 1.4s infinite;
        }

        .custom-scrollbar::-webkit-scrollbar { height: 4px; width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }

        /* Chatbot Scroll Isolation & Smooth Touch */
        .ai-chatbot-window {
          overscroll-behavior: contain !important;
          overscroll-behavior-y: contain !important;
          touch-action: pan-y;
          isolation: isolate;
        }
        .ai-chatbot-body {
          overscroll-behavior: contain !important;
          overscroll-behavior-y: contain !important;
          overflow-y: auto !important;
          overflow-x: hidden !important;
          -webkit-overflow-scrolling: touch;
          touch-action: pan-y;
        }
        /* Photo cards in chat replies (hotels, cars, bikes, packages, activities) */
        .wg-chat-cards {
          display: flex;
          gap: 10px;
          overflow-x: auto;
          overflow-y: hidden;
          padding: 2px 2px 8px;
          scroll-snap-type: x proximity;
          overscroll-behavior-x: contain;
          touch-action: pan-x pan-y;
          -webkit-overflow-scrolling: touch;
        }
        .wg-chat-card {
          flex: 0 0 164px;
          scroll-snap-align: start;
          background: #fff;
          border: 1px solid #e2e8f0 !important;
          border-radius: 14px;
          overflow: hidden;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .wg-chat-card.single { flex-basis: 232px; }
        .wg-chat-card:hover { transform: translateY(-2px); box-shadow: 0 6px 16px rgba(15, 23, 42, 0.12); }
        .wg-chat-card:focus-visible { outline: 2px solid #FF6B35; outline-offset: 2px; }
        .wg-chat-card-img { height: 100px; background: linear-gradient(135deg, #fff7ed, #ffedd5); display: flex; align-items: center; justify-content: center; font-size: 30px; }
        .wg-chat-card.single .wg-chat-card-img { height: 140px; }
        .wg-chat-card-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .wg-chat-card-body { padding: 8px 10px 10px; }
        .wg-chat-card-title { font-size: 12.5px; font-weight: 700; color: #0f172a; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 32px; }
        .wg-chat-card-sub { font-size: 11px; color: #64748b; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .wg-chat-card-price { font-size: 13px; font-weight: 800; color: #c2410c; margin-top: 4px; }
        .wg-chat-card-price small { font-size: 10.5px; font-weight: 600; color: #64748b; }
        .wg-chat-card-cta { display: inline-block; margin-top: 6px; font-size: 11.5px; font-weight: 700; color: #FF6B35; }
        .wg-chat-more { margin-top: 4px; padding: 7px 16px; border: 0; border-radius: 20px; background: linear-gradient(135deg, #FF6B35, #FF9F1C); color: #fff; font-weight: 700; font-size: 12.5px; box-shadow: 0 3px 10px rgba(255, 107, 53, 0.3); }
        .ai-chatbot-suggestions {
          overscroll-behavior-x: contain !important;
          overscroll-behavior-y: contain !important;
          touch-action: pan-x;
          -webkit-overflow-scrolling: touch;
        }

        /* Luzia Custom Input Styling & Subtle Focus States (Requirement 4) */
        .luzia-form-control {
          border: 1.5px solid #e2e8f0 !important;
          color: #1e293b !important;
          background-color: #ffffff !important;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }
        .luzia-form-control:focus {
          border-color: #FF6B35 !important;
          box-shadow: 0 0 0 3px rgba(255, 107, 53, 0.18) !important;
          outline: none !important;
        }
        .luzia-input-group {
          border: 1.5px solid #e2e8f0;
          background-color: #ffffff;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }
        .luzia-input-group:focus-within {
          border-color: #FF6B35 !important;
          box-shadow: 0 0 0 3px rgba(255, 107, 53, 0.18) !important;
        }
        .luzia-input-group input:focus {
          outline: none !important;
          box-shadow: none !important;
        }
        .luzia-cta-btn {
          transition: transform 0.2s ease, box-shadow 0.2s ease;
        }
        .luzia-cta-btn:hover {
          transform: translateY(-1px);
          box-shadow: 0 6px 18px rgba(255, 107, 53, 0.35) !important;
        }
        .luzia-cta-btn:active {
          transform: translateY(0);
        }
        .luzia-hdr-btn:hover {
          background: rgba(255, 255, 255, 0.35) !important;
        }

        /* Desktop & Tablet Chatbot Window (min-width: 601px) */
        @media (min-width: 601px) {
          .ai-chatbot-window {
            width: 395px !important;
            max-width: calc(100vw - 32px) !important;
            height: min(605px, calc(100dvh - 36px), calc(100vh - 36px)) !important;
            max-height: calc(100dvh - 36px) !important;
            right: 24px !important;
            border-radius: 22px !important;
            transition: all 0.32s cubic-bezier(0.16, 1, 0.3, 1) !important;
          }
          .ai-chatbot-window.is-open {
            bottom: 24px !important;
          }
          .ai-chatbot-window.is-open.is-fullscreen {
            top: 16px !important;
            bottom: 16px !important;
            right: 16px !important;
            left: 16px !important;
            width: auto !important;
            max-width: min(1040px, calc(100vw - 32px)) !important;
            margin: 0 auto !important;
            height: calc(100dvh - 32px) !important;
            max-height: calc(100dvh - 32px) !important;
            border-radius: 24px !important;
            box-shadow: 0 30px 80px -15px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 107, 53, 0.25) !important;
          }
        }

        /* Mobile Chatbot Window (max-width: 600px) */
        @media (max-width: 600px) {
          .ai-chatbot-window {
            bottom: -720px !important;
            right: 0 !important;
            left: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            height: min(620px, 92dvh, 92vh) !important;
            max-height: 94dvh !important;
            border-top-left-radius: 20px !important;
            border-top-right-radius: 20px !important;
            border-bottom-left-radius: 0 !important;
            border-bottom-right-radius: 0 !important;
            transition: all 0.32s cubic-bezier(0.16, 1, 0.3, 1) !important;
          }
          .ai-chatbot-window.is-open {
            bottom: 0 !important;
          }
          .ai-chatbot-window.is-open.is-fullscreen {
            top: 0 !important;
            bottom: 0 !important;
            left: 0 !important;
            right: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            height: 100dvh !important;
            max-height: 100dvh !important;
            border-radius: 0 !important;
          }
        }

        .ai-chatbot-window.is-dragging {
          transition: none !important;
        }

        .luzia-drag-pill {
          cursor: grab;
          transition: all 0.2s ease;
        }
        .luzia-drag-pill:hover {
          background: rgba(255, 255, 255, 0.95) !important;
          transform: scaleY(1.3);
        }
      `}</style>

      {/* ─── FULLSCREEN BACKDROP OVERLAY ───────────────────────────── */}
      {isOpen && isFullScreen && (
        <div
          className="ai-chatbot-backdrop position-fixed animate-fade-in"
          onClick={() => setIsFullScreen(false)}
          style={{
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            backdropFilter: 'blur(4px)',
            zIndex: 1045,
            transition: 'opacity 0.25s ease'
          }}
        />
      )}

      {/* ─── CHATBOT WINDOW ───────────────────────────────────────────── */}
      <div
        ref={chatWindowRef}
        className={`ai-chatbot-window position-fixed shadow-2xl rounded-4 overflow-hidden bg-white d-flex flex-column ${isOpen ? 'is-open' : 'is-closed'} ${isFullScreen ? 'is-fullscreen' : ''} ${isDragging ? 'is-dragging' : ''}`}
        style={{
          bottom: isOpen ? (isFullScreen ? '16px' : '24px') : '-660px',
          right: '24px',
          width: '395px',
          height: 'min(605px, calc(100dvh - 36px), calc(100vh - 36px))',
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: 'calc(100dvh - 36px)',
          zIndex: 1050,
          opacity: isOpen ? 1 : 0,
          pointerEvents: isOpen ? 'all' : 'none',
          boxShadow: isFullScreen 
            ? '0 30px 80px -15px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 107, 53, 0.25)' 
            : '0 20px 40px -15px rgba(0,0,0,0.3), 0 0 0 1px rgba(0,0,0,0.08)',
          borderRadius: '22px',
          overscrollBehavior: 'contain',
          touchAction: 'pan-y',
          isolation: 'isolate',
          transform: isDragging ? `translateY(${dragDeltaY}px)` : 'none'
        }}
      >
        {/* Header Drag Handle & Title Bar */}
        <div
          ref={headerRef}
          onPointerDown={handleHeaderPointerDown}
          onDoubleClick={() => setIsFullScreen(prev => !prev)}
          className="d-flex flex-column"
          style={{
            background: 'linear-gradient(135deg, #FF6B35, #FF9F1C)',
            color: 'white',
            borderTopLeftRadius: '22px',
            borderTopRightRadius: '22px',
            flexShrink: 0,
            cursor: isDragging ? 'grabbing' : 'grab',
            userSelect: 'none',
            touchAction: 'none'
          }}
        >
          {/* Tactile Grab Pill */}
          <div
            className="w-100 d-flex flex-column align-items-center justify-content-center pt-2 pb-1"
            title={isFullScreen ? "Drag down or click to restore normal size" : "Drag up or click to make full screen"}
            onClick={(e) => {
              e.stopPropagation();
              setIsFullScreen(prev => !prev);
            }}
            style={{ cursor: 'pointer' }}
          >
            <div
              className="luzia-drag-pill"
              style={{
                width: isDragging ? '54px' : '40px',
                height: '4px',
                borderRadius: '999px',
                background: isDragging ? '#ffffff' : 'rgba(255, 255, 255, 0.75)',
                boxShadow: isDragging ? '0 0 10px rgba(255,255,255,0.9)' : 'none',
                transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)'
              }}
            />
            {isDragging && (
              <span
                className="badge rounded-pill mt-1 text-xxs fw-bold animate-fade-in"
                style={{
                  background: 'rgba(0,0,0,0.4)',
                  color: '#fff',
                  fontSize: '9.5px',
                  padding: '1.5px 8px',
                  backdropFilter: 'blur(4px)'
                }}
              >
                {!isFullScreen
                  ? (dragDeltaY < -35 ? "Release for Full Screen ⬆️" : "Drag Up for Full Screen ⬆️")
                  : (dragDeltaY > 35 ? "Release to Restore ⬇️" : "Drag Down to Restore ⬇️")}
              </span>
            )}
          </div>

          {/* Main Header Content */}
          <div className="d-flex align-items-center justify-content-between px-3 pb-2.5 pt-0.5">
            <div className="d-flex align-items-center gap-2.5" style={{ minWidth: 0 }}>
              <div className="rounded-circle bg-white d-flex align-items-center justify-content-center shadow-sm overflow-hidden flex-shrink-0" style={{ width: '38px', height: '38px' }}>
                <img src={chatbotAvatar} alt="Luzia AI" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="d-flex align-items-center gap-1.5 flex-wrap">
                  <h6 className="mb-0 fw-bold text-white text-truncate" style={{ fontSize: '15px', lineHeight: '1.2' }}>Luzia</h6>
                  <span className="badge bg-warning text-dark rounded-pill px-2 py-0.5 shadow-xs" style={{ fontSize: '10px', fontWeight: 800, letterSpacing: '0.2px' }}>Goa Concierge</span>
                </div>
                <small style={{ opacity: 0.95, fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                  <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', background: '#4ade80', flexShrink: 0 }}></span>
                  <span className="text-truncate">Online | WOW GOA Concierge</span>
                </small>
              </div>
            </div>
            <div className="d-flex align-items-center gap-1.5 flex-shrink-0 ms-2">
              <button
                type="button"
                onClick={toggleMute}
                title={isMuted ? "Unmute Luzia's Voice" : "Mute Luzia's Voice"}
                aria-label={isMuted ? "Unmute Luzia's Voice" : "Mute Luzia's Voice"}
                className="btn btn-sm p-0 rounded-circle d-flex align-items-center justify-content-center luzia-hdr-btn"
                style={{ width: '32px', height: '32px', background: isMuted ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.25)', color: 'white', border: 'none', backdropFilter: 'blur(4px)', cursor: 'pointer', transition: 'all 0.2s' }}
              >
                {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsFullScreen(prev => !prev);
                }}
                title={isFullScreen ? "Restore Window (or drag down)" : "Expand to Full Screen (or drag up)"}
                aria-label={isFullScreen ? "Restore Window" : "Expand to Full Screen"}
                className="btn btn-sm p-0 rounded-circle d-flex align-items-center justify-content-center luzia-hdr-btn"
                style={{ width: '32px', height: '32px', background: isFullScreen ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.25)', color: 'white', border: 'none', backdropFilter: 'blur(4px)', cursor: 'pointer', transition: 'all 0.2s' }}
              >
                {isFullScreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setIsFullScreen(false);
                }}
                aria-label="Close Chat"
                className="btn btn-sm p-0 rounded-circle d-flex align-items-center justify-content-center luzia-hdr-btn"
                style={{ width: '32px', height: '32px', background: 'rgba(255,255,255,0.25)', color: 'white', border: 'none', backdropFilter: 'blur(4px)', cursor: 'pointer', transition: 'all 0.2s' }}
              >
                <X size={18} />
              </button>
            </div>
          </div>
        </div>

        {/* ─── SINGLE SOPHIA: Native chat for all modes ─── */}
        <>
          {/* Chat Body */}
          <div
            ref={chatBodyRef}
            className="ai-chatbot-body flex-grow-1 p-3 overflow-auto"
            style={{
              background: '#f8fafc',
              position: 'relative',
              overscrollBehavior: 'contain',
              overscrollBehaviorY: 'contain',
              touchAction: 'pan-y',
              WebkitOverflowScrolling: 'touch'
            }}
          >
            <div className="w-100" style={{ maxWidth: isFullScreen ? '860px' : '100%', margin: '0 auto' }}>
              {showLeadForm ? (
              <div className="d-flex flex-column gap-3 w-100 py-1">
                {/* 1. Friendly Luzia Greeting Message Bubble */}
                <div className="d-flex align-items-start gap-2.5">
                  <div className="rounded-circle bg-white d-flex align-items-center justify-content-center shadow-xs flex-shrink-0 border" style={{ width: '34px', height: '34px', overflow: 'hidden' }}>
                    <img src={chatbotAvatar} alt="Luzia AI" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </div>
                  <div
                    className="p-3 bg-white text-dark border rounded-4 shadow-xs"
                    style={{
                      borderBottomLeftRadius: '4px',
                      fontSize: '13px',
                      lineHeight: '1.5',
                      maxWidth: '88%',
                      color: '#1e293b'
                    }}
                  >
                    <div className="fw-semibold mb-1">Hi there! 👋</div>
                    <div>I'm <strong>Luzia</strong>, your AI Travel Expert.</div>
                    <div>Let's plan your perfect Goa trip! 🌴</div>
                  </div>
                </div>

                {/* 2. Lead Capture Form Card */}
                <div
                  className="bg-white p-3.5 rounded-4 shadow-sm w-100 border text-center"
                  style={{
                    borderColor: '#e2e8f0',
                    boxShadow: '0 4px 20px -2px rgba(0, 0, 0, 0.05)'
                  }}
                >
                  <div
                    className="d-inline-flex align-items-center justify-content-center rounded-circle mb-2"
                    style={{ width: '42px', height: '42px', background: 'linear-gradient(135deg, rgba(255,107,53,0.12), rgba(255,159,28,0.18))' }}
                  >
                    <Sparkles size={20} style={{ color: '#FF6B35' }} />
                  </div>
                  <h6 className="fw-bold text-dark mb-1" style={{ fontSize: '15px' }}>Let's Plan Your Goa Trip! 🌴</h6>
                  <p className="text-muted mb-3" style={{ fontSize: '12px', lineHeight: '1.45' }}>
                    Enter your details to unlock instant live recommendations, dates &amp; booking access.
                  </p>

                  <form onSubmit={handleLeadSubmit}>
                    <div className="mb-2.5 text-start">
                      <label htmlFor="luzia-lead-name" className="form-label text-secondary fw-semibold mb-1" style={{ fontSize: '11.5px' }}>
                        Your Name
                      </label>
                      <input
                        id="luzia-lead-name"
                        type="text"
                        className="form-control luzia-form-control rounded-3 px-3"
                        placeholder="e.g. Rahul Sharma"
                        value={leadName}
                        onChange={e => { setLeadName(e.target.value); if (leadError) setLeadError(''); }}
                        style={{ height: '42px', fontSize: '13px' }}
                        required
                        autoFocus
                      />
                    </div>

                    <div className="mb-3 text-start">
                      <label htmlFor="luzia-lead-phone" className="form-label text-secondary fw-semibold mb-1" style={{ fontSize: '11.5px' }}>
                        Mobile / WhatsApp Number
                      </label>
                      <div className="input-group luzia-input-group rounded-3 overflow-hidden" style={{ height: '42px' }}>
                        <span className="input-group-text bg-light text-muted border-0 fw-bold px-3" style={{ fontSize: '12.5px' }}>+91</span>
                        <input
                          id="luzia-lead-phone"
                          type="tel"
                          className="form-control border-0 shadow-none px-2.5"
                          placeholder="10-digit number"
                          maxLength={10}
                          value={leadPhone}
                          onChange={e => {
                            setLeadPhone(e.target.value.replace(/\D/g, '').slice(0, 10));
                            if (leadError) setLeadError('');
                          }}
                          style={{ fontSize: '13px', height: '100%' }}
                          required
                        />
                      </div>
                    </div>

                    {leadError && (
                      <div className="alert alert-danger py-1.5 px-2.5 mb-2.5 d-flex align-items-center gap-1.5 border-0 rounded-3 text-start" style={{ fontSize: '11.5px', background: '#fef2f2', color: '#b91c1c' }}>
                        <AlertCircle size={14} className="flex-shrink-0" />
                        <span>{leadError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      id="btn-luzia-get-recommendations"
                      className="btn w-100 rounded-pill fw-bold text-white shadow-sm d-flex align-items-center justify-content-center gap-2 luzia-cta-btn"
                      style={{
                        height: '44px',
                        background: 'linear-gradient(135deg, #FF6B35 0%, #FF9F1C 100%)',
                        border: 'none',
                        fontSize: '13.5px',
                        boxShadow: '0 4px 14px rgba(255, 107, 53, 0.3)',
                        cursor: 'pointer'
                      }}
                    >
                      <span>Get Recommendations</span>
                      <ArrowRight size={16} />
                    </button>
                  </form>

                  <div className="mt-2.5 text-muted d-flex align-items-center justify-content-center gap-1.5" style={{ fontSize: '11px' }}>
                    <ShieldCheck size={13} className="text-muted" />
                    <span>Privacy guaranteed. Zero spam.</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="d-flex flex-column gap-3">
                {messages.map((msg, idx) => (
                  <div key={idx} className={`d-flex flex-column ${msg.role === 'user' ? 'align-items-end' : 'align-items-start'}`}>
                    <div
                      className={`p-3 rounded-4 shadow-xs ${msg.role === 'user' ? 'text-white' : 'bg-white text-dark border'}`}
                      style={{
                        maxWidth: '88%',
                        background: msg.role === 'user' ? '#0B192C' : 'white',
                        borderBottomRightRadius: msg.role === 'user' ? '4px' : '18px',
                        borderBottomLeftRadius: msg.role === 'assistant' ? '4px' : '18px',
                        fontSize: '13.5px',
                        lineHeight: '1.55',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word'
                      }}
                      dangerouslySetInnerHTML={{
                        __html: typeof msg.content === 'string'
                          ? msg.content
                            .replace(/</g, '&lt;').replace(/>/g, '&gt;')
                            // Bold: **text** → <strong>text</strong>
                            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
                            // Inline italic: *text* → <em>text</em>
                            .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')
                            // Markdown links: [text](/path?id=...&type=...) → styled clickable buttons with item metadata
                            .replace(
                              /\[([^\]]+)\]\(\/(bikes|cars|hotels|activities|packages|flights|selfdrive|self-drive|craft|custom-trip)([^\)]*)\)/g,
                              (match, text, tab, query) => {
                                let itemId = '';
                                let itemType = '';
                                if (query) {
                                  const idM = query.match(/[?&]id=([^&]+)/);
                                  if (idM) itemId = idM[1];
                                  const typeM = query.match(/[?&]type=([^&]+)/);
                                  if (typeM) itemType = typeM[1];
                                }
                                if (!itemId && activeContext?.active_item_id) itemId = String(activeContext.active_item_id);
                                if (!itemType && activeContext?.active_item_type) itemType = String(activeContext.active_item_type);
                                const itemName = activeContext?.active_item_name || '';
                                const safeEncodedName = encodeURIComponent(itemName || '').replace(/'/g, '%27');
                                const targetUrl = `/${tab}${query || (itemId ? `?id=${encodeURIComponent(itemId)}` : '')}`;
                                return `<a href="${targetUrl}" onclick="window.sophiaNavigate('${tab}','${itemId}','${itemType}','${safeEncodedName}','${targetUrl}');return false;" style="display:inline-block;margin-top:6px;padding:7px 16px;background:linear-gradient(135deg,#FF6B35,#FF9F1C);color:#fff;border-radius:20px;text-decoration:none;font-weight:700;font-size:12.5px;box-shadow:0 3px 10px rgba(255,107,53,0.3);cursor:pointer;">${text}</a>`;
                              }
                            )
                            // Action link: [Get Price for My Dates](#get-price)
                            .replace(
                              /\[([^\]]+)\]\(#get-price\)/g,
                              (match, text) => {
                                return `<a href="#" onclick="window.dispatchEvent(new CustomEvent('sophia_send_msg',{detail:{text:'Get Price for My Dates'}}));return false;" style="display:inline-block;margin-top:6px;padding:7px 16px;background:#ffffff;color:#FF6B35;border:1.5px solid #FF6B35;border-radius:20px;text-decoration:none;font-weight:700;font-size:12.5px;cursor:pointer;transition:all 0.2s;">${text}</a>`;
                              }
                            )
                            // Generic internal markdown links [Text](/some-path) -> styled redirect button
                            .replace(
                              /\[([^\]]+)\]\((\/[^)]+)\)/g,
                              (match, text, url) => {
                                const cleanUrl = url.trim();
                                return `<a href="${cleanUrl}" onclick="window.location.href='${cleanUrl}';return false;" style="display:inline-block;margin-top:6px;padding:7px 16px;background:linear-gradient(135deg,#FF6B35,#FF9F1C);color:#fff;border-radius:20px;text-decoration:none;font-weight:700;font-size:12.5px;box-shadow:0 3px 10px rgba(255,107,53,0.3);cursor:pointer;">${text}</a>`;
                              }
                            )
                            // Generic external markdown links
                            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener" style="color:#FF6B35;font-weight:600;text-decoration:underline;">$1</a>')
                          : msg.content
                      }}
                    />
                    {msg.role === 'assistant' && Array.isArray(msg.cards) && msg.cards.length > 0 && (
                      <ChatItemCards cards={msg.cards} more={msg.cardsMore} />
                    )}
                  </div>
                ))}

                {/* ─── SOPHIA SINGLE-ITEM BOOKING SUMMARY CARD ──────────────── */}
                {activeContext?.booking_preview && !activeProposal && (
                  <div
                    className="card border-0 shadow-sm rounded-4 overflow-hidden my-2 align-self-stretch animate-fade-in"
                    style={{ background: '#ffffff', border: '1.5px solid #fed7aa', boxShadow: '0 8px 24px rgba(255, 107, 53, 0.12)' }}
                  >
                    <div className="p-3" style={{ background: 'linear-gradient(135deg, #FF6B35, #FF9F1C)', color: 'white' }}>
                      <div className="d-flex align-items-center justify-content-between">
                        <div className="d-flex align-items-center gap-2">
                          <Sparkles size={18} />
                          <div>
                            <div className="fw-bold" style={{ fontSize: '14px' }}>Booking Summary</div>
                            <small style={{ color: '#fff7ed', fontSize: '11px' }}>
                              {activeContext.booking_preview.item_type === 'bike' ? 'Two-Wheeler Rental' : (activeContext.booking_preview.item_type === 'car' ? 'Self-Drive Car' : (activeContext.booking_preview.item_type === 'hotel' ? 'Hotel Stay' : 'Activity Experience'))}
                            </small>
                          </div>
                        </div>
                        <span className="badge bg-white text-dark fw-bold px-2 py-1 rounded-pill shadow-xs" style={{ fontSize: '11px' }}>
                          {activeContext.booking_preview.item_type === 'bike' || activeContext.booking_preview.item_type === 'car'
                            ? `${activeContext.booking_preview.days || 1} ${activeContext.booking_preview.days === 1 ? 'Rental Day' : 'Rental Days'}`
                            : (activeContext.booking_preview.duration || `${activeContext.booking_preview.days || 1} Days`)}
                        </span>
                      </div>
                    </div>

                    <div className="p-3" style={{ fontSize: '12px', color: '#334155' }}>
                      {/* Item Name */}
                      <div className="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                        <span className="text-muted d-flex align-items-center gap-1.5">
                          {activeContext.booking_preview.item_type === 'bike' ? '🏍️ Bike:' : (activeContext.booking_preview.item_type === 'car' ? <><Car size={13} /> Vehicle:</> : (activeContext.booking_preview.item_type === 'hotel' ? <><Hotel size={13} /> Hotel:</> : <><Compass size={13} /> Activity:</>))}
                        </span>
                        <span className="text-dark fw-bold">{activeContext.booking_preview.item_name}</span>
                      </div>

                      {/* Dates */}
                      <div className="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                        <span className="text-muted d-flex align-items-center gap-1.5"><Calendar size={13} /> {activeContext.booking_preview.item_type === 'bike' || activeContext.booking_preview.item_type === 'car' ? 'Rental Dates:' : 'Dates:'}</span>
                        <span className="text-dark fw-semibold">{activeContext.booking_preview.travel_dates || `${activeContext.booking_preview.pickup_date} to ${activeContext.booking_preview.drop_date}`}</span>
                      </div>

                      {/* Estimated Total */}
                      <div className="d-flex align-items-center justify-content-between p-2.5 rounded-3 mb-3" style={{ background: '#fff7ed', border: '1px dashed #fdba74' }}>
                        <div>
                          <span className="fw-semibold text-dark d-block" style={{ fontSize: '12px' }}>Total Amount:</span>
                          <small className="text-muted" style={{ fontSize: '10px' }}>{activeContext.booking_preview.advance_note ? `Incl. GST & fees · ${activeContext.booking_preview.advance_note}` : 'Incl. GST & fees · payment options shown at checkout'}</small>
                        </div>
                        <span className="fw-bold" style={{ fontSize: '16px', color: '#c2410c' }}>
                          ₹{Number(activeContext.booking_preview.estimated_total || 0).toLocaleString('en-IN')}
                        </span>
                      </div>

                      {/* Confirm & Book Button */}
                      <button
                        type="button"
                        id="btn-confirm-and-book"
                        onClick={() => {
                          const bp = activeContext.booking_preview;
                          const tab = bp.item_type === 'bike' ? 'bikes' : (bp.item_type === 'car' ? 'cars' : (bp.item_type === 'hotel' ? 'hotels' : 'activities'));
                          const targetUrl = `/${tab}?id=${encodeURIComponent(bp.item_id || '')}`;
                          if (typeof window !== 'undefined' && window.sophiaNavigate) {
                            window.sophiaNavigate(tab, String(bp.item_id || ''), bp.item_type, bp.item_name, targetUrl);
                          } else {
                            setIsOpen(false);
                            window.location.href = targetUrl;
                          }
                        }}
                        className="btn w-100 fw-bold text-white shadow-sm py-2.5 rounded-pill d-flex align-items-center justify-content-center gap-2 hover-scale transition-all"
                        style={{
                          background: 'linear-gradient(135deg, #FF6B35, #FF9F1C)',
                          border: 'none',
                          fontSize: '13px',
                          boxShadow: '0 4px 14px rgba(255, 107, 53, 0.35)',
                          cursor: 'pointer'
                        }}
                      >
                        <span>Confirm & Book {activeContext.booking_preview.item_name}</span>
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  </div>
                )}

                {/* ─── SOPHIA TRIP PROPOSAL CARD ──────────────────────────── */}
                {activeProposal && (
                  <div
                    className="card border-0 shadow-sm rounded-4 overflow-hidden my-2 align-self-stretch animate-fade-in"
                    style={{ background: '#ffffff', border: '1.5px solid #fed7aa', boxShadow: '0 8px 24px rgba(255, 107, 53, 0.12)' }}
                  >
                    <div className="p-3" style={{ background: 'linear-gradient(135deg, #FF6B35, #FF9F1C)', color: 'white' }}>
                      <div className="d-flex align-items-center justify-content-between">
                        <div className="d-flex align-items-center gap-2">
                          <Sparkles size={18} />
                          <div>
                            <div className="fw-bold" style={{ fontSize: '14px' }}>Luzia's Trip Proposal</div>
                            <small style={{ color: '#fff7ed', fontSize: '11px' }}>Custom Goa Vacation</small>
                          </div>
                        </div>
                        <span className="badge bg-white text-dark fw-bold px-2 py-1 rounded-pill shadow-xs" style={{ fontSize: '11px' }}>
                          {activeProposal.days || 3} Days
                        </span>
                      </div>
                    </div>

                    <div className="p-3" style={{ fontSize: '12px', color: '#334155' }}>
                      {/* Dates & Travellers */}
                      <div className="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                        <span className="text-muted d-flex align-items-center gap-1.5"><Calendar size={13} /> Dates:</span>
                        <span className="text-dark fw-semibold">{activeProposal.pickup_date} to {activeProposal.drop_date}</span>
                      </div>
                      <div className="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                        <span className="text-muted d-flex align-items-center gap-1.5"><Users size={13} /> Travellers:</span>
                        <span className="text-dark fw-semibold">{activeProposal.memberCount || 2} Adults</span>
                      </div>

                      {/* Vehicle */}
                      {activeProposal.vehicle && (
                        <div className="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                          <span className="text-muted d-flex align-items-center gap-1.5"><Car size={13} /> Vehicle:</span>
                          <div className="text-end">
                            <span className="text-dark fw-bold d-block">{activeProposal.vehicle.name}</span>
                            <small className="text-muted">{activeProposal.vehicle.seating ? `${activeProposal.vehicle.seating} • ` : ''}₹{Number(activeProposal.vehicle.price).toLocaleString('en-IN')}/day</small>
                          </div>
                        </div>
                      )}

                      {/* Hotel */}
                      {activeProposal.hotel && (
                        <div className="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                          <span className="text-muted d-flex align-items-center gap-1.5"><Hotel size={13} /> Stay:</span>
                          <div className="text-end">
                            <span className="text-dark fw-bold d-block">{activeProposal.hotel.name}</span>
                            <small className="text-muted">{activeProposal.hotel.stars ? `${activeProposal.hotel.stars}★ • ` : ''}₹{Number(activeProposal.hotel.price).toLocaleString('en-IN')}/night</small>
                          </div>
                        </div>
                      )}

                      {/* Sightseeing & Activities */}
                      {activeProposal.activities && activeProposal.activities.length > 0 && (
                        <div className="pb-2 mb-2 border-bottom">
                          <span className="text-muted d-flex align-items-center gap-1.5 mb-1"><Compass size={13} /> Experiences ({activeProposal.activities.length}):</span>
                          <div className="d-flex flex-column gap-1 ps-2">
                            {activeProposal.activities.map((a, i) => (
                              <div key={i} className="d-flex align-items-center justify-content-between" style={{ fontSize: '11px' }}>
                                <span className="text-dark text-truncate" style={{ maxWidth: '210px' }}>• {a.title || a.name}</span>
                                <span className="text-muted">₹{Number(a.price).toLocaleString('en-IN')}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Estimated Preview */}
                      <div className="d-flex align-items-center justify-content-between p-2.5 rounded-3 mb-3" style={{ background: '#fff7ed', border: '1px dashed #fdba74' }}>
                        <div>
                          <span className="fw-semibold text-dark d-block" style={{ fontSize: '12px' }}>Estimated Total:</span>
                          <small className="text-muted" style={{ fontSize: '10px' }}>Final pricing calculated with GST in builder</small>
                        </div>
                        <span className="fw-bold" style={{ fontSize: '16px', color: '#c2410c' }}>
                          ₹{Number(activeProposal.estimated_total || 0).toLocaleString('en-IN')}
                        </span>
                      </div>

                      {/* Manual Draft Protection Confirmation Box */}
                      {showConfirmReplace ? (
                        <div className="p-2.5 rounded-3 mb-2 bg-light border">
                          <div className="d-flex align-items-center gap-1.5 text-warning mb-1">
                            <AlertCircle size={15} />
                            <strong className="text-dark" style={{ fontSize: '11.5px' }}>Trip Already in Progress</strong>
                          </div>
                          <p className="text-muted mb-2" style={{ fontSize: '11px' }}>
                            You already have a trip in progress in Craft My Trip. Do you want to replace it with Luzia's plan?
                          </p>
                          <div className="d-flex gap-2">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary flex-grow-1 rounded-pill py-1 fw-bold"
                              style={{ fontSize: '11px' }}
                              onClick={handleKeepCurrentTrip}
                            >
                              Keep Current Trip
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm text-white flex-grow-1 rounded-pill py-1 fw-bold"
                              style={{ background: '#059669', border: 'none', fontSize: '11px' }}
                              onClick={() => executeDraftHandoff(activeProposal)}
                            >
                              Replace With Luzia's
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          id="btn-review-trip-in-builder"
                          onClick={handleReviewTripInBuilder}
                          className="btn w-100 fw-bold text-white shadow-sm py-2.5 rounded-pill d-flex align-items-center justify-content-center gap-2 hover-scale transition-all"
                          style={{
                            background: 'linear-gradient(135deg, #059669, #10b981)',
                            border: 'none',
                            fontSize: '13px',
                            boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)',
                            cursor: 'pointer'
                          }}
                        >
                          <span>Review My Trip in Builder</span>
                          <ArrowRight size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Typing indicator */}
                {isLoading && (
                  <div className="align-self-start p-3 bg-white rounded-4 border shadow-xs d-flex align-items-center gap-2" style={{ borderBottomLeftRadius: '4px' }}>
                    <div className="typing-dot bg-secondary rounded-circle" style={{ width: '6px', height: '6px', animation: 'typing 1.4s infinite ease-in-out both' }}></div>
                    <div className="typing-dot bg-secondary rounded-circle" style={{ width: '6px', height: '6px', animation: 'typing 1.4s infinite ease-in-out both', animationDelay: '0.2s' }}></div>
                    <div className="typing-dot bg-secondary rounded-circle" style={{ width: '6px', height: '6px', animation: 'typing 1.4s infinite ease-in-out both', animationDelay: '0.4s' }}></div>
                  </div>
                )}
              </div>
            )}
            </div>
          </div>

          {/* Footer */}
          {!showLeadForm && (
            <div className="p-3 bg-white border-top flex-shrink-0">
              <div className="w-100" style={{ maxWidth: isFullScreen ? '860px' : '100%', margin: '0 auto' }}>
              {voiceError && (
                <div className="alert alert-warning py-1 px-2 mb-2 d-flex align-items-center gap-1.5 border-0 shadow-xs" style={{ fontSize: '11px', background: '#fffbeb', color: '#b45309' }}>
                  <AlertCircle size={14} className="flex-shrink-0" />
                  <span>{voiceError}</span>
                </div>
              )}
              {/* Suggestion Chips */}
              <div
                className="ai-chatbot-suggestions d-flex gap-2 overflow-auto pb-2 mb-2 custom-scrollbar"
                style={{
                  overscrollBehaviorX: 'contain',
                  overscrollBehaviorY: 'contain',
                  touchAction: 'pan-x',
                  WebkitOverflowScrolling: 'touch'
                }}
              >
                {suggestions.map(s => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      handleSendMessage(null, s);
                      focusInput();
                    }}
                    className="btn btn-sm rounded-pill fw-bold text-nowrap"
                    style={{ fontSize: '11.5px', border: '1px solid #FF6B35', color: '#FF6B35', background: 'transparent' }}
                  >
                    {s}
                  </button>
                ))}
              </div>

              {/* Input form */}
              <form onSubmit={handleSendMessage} className="d-flex align-items-center gap-2 p-1 rounded-pill border" style={{ background: isListening ? '#fef2f2' : '#f1f5f9', borderColor: isListening ? '#ef4444' : '#e2e8f0', transition: 'all 0.25s' }}>
                <button
                  type="button"
                  onClick={startListening}
                  title={isListening ? "Listening... Click to stop" : "Speak to Luzia with your voice"}
                  className={`btn rounded-circle d-flex align-items-center justify-content-center p-0 ${isListening ? 'listening-pulse' : ''}`}
                  style={{
                    width: '36px',
                    height: '36px',
                    minWidth: '36px',
                    background: isListening ? '#ef4444' : 'transparent',
                    color: isListening ? 'white' : '#FF6B35',
                    border: 'none',
                    transition: 'all 0.2s'
                  }}
                >
                  <Mic size={18} />
                </button>
                <input
                  ref={inputRef}
                  type="text"
                  className="form-control border-0 bg-transparent shadow-none px-2"
                  placeholder={isListening ? "Listening... Speak now 🎙️" : "Ask Luzia or craft your trip..."}
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  readOnly={isLoading}
                  autoFocus
                  style={{ fontSize: '13px' }}
                />
                <button
                  id="ai-submit"
                  type="submit"
                  disabled={!input.trim() || isLoading}
                  className="btn rounded-circle d-flex align-items-center justify-content-center p-0"
                  style={{
                    width: '36px',
                    height: '36px',
                    minWidth: '36px',
                    background: 'linear-gradient(135deg, #FF6B35, #FF9F1C)',
                    color: 'white',
                    border: 'none',
                    cursor: (!input.trim() || isLoading) ? 'not-allowed' : 'pointer'
                  }}
                >
                  <Send size={16} />
                </button>
              </form>
              </div>
            </div>
          )}
        </>
      </div>
    </>
  );
}

// Messages sent to the server / saved in the CRM: plain text only (photo cards are just for the screen)
function toPlainMessages(list) {
  return (list || []).map((m) => ({ role: m.role, content: m.content }));
}

const CARD_EMOJI = { hotel: '🏨', car: '🚗', bike: '🛵', package: '🌴', activity: '🤿' };

function ChatCardImage({ src, alt, type }) {
  const [failed, setFailed] = useState(false);
  const url = src ? normalizeUrl(src) : '';
  if (!url || failed) return <span aria-hidden="true">{CARD_EMOJI[type] || '✨'}</span>;
  return <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}

// Photo cards under a chat reply: tap a card to open its page; "See all" opens the full list page
function ChatItemCards({ cards, more }) {
  const open = (tab, id, type, title, url) => {
    if (typeof window !== 'undefined' && window.sophiaNavigate) {
      window.sophiaNavigate(tab, String(id || ''), type || '', encodeURIComponent(title || ''), url);
    } else if (typeof window !== 'undefined') {
      window.location.href = url;
    }
  };
  const single = cards.length === 1;
  return (
    <div className="mt-2" style={{ width: '100%', maxWidth: '100%' }}>
      <div className="wg-chat-cards custom-scrollbar" role="list">
        {cards.map((c) => {
          const price = Number(c.price || 0);
          return (
            <button
              type="button"
              role="listitem"
              key={`${c.type}-${c.id}`}
              className={`wg-chat-card text-start p-0${single ? ' single' : ''}`}
              onClick={() => open(c.tab, c.id, c.type, c.title, c.url)}
              aria-label={`${c.title}${price > 0 ? `, ${c.price_prefix ? `${c.price_prefix} ` : ''}₹${price.toLocaleString('en-IN')}${c.unit || ''}` : ''}. Open photos and details`}
            >
              <div className="wg-chat-card-img"><ChatCardImage src={c.image} alt={c.title} type={c.type} /></div>
              <div className="wg-chat-card-body">
                <div className="wg-chat-card-title">{c.title}</div>
                {c.subtitle ? <div className="wg-chat-card-sub">{c.subtitle}</div> : null}
                {price > 0 ? (
                  <div className="wg-chat-card-price">
                    {c.price_prefix ? <small>{c.price_prefix} </small> : null}₹{price.toLocaleString('en-IN')}<small>{c.unit || ''}</small>
                  </div>
                ) : null}
                <span className="wg-chat-card-cta">{single ? 'View photos & details →' : 'View →'}</span>
              </div>
            </button>
          );
        })}
      </div>
      {more && more.url ? (
        <button type="button" className="wg-chat-more" onClick={() => open(more.tab, '', '', '', more.url)}>
          {more.label} →
        </button>
      ) : null}
    </div>
  );
}
