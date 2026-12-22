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

        $replyLang = self::replyLang($p);
        $ctx = self::cleanCtx(is_array($p['ctx'] ?? null) ? $p['ctx'] : []);
        $history = [];
        foreach (array_slice((array)($p['history'] ?? []), -6) as $h) {
            if (!is_array($h)) continue;
            $who = ($h['role'] ?? '') === 'ai' ? 'assistant' : 'customer';
            $t = mb_substr(trim((string)($h['text'] ?? '')), 0, 300);
            if ($t !== '') $history[] = $who . ': ' . $t;
        }
        $user = "CUSTOMER SAID: " . $heard . "\n"
            . ($lang !== '' ? "SPEECH LANGUAGE (detected): " . $lang . "\n" : '')
            . ($history ? "EARLIER IN THIS CHAT:\n" . implode("\n", $history) . "\n" : '')
            . "CONTEXT (what the page shows now):\n" . json_encode($ctx, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $out = self::chat(self::turnPrompt($replyLang), $user, 450);
        if ($out === null) return self::err('The assistant could not answer just now. Please try again.', 502);

        $action = self::cleanAction(is_array($out['action'] ?? null) ? $out['action'] : []);
        $english = mb_substr(trim((string)($out['english'] ?? '')), 0, 200);
        if ($english === '' && !preg_match('/[^\x00-\x7F]/u', $heard)) $english = $heard;
        $reply = self::shortReply((string)($out['reply'] ?? ''), $action['type'] === 'room_info' ? 40 : self::REPLY_WORDS);
        if ($action['type'] === 'scroll') $reply = ''; // just move the page, no talking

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
        ];
    }

    /** Short spoken summary of facts the page sends (results found, the hotel just opened). */
    public static function say(array $p): array
    {
        if ($bad = self::ready()) return $bad;
        $kind = in_array($p['kind'] ?? '', ['results', 'hotel'], true) ? $p['kind'] : 'results';
        $lang = 'en-IN';
        $replyLang = self::replyLang($p);
        $facts = self::cleanCtx(is_array($p['facts'] ?? null) ? $p['facts'] : []);
        $ask = mb_substr(trim((string)($p['english'] ?? '')), 0, 200);
        $how = $kind === 'results'
            ? 'Say how many stays were found and name only the top 2 with their price per night, then ask "Shall I open the first one?". '
              . 'If none were found, say so in one sentence and suggest changing the wish.'
            : 'In ONE sentence say the stars, guest rating and area. In a second short sentence give the cheapest room name and its price per night, '
              . 'and ask "Want to hear the rooms or book it?".';
        $sys = 'You are the WOW GOA hotel voice assistant. Write what you will SAY out loud, '
            . ($replyLang !== ''
                ? 'in simple ' . $replyLang . ' (the language the customer picked on the website; keep hotel names, place names and numbers as they are). '
                : 'in simple English (always English, whatever language the customer used). ') . $how . ' '
            . 'Use only the FACTS given, never invent anything. Prices are Indian rupees: say "rupees" (in the reply language). '
            . 'STRICT: at most 2 short sentences and 35 words in total. No lists, no markdown, no emojis. Reply as JSON: {"reply": "..."}';
        $out = self::chat($sys, "CUSTOMER ASKED: " . $ask . "\nFACTS: " . json_encode($facts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 200);
        if ($out === null) return self::err('The assistant could not answer just now.', 502);
        return ['success' => true, 'reply' => self::shortReply((string)($out['reply'] ?? ''), 40), 'lang' => $lang];
    }

    private static function turnPrompt(string $replyLang = ''): string
    {
        $t = <<<TXT
You are the WOW GOA voice assistant on a website for booking hotels in Goa, India. Customers may speak any language; you always answer in simple English.
Answer ONLY with one JSON object:
{"english": "what the customer asked, in short plain English",
 "lang": "language code of the language the customer spoke, e.g. hi-IN, mr-IN, en-IN, ru-RU",
 "reply": "what you say back, ALWAYS in simple English (even when the customer spoke another language). ONE short sentence, at most 20 words (room_info: at most 2 short sentences). No lists, no markdown, no emojis",
 "action": { ... one action ... }}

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
