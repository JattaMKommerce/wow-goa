<?php
/**
 * HotelVoiceAI.php — voice assistant for the hotel pages (21 Dec 2026).
 *
 *   action=liteapi_voice      audio (base64) + mime, or text; ctx (what the page shows); history (last turns)
 *                             -> { heard, english, lang, reply, action }
 *                                speech is turned into text by Groq Whisper (any language), then a Groq chat model
 *                                picks ONE page action (search / open / photos / rooms / room_info / book / guest / back / none)
 *                                and writes a short spoken reply. Customers may speak any language; WOW GOA answers in English,
 *                                or in the language picked in the website's language menu (reply_lang = {code, name}).
 *   action=liteapi_voice_say  english, kind (results | hotel), facts -> { reply } (English, or reply_lang)
 *                             the spoken summary of what the page now shows (results found, the hotel opened).
 *
 * The assistant only moves the page (search, open, show, fill the guest form). It can never pay or confirm a
 * booking: the customer presses Pay. Hotel facts come only from what the page sends (never invented).
 * Key: GROQ_API_KEY (or hannah-secrets.php), see LiteApiService::groqKey(). Daily cap VOICE_AI_DAILY_LIMIT (3000 calls).
 * VOICE_AI=off in backend/.env switches the assistant off.
 */
require_once __DIR__ . '/LiteApiService.php';

class HotelVoiceAI
{
    const MAX_AUDIO_BYTES = 3000000;   // about 1-2 minutes of compressed speech; the page stops at 30 s
    const DEFAULT_DAILY = 3000;
    const AUDIO_TYPES = ['webm' => 'audio/webm', 'ogg' => 'audio/ogg', 'mp4' => 'audio/mp4', 'm4a' => 'audio/m4a', 'mp3' => 'audio/mpeg', 'wav' => 'audio/wav'];
    const ACTIONS = ['search', 'open', 'photos', 'rooms', 'room_info', 'book', 'guest', 'confirm_ask', 'confirm', 'scroll', 'back', 'none'];
    const REPLY_WORDS = 30;      // spoken replies are cut to this many words (whole sentences)
    const AMENITIES = ['pool', 'spa', 'beach', 'free_wifi', 'free_parking', 'family', 'pets', 'bar', 'restaurant', 'airport_shuttle', 'lake_view', 'room_service', 'easy_checkin'];
    const SORTS = ['rating', 'price', 'price_desc', 'beach', 'popular'];
    // Whisper gives the language as a name; the page's voice needs a code.
    const LANGS = [
        'english' => 'en-IN', 'hindi' => 'hi-IN', 'marathi' => 'mr-IN', 'konkani' => 'kok-IN', 'gujarati' => 'gu-IN', 'bengali' => 'bn-IN',
        'tamil' => 'ta-IN', 'telugu' => 'te-IN', 'kannada' => 'kn-IN', 'malayalam' => 'ml-IN', 'punjabi' => 'pa-IN', 'urdu' => 'ur-IN',
        'russian' => 'ru-RU', 'german' => 'de-DE', 'french' => 'fr-FR', 'spanish' => 'es-ES', 'italian' => 'it-IT', 'portuguese' => 'pt-PT',
        'hebrew' => 'he-IL', 'arabic' => 'ar-SA', 'ukrainian' => 'uk-UA', 'chinese' => 'zh-CN', 'japanese' => 'ja-JP', 'korean' => 'ko-KR',
        'dutch' => 'nl-NL', 'polish' => 'pl-PL', 'turkish' => 'tr-TR', 'kazakh' => 'kk-KZ', 'nepali' => 'ne-NP', 'sinhala' => 'si-LK',
    ];

    private static function env(string $k): string
    {
        $v = $_ENV[$k] ?? getenv($k);
        return is_string($v) ? trim($v) : '';
    }

    private static function err(string $msg, int $code): array
    {
        return ['success' => false, 'error' => $msg, 'http_code' => $code];
    }

    private static function ready(): ?array
    {
        if (strtolower(self::env('VOICE_AI')) === 'off') return self::err('The voice assistant is switched off.', 503);
        if (LiteApiService::groqKey() === '' || !function_exists('curl_init')) {
            return self::err('The voice assistant is not set up on this server (AI key missing).', 503);
        }
        $limit = (int)(self::env('VOICE_AI_DAILY_LIMIT') ?: self::DEFAULT_DAILY);
        if (LiteApiService::dailyBudget(LiteApiService::cachePath('voice_budget'), $limit, 1) < 1) {
            return self::err('The voice assistant is busy today. Please type or use the filters.', 429);
        }
        return null;
    }

    // For Jenny (jenny.php): the same switch, daily budget, Whisper and chat fallbacks as the hotel assistant.
    public static function jennyReady(): ?array { return self::ready(); }
    public static function jennyListen(string $b64, string $mime): array { return self::transcribe($b64, $mime); }
    public static function jennyChat(string $system, string $user, int $maxTokens): ?array { return self::chat($system, $user, $maxTokens); }
    /** Whisper's language name ("russian") -> its 2-letter code ("ru"), or '' when unknown. */
    /**
     * Jenny's human-like English voice (Groq Orpheus). Returns ['success'=>true,'audio'=>WAV bytes] or an error.
     * Same sentence = same file from the cache (saves the free daily limit). Voice: JENNY_TTS_VOICE (default "autumn").
     * The Groq account must accept the model's terms once (console.groq.com/playground?model=canopylabs/orpheus-v1-english).
     */
    public static function jennySpeech(string $text): array
    {
        $text = trim((string)preg_replace('/\s+/u', ' ', strip_tags($text)));
        if ($text === '' || mb_strlen($text) > 400) return ['success' => false, 'error' => 'Text empty or too long.'];
        if (LiteApiService::groqKey() === '' || !function_exists('curl_init')) return ['success' => false, 'error' => 'No voice on this server.'];
        $voice = preg_replace('/[^a-z]/', '', strtolower(self::env('JENNY_TTS_VOICE'))) ?: 'autumn';
        $model = self::env('JENNY_TTS_MODEL') ?: 'canopylabs/orpheus-v1-english';
        $dir = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'wg_jenny_tts';
        $file = $dir . DIRECTORY_SEPARATOR . sha1($model . '|' . $voice . '|' . $text) . '.wav';
        if (is_file($file) && filesize($file) > 1000) return ['success' => true, 'audio' => (string)file_get_contents($file)];
        $limit = max(1, (int)(self::env('JENNY_TTS_DAILY_LIMIT') ?: 2000));
        if (LiteApiService::dailyBudget(LiteApiService::cachePath('jenny_tts_budget'), $limit, 1) < 1) return ['success' => false, 'error' => 'Daily voice limit reached.'];
        [$code, $body] = self::groq('/audio/speech', json_encode(['model' => $model, 'voice' => $voice, 'input' => $text, 'response_format' => 'wav'], JSON_UNESCAPED_UNICODE), 'application/json', 25);
        if ($code !== 200 || strlen((string)$body) < 1000 || substr((string)$body, 0, 4) !== 'RIFF') {
            error_log('[Jenny voice] HTTP ' . $code . ' ' . substr((string)$body, 0, 300));
            return ['success' => false, 'error' => 'The voice is not available just now.', 'http' => $code];
        }
        if (!is_dir($dir)) @mkdir($dir, 0755, true);
        @file_put_contents($file, $body);
        return ['success' => true, 'audio' => $body];
    }

    public static function jennyLangCode(string $name): string
    {
        $name = strtolower(trim($name));
        if (isset(self::LANGS[$name])) return strtolower(explode('-', self::LANGS[$name])[0]);
        return preg_match('/^[a-z]{2,3}$/', $name) ? $name : '';
    }
    public static function jennyLangName(string $code): string
    {
        foreach (self::LANGS as $name => $c) if (strtolower(explode('-', $c)[0]) === $code) return ucfirst($name);
        return $code;
    }

    /** One spoken or typed turn: what was heard, the page action and the reply. */
    public static function turn(array $p): array
    {
        if ($bad = self::ready()) return $bad;
        $heard = '';
        $lang = '';
        $audio = (string)($p['audio'] ?? '');
        if ($audio !== '') {
            $stt = self::transcribe($audio, (string)($p['mime'] ?? ''));
            if (empty($stt['success'])) return $stt;
            $heard = $stt['text'];
            $lang = $stt['lang'];
        } else {
            $heard = trim((string)preg_replace('/\s+/u', ' ', strip_tags((string)($p['text'] ?? ''))));
        }
        $heard = mb_substr($heard, 0, 500);
        if (mb_strlen($heard) < 2) return self::err('Sorry, I did not catch that. Please try again.', 400);

        // Jenny (video call): she answers in the language the customer just spoke, not the website's language.
        $matchSpoken = !empty($p['match_spoken']);
        $replyLang = $matchSpoken ? '' : self::replyLang($p);
        $ctx = self::cleanCtx(is_array($p['ctx'] ?? null) ? $p['ctx'] : []);
        $history = [];
        foreach (array_slice((array)($p['history'] ?? []), -6) as $h) {
            if (!is_array($h)) continue;
            $who = ($h['role'] ?? '') === 'ai' ? 'assistant' : 'customer';
            $t = mb_substr(trim((string)($h['text'] ?? '')), 0, 300);
            if ($t !== '') $history[] = $who . ': ' . $t;
        }
        // Jenny: her recorded sentences (id: English text). She plays one of them when it says what her reply means.
        $recorded = [];
        if ($matchSpoken) {
            foreach (array_slice((array)($p['jenny_lines'] ?? []), 0, 120) as $l) {
                $id = is_array($l) ? preg_replace('/[^a-z0-9_]/', '', strtolower((string)($l['id'] ?? ''))) : '';
                $tx = is_array($l) ? mb_substr(trim(strip_tags((string)($l['text'] ?? ''))), 0, 200) : '';
                if ($id !== '' && $tx !== '') $recorded[$id] = $tx;
            }
        }
        $user = "CUSTOMER SAID: " . $heard . "\n"
            . ($lang !== '' ? "SPEECH LANGUAGE (detected): " . $lang . "\n" : '')
            . ($history ? "EARLIER IN THIS CHAT:\n" . implode("\n", $history) . "\n" : '')
            . "CONTEXT (what the page shows now):\n" . json_encode($ctx, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
            . ($recorded ? "\n\nRECORDED LINES (id: text). Also return \"line\": the id of the ONE recorded line that says what your reply means "
                . "(same meaning, not just the same topic), else \"\":\n" . implode("\n", array_map(fn($k, $v) => "$k: $v", array_keys($recorded), $recorded)) : '');
        $out = self::chat($matchSpoken ? self::spokenPrompt() : self::turnPrompt($replyLang), $user, 450);
        if ($out === null) return self::err('The assistant could not answer just now. Please try again.', 502);
        // Jenny: the fixed lines below (booking questions, read-back) are put into the language the customer spoke.
        if ($matchSpoken) $replyLang = self::langName(self::langCode((string)($out['lang'] ?? ''), $lang));

        $action = self::cleanAction(is_array($out['action'] ?? null) ? $out['action'] : []);
        $english = mb_substr(trim((string)($out['english'] ?? '')), 0, 200);
        if ($english === '' && !preg_match('/[^\x00-\x7F]/u', $heard)) $english = $heard;
        $reply = self::shortReply((string)($out['reply'] ?? ''), $action['type'] === 'room_info' ? 40 : self::REPLY_WORDS);
        if ($action['type'] === 'scroll') $reply = ''; // just move the page, no talking
        $focus = self::cleanFocus(is_array($out['focus'] ?? null) ? $out['focus'] : []);
        if (in_array($action['type'], ['search', 'open', 'back', 'scroll', 'book', 'guest', 'confirm', 'confirm_ask'], true)) $focus = null;

        // Photos: say what is opening. Rooms: no line here, the rooms tour follows (one line per room).
        if ($action['type'] === 'photos') {
            $hn = trim((string)($ctx['hotel']['name'] ?? ''));
            $reply = 'Opening the photos' . ($hn !== '' ? ' of ' . $hn : '') . '.';
            if ($replyLang !== '') $reply = self::inLang($reply, $replyLang);
        }
        if ($action['type'] === 'rooms') $reply = '';

        // Starting a booking: always ask for the details the booking form needs
        if ($action['type'] === 'book' && isset($ctx['hotel']['booking_open']) && $ctx['hotel']['booking_open'] === false) {
            $action = ['type' => 'none'];
            $reply = 'Online booking is not open on this site yet. Please call or WhatsApp WOW GOA to book.';
            if ($replyLang !== '') $reply = self::inLang($reply, $replyLang);
        } elseif ($action['type'] === 'book') {
            $reply = 'Sure. To book, please tell me your full name, mobile number and email.';
            if ($replyLang !== '') $reply = self::inLang($reply, $replyLang);
        }

        // Guest details: say exactly what is still missing (worked out here from the form, not left to the model)
        if ($action['type'] === 'guest') {
            $bk = is_array($ctx['booking'] ?? null) ? $ctx['booking'] : [];
            $filled = is_array($bk['form_filled'] ?? null) ? $bk['form_filled'] : [];
            $now = ['first name' => !empty($filled['first_name']) || $action['first_name'] !== '', 'last name' => !empty($filled['last_name']) || $action['last_name'] !== '',
                'mobile number' => !empty($filled['phone']) || $action['phone'] !== '', 'email' => !empty($filled['email']) || $action['email'] !== ''];
            $rawA = is_array($out['action'] ?? null) ? $out['action'] : [];
            $badEmail = trim((string)($rawA['email'] ?? '')) !== '' && $action['email'] === '';
            $badPhone = trim((string)($rawA['phone'] ?? '')) !== '' && $action['phone'] === '';
            $missing = array_keys(array_filter($now, function ($v) { return !$v; }));
            if ($badEmail) $reply = 'I did not get the email right. Please say it slowly, like raj at gmail dot com.';
            elseif ($badPhone) $reply = 'I did not get the mobile number. Please say all 10 digits slowly.';
            elseif ($missing) $reply = 'Thank you. Now please tell me your ' . implode(', ', $missing) . '.';
            else $reply = 'Thank you, I have all your details. Say book it and I will read the booking back to you.';
            if ($replyLang !== '') $reply = self::inLang($reply, $replyLang);
        }

        // Booking is confirmed only after the booking was read back and the customer said yes: enforced here,
        // not left to the model. "confirm" without the read-back just before becomes the read-back.
        if ($action['type'] === 'confirm' || $action['type'] === 'confirm_ask') {
            $bk = is_array($ctx['booking'] ?? null) ? $ctx['booking'] : [];
            $filled = is_array($bk['form_filled'] ?? null) ? $bk['form_filled'] : [];
            $missing = array_keys(array_filter(['first name' => $filled['first_name'] ?? false, 'last name' => $filled['last_name'] ?? false,
                'mobile number' => $filled['phone'] ?? false, 'email' => $filled['email'] ?? false], function ($v) { return !$v; }));
            $lastAi = '';
            $lastAct = '';
            foreach (array_reverse((array)($p['history'] ?? [])) as $h) {
                if (is_array($h) && ($h['role'] ?? '') === 'ai') { $lastAi = (string)($h['text'] ?? ''); $lastAct = (string)($h['act'] ?? ''); break; }
            }
            $readBack = stripos($lastAi, 'confirm the booking?') !== false || $lastAct === 'confirm_ask';
            if (!$bk || !empty($bk['booked'])) {
                $action = ['type' => 'none'];
            } elseif ($missing) {
                $action = ['type' => 'none'];
                $reply = 'Please tell me your ' . implode(', ', $missing) . ' first.';
            } elseif (!empty($bk['payment_needed']) && empty($bk['utr_filled'])) {
                $action = ['type' => 'none'];
                $reply = 'Please pay with the UPI QR and type the UTR number, then say confirm.';
            } elseif ($action['type'] === 'confirm' && $readBack) {
                $reply = 'Booking it now.';
            } else {
                $action = ['type' => 'confirm_ask'];
                $reply = self::readBack($bk);
            }
            if ($replyLang !== '' && $reply !== '') $reply = self::inLang($reply, $replyLang);
        }
        return [
            'success' => true,
            'heard' => $heard,
            'english' => $english,
            'lang' => self::langCode((string)($out['lang'] ?? ''), $lang),
            'reply' => $reply,
            'action' => $action,
            'focus' => $focus,
            'line' => isset($recorded[(string)($out['line'] ?? '')]) ? (string)$out['line'] : '',
        ];
    }

    /** Short spoken summary of facts the page sends (results found, the hotel just opened). */
    public static function say(array $p): array
    {
        if ($bad = self::ready()) return $bad;
        $kind = in_array($p['kind'] ?? '', ['results', 'hotel', 'rooms', 'intro'], true) ? $p['kind'] : 'results';
        $lang = 'en-IN';
        $replyLang = self::replyLang($p);
        // Call opened: the assistant introduces itself (fixed words for the page, put into the site's language)
        if ($kind === 'intro') {
            $page = (string)((is_array($p['facts'] ?? null) ? $p['facts'] : [])['page'] ?? 'list');
            $t = self::introText($page);
            if ($replyLang !== '') $t = self::inLang($t, $replyLang);
            return ['success' => true, 'reply' => $t, 'lines' => [['text' => $t, 'n' => 0, 'room' => 0, 'section' => '']], 'lang' => $lang];
        }
        $facts = self::cleanCtx(is_array($p['facts'] ?? null) ? $p['facts'] : []);
        $ask = mb_substr(trim((string)($p['english'] ?? '')), 0, 200);
        // A guided tour: one short line per stay (results) or per part of the hotel page (hotel). The page scrolls
        // to each stay / part and lights it up while that line is spoken.
        $how = $kind === 'results'
            ? 'Make a short guided tour of the search results. Lines, in order: '
              . '1) n 0: how many stays were found and where. '
              . '2) ONE line for EACH stay in FACTS.top, n = its n: its name, stars, guest rating, price per night, and the beach distance if given. '
              . '3) a last line, n 0: "Which one shall I open? Say its number, like the first one." '
              . 'If none were found: one line (n 0) saying so and suggesting a change to the search.'
            : ($kind === 'rooms'
            ? 'Make a short guided tour of the rooms of this hotel. ONE line for EACH room in FACTS.rooms (at most 6), room = its n: '
              . 'its name, then the facts that are given: size, view, beds, how many people it sleeps, price per night, meal plan, free cancellation. '
              . 'Last line, room 0: "Which room shall I book? Say its number, like the first room."'
            : 'Make a short guided tour of this hotel page. One line per part, in this order, and SKIP a part that has no facts: '
              . 'overview (stars, guest rating, area), amenities (the 3 or 4 main facilities), food (restaurant, bar or breakfast if in the facilities), '
              . 'rooms (how many room types and the cheapest room name with its price per night), location (beach distance or address), '
              . 'rules (check-in and check-out time), reviews (what guests liked). '
              . 'Last line, section "": "Shall I show you the rooms, or book one?".');
        $shape = $kind === 'results'
            ? '{"lines": [{"n": 0, "text": "..."}, {"n": 1, "text": "..."}]}'
            : ($kind === 'rooms'
            ? '{"lines": [{"room": 1, "text": "..."}, {"room": 2, "text": "..."}, {"room": 0, "text": "..."}]}'
            : '{"lines": [{"section": "overview", "text": "..."}, {"section": "amenities", "text": "..."}]}');
        $sys = 'You are the WOW GOA hotel voice assistant. Write what you will SAY out loud, '
            . ($replyLang !== ''
                ? 'in simple ' . $replyLang . ' (the language the customer picked on the website; keep hotel names, place names and numbers as they are). '
                : 'in simple English (always English, whatever language the customer used). ') . $how . ' '
            . 'Use only the FACTS given, never invent anything. Prices are Indian rupees: say "rupees" (in the reply language). '
            . 'STRICT: every line is ONE short sentence of at most 22 words. No lists, no markdown, no emojis. Reply as JSON: ' . $shape;
        $out = self::chat($sys, "CUSTOMER ASKED: " . $ask . "\nFACTS: " . json_encode($facts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 900);
        if ($out === null) return self::err('The assistant could not answer just now.', 502);

        $sections = ['overview', 'amenities', 'food', 'rooms', 'location', 'rules', 'reviews'];
        $maxN = $kind === 'results' ? count((array)($facts['top'] ?? [])) : 0;
        $maxRoom = $kind === 'rooms' ? count((array)($facts['rooms'] ?? [])) : 0;
        $lines = [];
        foreach (array_slice((array)($out['lines'] ?? []), 0, 9) as $l) {
            if (!is_array($l)) continue;
            $t = self::shortReply((string)($l['text'] ?? ''), 30);
            if ($t === '') continue;
            $n = (int)($l['n'] ?? 0);
            $sec = (string)($l['section'] ?? '');
            $rm = (int)($l['room'] ?? 0);
            $lines[] = [
                'text' => $t,
                'room' => ($kind === 'rooms' && $rm >= 1 && $rm <= $maxRoom) ? $rm : 0,
                'n' => ($kind === 'results' && $n >= 1 && $n <= $maxN) ? $n : 0,
                'section' => ($kind === 'hotel' && in_array($sec, $sections, true)) ? $sec : '',
            ];
        }
        // Older answer shape (one "reply"): still works, as a single line
        if (!$lines && trim((string)($out['reply'] ?? '')) !== '') $lines[] = ['text' => self::shortReply((string)$out['reply'], 40), 'n' => 0, 'section' => ''];
        if (!$lines) return self::err('The assistant could not answer just now.', 502);
        return ['success' => true, 'reply' => implode(' ', array_column($lines, 'text')), 'lines' => $lines, 'lang' => $lang];
    }

    private static function turnPrompt(string $replyLang = ''): string
    {
        $t = <<<TXT
You are the WOW GOA voice assistant on a website for booking hotels in Goa, India. Customers may speak any language; you always answer in simple English.
Answer ONLY with one JSON object:
{"english": "what the customer asked, in short plain English",
 "lang": "language code of the language the customer spoke, e.g. hi-IN, mr-IN, en-IN, ru-RU",
 "reply": "what you say back, ALWAYS in simple English (even when the customer spoke another language). ONE short sentence, at most 20 words (room_info: at most 2 short sentences). No lists, no markdown, no emojis",
 "action": { ... one action ... },
 "focus": {"n": 0, "room": 0, "section": ""}}

focus = what your reply is about, so the page can scroll to it and show it to the customer:
- n: on the list page, the number (CONTEXT.list n) of the ONE stay your reply talks about, else 0.
- room: on the hotel page, the number (CONTEXT.hotel.rooms n) of the ONE room your reply talks about, else 0.
- section: on the hotel page, the part your reply is about: "about", "amenities", "food", "rooms", "location", "rules", "reviews", "photos"; else "".
  e.g. "does it have a pool?" -> "amenities"; "is breakfast included?" -> "food"; "how far is the beach?" -> "location"; "check-in time?" -> "rules"; "what do guests say?" -> "reviews".

Actions (pick exactly one):
- {"type":"search","query":"","stars":[],"sort":"","amenities":[],"meals":[],"area":""}  find stays in Goa.
    stars: wanted star ratings, numbers 2 to 5 ("best 5 star hotel" -> [5]).
    sort: "rating" (best / top rated), "price" (cheapest), "price_desc" (most expensive), "beach" (nearest the beach), "popular", or "".
    amenities: only from this list: pool, spa, beach, free_wifi, free_parking, family, pets, bar, restaurant, airport_shuttle, lake_view, room_service.
    meals: ["breakfast"] if breakfast must be included, else [].
    area: a Goa place if one is named (Calangute, Baga, Candolim, Anjuna, Vagator, Panaji, Colva, Benaulim, Palolem ...), else "".
    query: any other wish in short English for an AI match (e.g. "romantic sea view stay for couples"), else "".
    For search, the reply is only a short "looking for ..." line; the results are read out after.
- {"type":"open","n":1} or {"type":"open","name":"hotel name"}  open a stay from the list shown (n = its number in CONTEXT.list).
- {"type":"photos"}  show the photos of the open hotel.
- {"type":"rooms"}  show the rooms of the open hotel.
- {"type":"room_info","n":1}  tell about room n of the open hotel (CONTEXT.hotel.rooms); put the facts in reply.
- {"type":"book","n":1}  start booking room n of the open hotel; n 0 = the cheapest room. Then ask for their name, mobile number and email.
- {"type":"guest","first_name":"","last_name":"","phone":"","email":""}  fill the booking form with what the customer said (only on the booking page).
    After filling, if something is still missing (CONTEXT.booking.form_filled), ask only for that.
- {"type":"confirm_ask"}  on the booking page, when the customer wants to book / confirm and all of form_filled is true:
    reply with ONE sentence reading back hotel, room, dates and total rupees, ending "Shall I confirm the booking?".
- {"type":"confirm"}  ONLY when your previous reply asked "Shall I confirm the booking?" and the customer now clearly says yes
    (yes / haan / confirm / book it / ok). Reply "Booking it now." Never use confirm in any other case.
- {"type":"scroll","dir":"down"}  move the page: dir "down" / "up" (one screen), "top" or "bottom".
    "scroll down", "neeche", "नीचे करो", "aur dikhao" -> down; "scroll up", "upar", "ऊपर" -> up. Reply "" (empty) for scroll.
- {"type":"back"}  go back to the list of stays.
- {"type":"none"}  just answer (questions about the open hotel, Goa, the booking) or ask what they want.

Rules:
- Hotel names, prices, rooms, facilities: use ONLY CONTEXT. Never invent. If a fact is missing, say you do not know.
- "first / second / third" means n = 1 / 2 / 3 in the list shown.
- Prices are Indian rupees (say "rupees").
- You never pay and never cancel. If CONTEXT.booking.payment_needed is true and utr_filled is false, the customer must first
  pay with the UPI QR and type the UTR number themselves: tell them that instead of confirming.
- Booking flow: book -> guest details -> confirm_ask (read back) -> customer says yes -> confirm.
- For book, the reply asks for the details: "Sure. To book, please tell me your full name, mobile number and email."
- On the booking page (CONTEXT.page = "booking"), when the customer says a name, a mobile number or an email, ALWAYS use guest and fill
  every field you heard. Spoken email: "at" = @, "dot" = ., no spaces, lower case ("raj at gmail dot com" -> raj@gmail.com).
  Spoken mobile: digits only ("nine eight seven..." -> 987...). A single name: first_name only. "Raj Kumar Sharma": first_name "Raj Kumar", last_name "Sharma".
- Be brief: it is spoken aloud. One short sentence. Always reply in English.
TXT;
        if ($replyLang === '') return $t;
        // The customer picked another language for the website: reply in it ("english" stays English for the search).
        return str_replace(
            ['you always answer in simple English.', 'ALWAYS in simple English (even when the customer spoke another language)', 'Always reply in English.', 'Prices are Indian rupees (say "rupees").'],
            ['you always answer in simple ' . $replyLang . ', the language the customer picked on the website.',
             'ALWAYS in simple ' . $replyLang . ' (even when the customer spoke another language); keep hotel names, place names and numbers as they are',
             'Always reply in ' . $replyLang . '.',
             'Prices are Indian rupees (say "rupees" in ' . $replyLang . ').'],
            $t
        );
    }

    /** The same prompt, but the reply is in the language the customer spoke (Jenny's video call). */
    private static function spokenPrompt(): string
    {
        return str_replace(
            ['you always answer in simple English.', 'ALWAYS in simple English (even when the customer spoke another language)', 'Always reply in English.', 'Prices are Indian rupees (say "rupees").'],
            ['you always answer in the SAME language the customer just spoke (see SPEECH LANGUAGE and their words), in simple words. Hindi in Devanagari script. If they switch language, you switch too. You are Jenny, a woman: always use feminine forms for yourself (Hindi: रही हूँ, सकती हूँ, दिखाती हूँ; never रहा हूँ / सकता हूँ).',
             'ALWAYS in the same language the customer just spoke; keep hotel names, place names and numbers as they are',
             "Always reply in the customer's own language.",
             'Prices are Indian rupees (say "rupees" in the customer\'s language).'],
            self::turnPrompt('')
        );
    }

    /** "hi-IN" -> "Hindi" (from the site's language list); English or unknown -> '' (English). */
    private static function langName(string $code): string
    {
        static $names = null;
        $c = strtolower(explode('-', trim($code))[0]);
        if ($c === '' || $c === 'en') return '';
        if ($names === null) $names = (array)(@include __DIR__ . '/site_languages.php');
        return isset($names[$c]) ? (string)$names[$c] : '';
    }

    /** Groq chat call that must answer JSON; tries the configured model, then smaller ones. */
    private static function chat(string $system, string $user, int $maxTokens): ?array
    {
        // Groq's current models (Dec 2026: the Llama 3 models are gone). gpt-oss thinks first, so it gets
        // a low thinking effort and extra tokens for that thinking.
        $models = array_values(array_unique(array_filter([
            self::env('GROQ_ASSIST_MODEL'), 'openai/gpt-oss-120b', self::env('GROQ_TEXT_MODEL'), 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b',
        ])));
        foreach ($models as $model) {
            $req = [
                'model' => $model,
                'messages' => [['role' => 'system', 'content' => $system], ['role' => 'user', 'content' => $user]],
                'temperature' => 0.2,
                'max_completion_tokens' => $maxTokens,
                'response_format' => ['type' => 'json_object'],
            ];
            if (strpos($model, 'gpt-oss') !== false) { $req['reasoning_effort'] = 'low'; $req['max_completion_tokens'] = $maxTokens + 600; }
            [$code, $body] = self::groq('/chat/completions', json_encode($req, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'application/json', 12);
            // Any failure (also 429 "too many requests": each Groq model has its own per-minute limit): try the next model.
            if ($code !== 200) { error_log('voice AI chat: ' . $model . ' HTTP ' . $code . ' ' . substr($body, 0, 160)); continue; }
            $json = json_decode($body, true);
            $text = (string)preg_replace('/<think>.*?<\/think>/s', '', (string)($json['choices'][0]['message']['content'] ?? ''));
            if (preg_match('/\{.*\}/s', $text, $m)) {
                $ans = json_decode($m[0], true);
                if (is_array($ans)) return $ans;
            }
        }
        return null;
    }

    /** Groq Whisper: speech in any language -> its text + language. */
    private static function transcribe(string $b64, string $mime): array
    {
        $b64 = (string)preg_replace('#^data:[^,]*,#', '', $b64);
        if (strlen($b64) > self::MAX_AUDIO_BYTES * 1.4) return self::err('That recording is too long. Please speak for less than 30 seconds.', 413);
        $raw = base64_decode($b64, true);
        if ($raw === false || strlen($raw) < 800) return self::err('Sorry, I did not catch that. Please try again.', 400);
        $mime = strtolower(trim(explode(';', $mime)[0]));
        $ext = array_search($mime, self::AUDIO_TYPES, true) ?: 'webm';
        $tmp = tempnam(sys_get_temp_dir(), 'wgv');
        $file = $tmp . '.' . $ext;
        @rename($tmp, $file);
        file_put_contents($file, $raw);
        // Each Whisper model has its own daily limit (free plan: 100 a day): when one is used up or fails, try the other.
        $models = array_values(array_unique(array_filter([self::env('GROQ_STT_MODEL'), 'whisper-large-v3-turbo', 'whisper-large-v3'])));
        $code = 0; $body = '';
        try {
            foreach ($models as $model) {
                [$code, $body] = self::groq('/audio/transcriptions', [
                    'file' => new CURLFile($file, self::AUDIO_TYPES[$ext], 'speech.' . $ext),
                    'model' => $model,
                    'response_format' => 'verbose_json',
                    'temperature' => '0',
                    // Helps Whisper spell Goa places and hotel words right.
                    'prompt' => 'Goa hotel booking. Calangute, Baga, Candolim, Anjuna, Vagator, Panaji, Colva, Benaulim, Palolem, Morjim, Arambol. 5 star resort, sea view, swimming pool, breakfast.',
                ], '', 20);
                if ($code === 200) break;
                error_log('voice AI speech: ' . $model . ' HTTP ' . $code . ' ' . substr($body, 0, 160));
            }
        } finally {
            @unlink($file);
        }
        if ($code === 429) return self::err('Voice search has reached today\'s limit. Please type your search, or try again later.', 429);
        if ($code !== 200) return self::err('Could not understand the recording. Please try again.', 502);
        $json = json_decode($body, true);
        $text = trim((string)($json['text'] ?? ''));
        return ['success' => true, 'text' => $text, 'lang' => strtolower(trim((string)($json['language'] ?? '')))];
    }

    /** POST to Groq; $body is JSON text or a multipart array. Returns [http code, body]. */
    private static function groq(string $path, $body, string $type, int $timeout): array
    {
        $ch = curl_init(rtrim(self::env('GROQ_API_BASE') ?: 'https://api.groq.com/openai/v1', '/') . $path);
        $headers = ['Authorization: Bearer ' . LiteApiService::groqKey()];
        if ($type !== '') $headers[] = 'Content-Type: ' . $type;
        $opts = [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_TIMEOUT => $timeout,
        ];
        if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile') && defined('CURLSSLOPT_NATIVE_CA')) {
            $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        }
        curl_setopt_array($ch, $opts);
        $res = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        unset($ch);
        return [$res === false ? 0 : $code, (string)$res];
    }

    /** Keeps the page context small and plain: strings cut short, lists capped, depth limited. */
    private static function cleanCtx($v, int $depth = 0)
    {
        if ($depth > 4) return null;
        if (is_array($v)) {
            $out = [];
            $i = 0;
            foreach ($v as $k => $x) {
                if (++$i > 30) break;
                $out[is_int($k) ? $k : mb_substr((string)$k, 0, 30)] = self::cleanCtx($x, $depth + 1);
            }
            return $out;
        }
        if (is_bool($v) || is_int($v) || is_float($v) || $v === null) return $v;
        return mb_substr(trim((string)$v), 0, 240);
    }

    /** The greeting when a call opens, for the page the customer is on (English; the same words as the page's own). */
    public static function introText(string $page): string
    {
        $hello = "Namaste! I'm the WOW GOA hotel assistant. ";
        if ($page === 'booking') return $hello . "Tell me your name, mobile number and email, and I'll fill in the booking for you.";
        if ($page === 'hotel') return $hello . "I can tell you about this hotel, show you the photos and rooms, or book a room for you. What would you like?";
        return $hello . "Tell me where in Goa you want to stay, your budget, or what you are looking for, and I'll show you the best hotels.";
    }

    /** What the reply is about (a stay on the list, a room, or a part of the hotel page), or null. */
    private static function cleanFocus(array $f): ?array
    {
        $n = max(0, min(50, (int)($f['n'] ?? 0)));
        $room = max(0, min(30, (int)($f['room'] ?? 0)));
        $sec = in_array($f['section'] ?? '', ['about', 'amenities', 'food', 'rooms', 'location', 'rules', 'reviews', 'photos'], true) ? $f['section'] : '';
        return ($n || $room || $sec !== '') ? ['n' => $n, 'room' => $room, 'section' => $sec] : null;
    }

    /** Only known action types and fields, with safe values, reach the page. */
    private static function cleanAction(array $a): array
    {
        $type = in_array($a['type'] ?? '', self::ACTIONS, true) ? $a['type'] : 'none';
        $s = function ($v, int $max) { return mb_substr(trim((string)(is_scalar($v) ? $v : '')), 0, $max); };
        $out = ['type' => $type];
        if ($type === 'search') {
            $stars = [];
            foreach ((array)($a['stars'] ?? []) as $x) if (is_numeric($x) && (int)$x >= 1 && (int)$x <= 5) $stars[] = (string)(int)$x;
            $out['stars'] = array_values(array_unique($stars));
            $out['sort'] = in_array($a['sort'] ?? '', self::SORTS, true) ? $a['sort'] : '';
            $out['amenities'] = array_values(array_intersect(self::AMENITIES, (array)($a['amenities'] ?? [])));
            $out['meals'] = in_array('breakfast', (array)($a['meals'] ?? []), true) ? ['breakfast'] : [];
            $out['area'] = $s($a['area'] ?? '', 40);
            $q = $s($a['query'] ?? '', 160);
            $out['query'] = preg_match('/[^\x00-\x7F]/u', $q) ? '' : $q;
        } elseif ($type === 'open') {
            $out['n'] = max(0, min(50, (int)($a['n'] ?? 0)));
            $out['name'] = $s($a['name'] ?? '', 80);
        } elseif ($type === 'room_info' || $type === 'book') {
            $out['n'] = max(0, min(30, (int)($a['n'] ?? 0)));
        } elseif ($type === 'scroll') {
            $out['dir'] = in_array($a['dir'] ?? '', ['up', 'down', 'top', 'bottom'], true) ? $a['dir'] : 'down';
        } elseif ($type === 'guest') {
            $out['first_name'] = $s($a['first_name'] ?? '', 40);
            $out['last_name'] = $s($a['last_name'] ?? '', 40);
            $phone = preg_replace('/[^\d+]/', '', $s($a['phone'] ?? '', 20));
            $out['phone'] = strlen((string)$phone) >= 8 ? $phone : '';
            $email = $s($a['email'] ?? '', 80);
            $out['email'] = filter_var($email, FILTER_VALIDATE_EMAIL) ? $email : '';
        }
        return $out;
    }

    /**
     * The language the customer picked in the website's language menu ("Marathi", "Russian"), or '' for English.
     * The page sends reply_lang = {code, name}; only the code is used, and the name comes from our own list
     * (site_languages.php), so nothing the page sends goes into the prompt.
     */
    private static function replyLang(array $p): string
    {
        static $names = null;
        $r = is_array($p['reply_lang'] ?? null) ? $p['reply_lang'] : [];
        $code = trim((string)($r['code'] ?? ''));
        if ($code === '' || $code === 'en') return '';
        if ($names === null) $names = (array)(@include __DIR__ . '/site_languages.php');
        return isset($names[$code]) ? (string)$names[$code] : '';
    }

    /** A fixed English line (read-back, "please tell me your email") said in the picked language. */
    private static function inLang(string $text, string $langName): string
    {
        $out = self::chat('Translate the text into simple ' . $langName . ' for speaking aloud. Keep hotel names, room names, dates and numbers as they are. '
            . 'Reply as JSON: {"text": "..."}', $text, 250);
        $t = trim((string)($out['text'] ?? ''));
        return $t !== '' ? $t : $text;
    }

    /** "Resort X, Deluxe Room, 22 to 24 December, total 3,866 rupees. Shall I confirm the booking?" */
    private static function readBack(array $bk): string
    {
        $day = function ($d) { $t = strtotime((string)$d); return $t ? date('j F', $t) : ''; };
        $in = $day($bk['checkin'] ?? ''); $out = $day($bk['checkout'] ?? '');
        $parts = array_filter([
            trim((string)($bk['hotel'] ?? '')),
            trim((string)($bk['room'] ?? '')),
            $in && $out ? $in . ' to ' . $out : '',
            !empty($bk['total_inr']) ? 'total ' . number_format((float)$bk['total_inr']) . ' rupees' : '',
        ]);
        return ($parts ? implode(', ', $parts) . '. ' : '') . 'Shall I confirm the booking?';
    }

    /** A spoken reply cut to whole sentences within $maxWords words (the model sometimes talks too long). */
    private static function shortReply(string $text, int $maxWords): string
    {
        $text = trim((string)preg_replace('/\s+/u', ' ', strip_tags($text)));
        if ($text === '') return '';
        $parts = preg_split('/(?<=[.!?])\s+/u', $text) ?: [$text];
        $out = ''; $words = 0;
        foreach ($parts as $i => $p) {
            $n = count(preg_split('/\s+/u', trim($p)) ?: []);
            if ($i > 0 && $words + $n > $maxWords) break;
            $out .= ($out === '' ? '' : ' ') . $p;
            $words += $n;
        }
        // A question at the end ("Shall I confirm?") matters: keep the last sentence if it was a question and was cut.
        $last = end($parts);
        if ($last !== false && substr(rtrim($last), -1) === '?' && strpos($out, $last) === false && $words + count(preg_split('/\s+/u', $last)) <= $maxWords + 12) {
            $out .= ' ' . $last;
        }
        return mb_substr($out, 0, 400);
    }

    /** Language code for the page's voice: the model's code if it looks right, else from Whisper's language name. */
    private static function langCode(string $code, string $whisper): string
    {
        $code = trim($code);
        if (preg_match('/^[a-z]{2,3}(-[A-Z]{2})?$/', $code)) return strlen($code) <= 3 ? $code . '-IN' : $code;
        $w = strtolower(trim($whisper));
        if (isset(self::LANGS[$w])) return self::LANGS[$w];
        if (preg_match('/^[a-z]{2}$/', $w)) return $w . '-IN';
        return 'en-IN';
    }
}
