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
    /**
     * What Jenny (video call) handles now. Only hotels + general WOW GOA answers from her notebook library
     * (jenny_knowledge.php); the other services are switched on one by one (user, 1 Jan 2027) by adding
     * 'flights' (search + booking) and / or 'services' (cars, bikes, taxi, packages, tours... via Luzia) here
     * or in .env: JENNY_SERVICES=hotels,flights,services
     * 'cars' = self-drive cars (list, filters, a car's page, the booking form up to the payment step), built 2 Jan 2027.
     * OFF while Self Drive is "Launching Soon" on the website (frontend/src/config/selfDriveLaunch.js): she says the
     * launching-soon line instead. At launch: add 'cars' here AND set SELF_DRIVE_LAUNCHING_SOON = false there.
     */
    const JENNY_SERVICES = ['hotels', 'flights'];
    const JENNY_SELF_DRIVE_SOON = 'Self-drive cars, bikes and scooters are launching soon on WOW GOA. Open Self Drive in the menu and tap Notify me at launch.';
    const JENNY_NOT_YET = 'For now I can help you with hotels in Goa. For other services, please use the menu at the top of the page.';
    const JENNY_NOT_YET_FL = 'For now I can help you with hotels and flights. For other services, please use the menu at the top of the page.';
    const JENNY_NOT_YET_CR = 'For now I can help you with hotels, flights and self-drive cars. For other services, please use the menu at the top of the page.';
    // Other languages (not English / Hindi): each translation is saved, so the same line never uses the free AI twice
    const TR_CACHE_DAYS = 30;

    const ACTIONS = ['search', 'open', 'photos', 'rooms', 'room_info', 'book', 'guest', 'confirm_ask', 'confirm', 'scroll', 'back', 'service', 'flight', 'dates', 'end',
        'car', 'car_form', 'car_continue', 'car_ask', 'none'];
    // Self-drive cars: the cars list's filters, and the booking form's own pickup / drop times and places
    const CAR_FUELS = ['petrol', 'diesel', 'electric'];
    const CAR_GEARS = ['manual', 'automatic'];
    const CAR_BODIES = ['hatchback', 'sedan', 'suv', 'muv', 'open', 'convertible'];
    const CAR_SORTS = ['price', 'price_desc', 'rating'];
    const CAR_TIMES = ['08:00 AM', '09:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '01:00 PM', '02:00 PM', '03:00 PM', '04:00 PM', '05:00 PM', '06:00 PM', '07:00 PM', '08:00 PM', '09:00 PM'];
    // spoken place -> the booking form's option; checked in this order (Mopa before the word "airport", which alone is Dabolim)
    const CAR_PLACES = [
        'mopa' => 'Manohar Intl Airport (Mopa - GOX)', 'manohar' => 'Manohar Intl Airport (Mopa - GOX)', 'मोपा' => 'Manohar Intl Airport (Mopa - GOX)',
        'dabolim' => 'Goa Airport (Dabolim - GOI)', 'डाबोलिम' => 'Goa Airport (Dabolim - GOI)',
        'madgaon' => 'Madgaon Railway Station (MAO)', 'margao' => 'Madgaon Railway Station (MAO)', 'मडगांव' => 'Madgaon Railway Station (MAO)', 'मडगाँव' => 'Madgaon Railway Station (MAO)',
        'thivim' => 'Thivim Railway Station (THVM)', 'karmali' => 'Karmali Railway Station (KRMI)',
        'calangute' => 'Calangute', 'कलंगुट' => 'Calangute', 'baga' => 'Baga Beach', 'बागा' => 'Baga Beach', 'candolim' => 'Candolim', 'कैंडोलिम' => 'Candolim',
        'anjuna' => 'Anjuna / Vagator', 'vagator' => 'Anjuna / Vagator', 'अंजुना' => 'Anjuna / Vagator', 'morjim' => 'Morjim / Arambol', 'arambol' => 'Morjim / Arambol',
        'panaji' => 'Panaji City', 'panjim' => 'Panaji City', 'पणजी' => 'Panaji City', 'vasco' => 'Vasco da Gama', 'वास्को' => 'Vasco da Gama',
        'colva' => 'Colva / Benaulim', 'benaulim' => 'Colva / Benaulim', 'varca' => 'Colva / Benaulim', 'palolem' => 'Palolem / Agonda', 'agonda' => 'Palolem / Agonda',
        'airport' => 'Goa Airport (Dabolim - GOI)', 'एयरपोर्ट' => 'Goa Airport (Dabolim - GOI)',
        'hotel' => 'Hotel / Resort Delivery', 'resort' => 'Hotel / Resort Delivery', 'होटल' => 'Hotel / Resort Delivery',
    ];
    // "first", "second one", "पहली", "doosra": list numbers
    const ORDINALS = ['first' => 1, '1st' => 1, 'pehla' => 1, 'pehli' => 1, 'pahla' => 1, 'pahli' => 1, 'पहला' => 1, 'पहली' => 1,
        'second' => 2, '2nd' => 2, 'doosra' => 2, 'dusra' => 2, 'doosri' => 2, 'dusri' => 2, 'दूसरा' => 2, 'दूसरी' => 2, 'दूसरे' => 2,
        'third' => 3, '3rd' => 3, 'teesra' => 3, 'tisra' => 3, 'teesri' => 3, 'तीसरा' => 3, 'तीसरी' => 3, 'तीसरे' => 3,
        'fourth' => 4, '4th' => 4, 'chautha' => 4, 'चौथा' => 4, 'चौथी' => 4, 'fifth' => 5, '5th' => 5, 'पांचवा' => 5, 'पांचवां' => 5, 'पांचवी' => 5];
    // Short answers on the booking forms (flights and cars): yes, no, or a question
    const SAY_YES = '/\b(yes|yeah|yep|yup|ok|okay|correct|right|sure|haan|han|ji|theek|thik|continue|proceed|go ahead|confirm|book it|done|perfect|all good)\b|हाँ|हां|जी|ठीक|सही|आगे/u';
    const SAY_NO = '/\b(no|nope|wrong|not correct|galat|nahi|nahin)\b|नहीं|गलत/u';
    const SAY_QUESTION = '/\?|^(what|how|why|when|where|which|who|can|could|do|does|is|are|will|should|shall)\b|\b(kya|kaise|kitna|kitne|kab|kyun)\b|क्या|कैसे|कितना|कितने|कब|क्यों/u';
    const GOODBYE = 'Thank you for calling WOW GOA. Goodbye!';
    const SERVICE_TOPICS = ['car', 'bike', 'taxi', 'package', 'activity', 'guide', 'visa', 'flight', 'trip', 'policy', 'booking', 'other'];
    const REPLY_WORDS = 30;      // spoken replies are cut to this many words (whole sentences)
    const AMENITIES = ['pool', 'spa', 'beach', 'free_wifi', 'free_parking', 'family', 'pets', 'bar', 'restaurant', 'airport_shuttle', 'lake_view', 'room_service', 'easy_checkin'];
    const SORTS = ['rating', 'price', 'price_desc', 'beach', 'popular'];
    const FLIGHT_SORTS = ['price', 'duration', 'nonstop', 'departure', 'latest'];
    // Fixed lines already in Hindi (no AI call to translate them)
    const HI_FIXED = [
        'Closing the fares.' => 'फ़ेयर बंद कर रही हूँ।',
        'Closing the flight details.' => 'फ़्लाइट की जानकारी बंद कर रही हूँ।',
        'Going back to the flights.' => 'फ़्लाइट्स पर वापस जा रही हूँ।',
        'On which date would you like to fly?' => 'आप किस तारीख को जाना चाहेंगे?',
        'For now I can help you with hotels in Goa. For other services, please use the menu at the top of the page.' => 'अभी मैं गोवा के होटल में आपकी मदद कर सकती हूँ। दूसरी सेवाओं के लिए कृपया पेज के ऊपर का मेनू देखिए।',
        'For now I can help you with hotels and flights. For other services, please use the menu at the top of the page.' => 'अभी मैं होटल और फ़्लाइट में आपकी मदद कर सकती हूँ। दूसरी सेवाओं के लिए कृपया पेज के ऊपर का मेनू देखिए।',
        'Online booking is coming soon; to book now, please contact WOW GOA.' => 'ऑनलाइन बुकिंग जल्द शुरू होगी; अभी बुक करने के लिए कृपया WOW GOA से संपर्क करें।',
        'Please tell me two different cities, like Goa to Mumbai.' => 'कृपया दो अलग शहर बताइए, जैसे गोवा से मुंबई।',
        'You are on the flight booking page. Tell me the traveller details, or say go back to choose another flight.' => 'आप फ़्लाइट बुकिंग पेज पर हैं। यात्री की जानकारी बताइए, या दूसरी फ़्लाइट चुनने के लिए बोलिए वापस जाओ।',
        'Sure. Tell me where you want to fly, from Goa to which city, and the date.' => 'ज़रूर। बताइए, गोवा से किस शहर जाना है, और किस तारीख को?',
        'Online booking for these flights is coming soon. To book now, please contact WOW GOA.' => 'इन फ़्लाइट्स की ऑनलाइन बुकिंग जल्द शुरू होगी। अभी बुक करने के लिए कृपया WOW GOA से संपर्क करें।',
        'Tell me a new route and date, or say fastest, non stop, or book the first flight.' => 'नया रूट और तारीख बताइए, या बोलिए सबसे तेज़, नॉन स्टॉप, या पहली फ़्लाइट बुक करो।',
        'You are on the flight results. Tell me a new route or date, or say book the first flight.' => 'आप फ़्लाइट की लिस्ट पर हैं। नया रूट या तारीख बताइए, या बोलिए पहली फ़्लाइट बुक करो।',
        'First tell me which flight, like book the first flight.' => 'पहले बताइए कौन सी फ़्लाइट, जैसे पहली फ़्लाइट बुक करो।',
        'Opening it now.' => 'अभी खोल रही हूँ।',
        'Opening the hotel, then I will show you the rooms.' => 'होटल खोल रही हूँ, फिर कमरे दिखाऊँगी।',
        'First tell me which hotel to open, say its number, like open the first one.' => 'पहले बताइए कौन सा होटल खोलूँ, उसका नंबर बोलिए, जैसे पहला खोलो।',
        'First tell me where in Goa you want to stay, and I will find hotels.' => 'पहले बताइए गोवा में कहाँ रुकना है, मैं होटल ढूँढ दूँगी।',
        'First choose a room. Say book the first room, or show me the rooms.' => 'पहले कमरा चुनिए। बोलिए पहला कमरा बुक करो, या कमरे दिखाओ।',
        'First open a hotel and choose a room, then I will take your details.' => 'पहले होटल खोलकर कमरा चुनिए, फिर मैं आपकी जानकारी लूँगी।',
        'Which hotel shall I open? Say its number, like the first one.' => 'कौन सा होटल खोलूँ? नंबर बताइए, जैसे पहला।',
        'Sure. To book, please tell me your full name, mobile number and email.' => 'ज़रूर। बुक करने के लिए अपना पूरा नाम, मोबाइल नंबर और ईमेल बताइए।',
        'Booking it now.' => 'अभी बुक कर रही हूँ।',
        'Online booking is not open on this site yet. Please call or WhatsApp WOW GOA to book.' => 'इस साइट पर अभी ऑनलाइन बुकिंग शुरू नहीं हुई है। बुक करने के लिए WOW GOA को कॉल या WhatsApp कीजिए।',
        'Please pay with the UPI QR and type the UTR number, then say confirm.' => 'कृपया UPI QR से पेमेंट करके UTR नंबर लिखिए, फिर बोलिए कन्फ़र्म।',
        'We only have flights to or from Goa. Which city do you want to fly to from Goa?' => 'हमारे पास सिर्फ़ गोवा से या गोवा के लिए फ़्लाइट्स हैं। आप गोवा से किस शहर जाना चाहेंगे?',
        'Thank you for calling WOW GOA. Goodbye!' => 'WOW GOA को कॉल करने के लिए धन्यवाद। नमस्ते!',
        'Which dates would you like? For example, 20 to 22 January.' => 'आप किन तारीखों के लिए रुकना चाहेंगे? जैसे, 20 से 22 जनवरी।',
        'Which date do you want to check in? For example, 20 January.' => 'आप किस तारीख को चेक-इन करना चाहेंगे? जैसे, 20 जनवरी।',
        'Please choose 30 nights or fewer.' => 'कृपया 30 रातों या उससे कम का स्टे चुनिए।',
        'Please choose dates within the next year.' => 'कृपया अगले एक साल के अंदर की तारीखें चुनिए।',
        // self-drive cars
        'For now I can help you with hotels, flights and self-drive cars. For other services, please use the menu at the top of the page.' => 'अभी मैं होटल, फ़्लाइट और सेल्फ़-ड्राइव कार में आपकी मदद कर सकती हूँ। दूसरी सेवाओं के लिए कृपया पेज के ऊपर का मेनू देखिए।',
        'Sure. Opening the booking form.' => 'ज़रूर। बुकिंग फ़ॉर्म खोल रही हूँ।',
        'Which car shall I book? Say its number, like book the first car.' => 'कौन सी कार बुक करूँ? नंबर बोलिए, जैसे पहली कार बुक करो।',
        'You are on the car booking form. Tell me your details, or say go back to choose another car.' => 'आप कार बुकिंग फ़ॉर्म पर हैं। अपनी जानकारी बताइए, या दूसरी कार चुनने के लिए बोलिए वापस जाओ।',
        'Say automatic, diesel, SUV, 7 seater or under 2000, or say open the first car.' => 'बोलिए ऑटोमैटिक, डीज़ल, SUV, 7 सीटर या 2000 से कम, या बोलिए पहली कार खोलो।',
        'You can ask me about this car, change the dates, or say book it.' => 'आप इस कार के बारे में पूछ सकते हैं, तारीख बदल सकते हैं, या बोलिए बुक करो।',
        'The drop date must be after the pickup date.' => 'ड्रॉप की तारीख पिकअप के बाद की होनी चाहिए।',
        'Please choose a rental of 30 days or fewer.' => 'कृपया 30 दिन या उससे कम की बुकिंग चुनिए।',
        'Which date do you want to pick up the car? For example, 20 January.' => 'आप कार किस तारीख को लेना चाहेंगे? जैसे, 20 जनवरी।',
        'Tell me which car you like, or ask me about this car.' => 'बताइए कौन सी कार पसंद है, या इस कार के बारे में पूछिए।',
        'Say go back to the cars list first, then tell me its number.' => 'पहले बोलिए वापस जाओ, फिर कार का नंबर बताइए।',
        self::JENNY_SELF_DRIVE_SOON => 'सेल्फ़-ड्राइव कार, बाइक और स्कूटर WOW GOA पर जल्द आ रहे हैं। मेनू में Self Drive खोलिए और Notify me at launch दबाइए।',
    ];
    // City -> airport, to correct a wrong code from the AI (e.g. "GOA" is Genoa, Italy; Goa is GOI)
    const CITY_AIRPORTS = ['goa' => 'GOI', 'dabolim' => 'GOI', 'mopa' => 'GOX', 'north goa' => 'GOX', 'mumbai' => 'BOM', 'bombay' => 'BOM',
        'navi mumbai' => 'NMI', 'delhi' => 'DEL', 'new delhi' => 'DEL', 'bengaluru' => 'BLR', 'bangalore' => 'BLR', 'hyderabad' => 'HYD',
        'chennai' => 'MAA', 'madras' => 'MAA', 'kolkata' => 'CCU', 'calcutta' => 'CCU', 'pune' => 'PNQ', 'ahmedabad' => 'AMD', 'jaipur' => 'JAI',
        'kochi' => 'COK', 'cochin' => 'COK', 'lucknow' => 'LKO', 'chandigarh' => 'IXC', 'indore' => 'IDR', 'nagpur' => 'NAG', 'surat' => 'STV',
        'vadodara' => 'BDQ', 'bhopal' => 'BHO', 'patna' => 'PAT', 'varanasi' => 'VNS', 'amritsar' => 'ATQ', 'srinagar' => 'SXR', 'guwahati' => 'GAU',
        'bhubaneswar' => 'BBI', 'raipur' => 'RPR', 'ranchi' => 'IXR', 'mangalore' => 'IXE', 'mangaluru' => 'IXE', 'hubli' => 'HBX', 'belgaum' => 'IXG',
        'belagavi' => 'IXG', 'kolhapur' => 'KLH', 'thiruvananthapuram' => 'TRV', 'trivandrum' => 'TRV', 'kozhikode' => 'CCJ', 'calicut' => 'CCJ',
        'coimbatore' => 'CJB', 'madurai' => 'IXM', 'visakhapatnam' => 'VTZ', 'vizag' => 'VTZ', 'udaipur' => 'UDR', 'jodhpur' => 'JDH',
        'dehradun' => 'DED', 'bagdogra' => 'IXB', 'port blair' => 'IXZ', 'dubai' => 'DXB', 'abu dhabi' => 'AUH', 'doha' => 'DOH',
        'singapore' => 'SIN', 'bangkok' => 'BKK', 'london' => 'LHR', 'moscow' => 'SVO', 'muscat' => 'MCT', 'kuwait' => 'KWI', 'sharjah' => 'SHJ'];
    // Whisper gives the language as a name; the page's voice needs a code.
    const LANGS = [
        'english' => 'en-IN', 'hindi' => 'hi-IN', 'marathi' => 'mr-IN', 'konkani' => 'kok-IN', 'gujarati' => 'gu-IN', 'bengali' => 'bn-IN',
        'tamil' => 'ta-IN', 'telugu' => 'te-IN', 'kannada' => 'kn-IN', 'malayalam' => 'ml-IN', 'punjabi' => 'pa-IN', 'urdu' => 'ur-IN',
        'russian' => 'ru-RU', 'german' => 'de-DE', 'french' => 'fr-FR', 'spanish' => 'es-ES', 'italian' => 'it-IT', 'portuguese' => 'pt-PT',
        'hebrew' => 'he-IL', 'arabic' => 'ar-SA', 'ukrainian' => 'uk-UA', 'chinese' => 'zh-CN', 'japanese' => 'ja-JP', 'korean' => 'ko-KR',
        'dutch' => 'nl-NL', 'polish' => 'pl-PL', 'turkish' => 'tr-TR', 'kazakh' => 'kk-KZ', 'nepali' => 'ne-NP', 'sinhala' => 'si-LK',
        'swedish' => 'sv-SE', 'norwegian' => 'no-NO', 'danish' => 'da-DK', 'finnish' => 'fi-FI', 'greek' => 'el-GR', 'czech' => 'cs-CZ',
        'romanian' => 'ro-RO', 'hungarian' => 'hu-HU', 'persian' => 'fa-IR', 'thai' => 'th-TH', 'vietnamese' => 'vi-VN',
    ];
    // Common English words: a sentence with many of them is English, whatever Whisper guessed (Welsh, Malay...)
    const EN_WORDS = ['the', 'a', 'an', 'is', 'are', 'i', 'you', 'me', 'my', 'to', 'for', 'of', 'in', 'on', 'and', 'what', 'how', 'show', 'book',
        'please', 'flight', 'flights', 'hotel', 'hotels', 'room', 'want', 'need', 'first', 'second', 'third', 'fare', 'yes', 'no', 'ok', 'okay',
        'from', 'go', 'back', 'can', 'it', 'this', 'that', 'with', 'tomorrow', 'today', 'cheapest', 'morning', 'evening', 'name', 'email', 'number'];

    // Hindi written in English letters (Hinglish): such words mean the customer is talking Hindi
    const HINGLISH = ['haan', 'han', 'nahi', 'nahin', 'ji', 'theek', 'thik', 'karo', 'kar', 'kijiye', 'hai', 'hain', 'mera', 'meri', 'mere', 'mujhe',
        'aap', 'aapka', 'aapki', 'kya', 'kaise', 'kitna', 'kitne', 'chahiye', 'dikhao', 'batao', 'naam', 'bhai', 'accha', 'acha', 'achha', 'wala',
        'wali', 'se', 'ka', 'ki', 'ke', 'ko', 'mein', 'aur', 'abhi', 'jaldi', 'bolo', 'suno', 'nahi'];
    // English words that settle it: a short answer with one of these is English (dates, gender, booking words)
    const EN_CUES = ['january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
        'male', 'female', 'mr', 'mrs', 'ms', 'miss', 'skip', 'book', 'booking', 'pay', 'confirm', 'continue', 'scroll', 'surname', 'the', 'please',
        'my', 'what', 'details', 'born', 'birth', 'mobile', 'phone', 'email', 'name', 'last', 'first', 'change', 'wrong', 'correct', 'show', 'total',
        'seat', 'seats', 'baggage', 'luggage', 'refund', 'cancel', 'is', 'are', 'how', 'where', 'when', 'why', 'which', 'can', 'want', 'need'];

    /**
     * Said or typed in plain English (not only a name, a number or "ok"): Jenny answers in English, whatever language
     * the conversation had before (Whisper may guess Hindi for Indian English; a noise may have switched it earlier).
     */
    private static function saysEnglish(string $t): bool
    {
        if (preg_match('/[^\x00-\x7F]/u', $t)) return false;
        $w = array_values(array_filter(preg_split('/[^a-z\']+/', strtolower($t)) ?: [], 'strlen'));
        if (!$w || array_intersect($w, self::HINGLISH)) return false;
        return (bool)array_intersect($w, self::EN_CUES) || (count($w) >= 3 && self::englishShare($t) >= 0.34);
    }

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

    /**
     * Luzia (the website chat): her fixed answers are English; a customer who writes Hindi gets them in Hindi.
     * Markdown, links, emojis, names and prices stay as they are. On any problem the English text is returned.
     */
    public static function translateChat(string $text, string $langName): string
    {
        if (trim($text) === '' || $langName === '' || self::ready()) return $text;
        $out = self::chat('You are a translator for a Goa travel website chat. Translate the TEXT into simple ' . $langName . ' (everyday spoken style). '
            . 'Keep EXACTLY as they are: markdown (**bold**, bullets, line breaks), links like [text](/path) (translate only the text inside [ ]), emojis, '
            . 'names of cars, bikes, hotels, tours and places, prices and numbers. Do not add or remove anything. Reply as JSON: {"text": "..."}', 'TEXT: ' . $text, 1200);
        $t = trim((string)($out['text'] ?? ''));
        return $t !== '' ? $t : $text;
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

    /** A language Jenny can answer in ("en", "hi", "ru"...: the codes of LANGS). */
    private static function jennyLangKnown(string $code): bool
    {
        if ($code === '') return false;
        foreach (self::LANGS as $c) if (strtolower(explode('-', $c)[0]) === $code) return true;
        return false;
    }

    /** "ru" -> "ru-RU" (the page's voice tag); unknown -> "xx-IN". */
    private static function langTag(string $code): string
    {
        foreach (self::LANGS as $c) if (strtolower(explode('-', $c)[0]) === $code) return $c;
        return $code . '-IN';
    }

    /** Share (0..1) of the words that are common English words. */
    private static function englishShare(string $text): float
    {
        $w = array_values(array_filter(preg_split('/[^a-z\']+/', strtolower($text)) ?: [], 'strlen'));
        if (!$w) return 0.0;
        return count(array_intersect($w, self::EN_WORDS)) / count($w);
    }

    /**
     * Whisper's language guess for Jenny: '' = believe it; 'en' / 'hi' = a doubtful guess, listen again with that language.
     * Doubtful: a language she does not know (Welsh, Malay, Latin...), Urdu / Nepali / Sanskrit (Hindi heard wrong), a
     * Latin-script language said in English words or in fewer than 3 words, a very short Marathi / Arabic sentence.
     */
    private static function heardLangDoubt(string $got, string $text, string $site, string $conv): string
    {
        $got = strtolower(trim($got));
        if ($got === 'english' || $got === 'hindi') return '';
        $code = isset(self::LANGS[$got]) ? strtolower(explode('-', self::LANGS[$got])[0]) : '';
        $indicScript = (bool)preg_match('/[\x{0600}-\x{06FF}\x{0900}-\x{0DFF}]/u', $text);
        if (in_array($got, ['urdu', 'sanskrit', 'sindhi', 'nepali', 'assamese', 'bhojpuri', 'maithili'], true)) return 'hi';
        if ($code === '') return $indicScript ? 'hi' : 'en';
        if ($site !== '' && $code === $site) return '';
        $words = count(preg_split('/\s+/u', trim($text)) ?: []);
        if (!preg_match('/[^\x00-\x{024F}]/u', $text)) {
            // Latin letters only (Spanish, German, French...): at least 3 words and few English words
            return ($words >= 3 && self::englishShare($text) < 0.25) ? '' : 'en';
        }
        if (in_array($got, ['marathi', 'konkani'], true)) return $words >= 4 ? '' : 'hi'; // same letters as Hindi
        if (in_array($got, ['arabic', 'persian'], true)) return $words >= 3 ? '' : 'hi';
        $cjk = (bool)preg_match('/[\x{3040}-\x{30FF}\x{4E00}-\x{9FFF}\x{AC00}-\x{D7AF}]/u', $text);
        if ($cjk ? mb_strlen(trim($text)) >= 3 : $words >= 2) return '';
        return ($conv === 'hi' || $indicScript) ? 'hi' : 'en';
    }

    /** The reply is in the wrong letters for the language (Hindi in Latin letters, English with Devanagari...). */
    private static function scriptMismatch(string $reply, string $code): bool
    {
        if (trim($reply) === '') return false;
        $dev = (bool)preg_match('/[\x{0900}-\x{097F}]/u', $reply);
        $beyondLatin = (bool)preg_match('/[^\x00-\x{024F}\x{1E00}-\x{1EFF}\x{2000}-\x{20CF}]/u', $reply);
        if ($code === 'en') return $beyondLatin;
        if (in_array($code, ['hi', 'mr', 'ne', 'kok'], true)) return !$dev;
        if (in_array($code, ['de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'tr', 'sv', 'no', 'da', 'fi', 'cs', 'ro', 'hu', 'vi'], true)) return $beyondLatin;
        return !$beyondLatin; // Russian, Arabic, Tamil, Chinese...: a reply in Latin letters only is wrong
    }

    /** Saved translations (server temp folder, TR_CACHE_DAYS): read with $val null, save with a value. */
    private static function trCache(string $key, ?string $val = null): ?string
    {
        $dir = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'wg_jenny_tr';
        $file = $dir . DIRECTORY_SEPARATOR . sha1($key) . '.txt';
        $old = time() - self::TR_CACHE_DAYS * 86400;
        if ($val === null) {
            if (!is_file($file) || filemtime($file) < $old) return null;
            $s = (string)@file_get_contents($file);
            return $s !== '' ? $s : null;
        }
        if (!is_dir($dir)) @mkdir($dir, 0755, true);
        @file_put_contents($file, $val, LOCK_EX);
        if (mt_rand(1, 200) === 1) foreach (glob($dir . DIRECTORY_SEPARATOR . '*.txt') ?: [] as $f) if (@filemtime($f) < $old) @unlink($f);
        return $val;
    }

    /** A tour (lines) in another language: ONE small AI call for all lines, saved; on any problem the lines stay as they are. */
    private static function tourInLang(array $tour, string $langName): array
    {
        $lines = array_values((array)($tour['lines'] ?? []));
        $texts = array_map(function ($l) { return (string)($l['text'] ?? ''); }, $lines);
        if (!$texts || $langName === '') return $tour;
        $key = 'lines|' . $langName . '|' . implode("\n", $texts);
        $got = null;
        if (($c = self::trCache($key)) !== null) {
            $d = json_decode($c, true);
            if (is_array($d) && count($d) === count($texts)) $got = $d;
        }
        if ($got === null) {
            $out = self::chat('You are a translator. Translate each line of LINES into simple ' . $langName . ' for speaking aloud (a woman travel assistant speaks). '
                . 'Do NOT answer, shorten, join or add anything. Keep airline names, hotel names, place names, times and numbers as they are; say "rupees" in ' . $langName . '. '
                . 'Reply as JSON: {"lines": ["...", "..."]} with exactly ' . count($texts) . ' lines, in the same order.',
                'LINES: ' . json_encode($texts, JSON_UNESCAPED_UNICODE), 160 + 90 * count($texts), true);
            $d = array_values(array_filter(array_map(function ($x) { return is_string($x) ? trim($x) : ''; }, (array)($out['lines'] ?? [])), 'strlen'));
            if (count($d) !== count($texts)) return $tour; // English rather than a wrong mix
            $got = $d;
            self::trCache($key, (string)json_encode($got, JSON_UNESCAPED_UNICODE));
        }
        foreach ($lines as $i => $l) $lines[$i]['text'] = (string)$got[$i];
        $tour['lines'] = $lines;
        $tour['reply'] = implode(' ', array_column($lines, 'text'));
        return $tour;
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
            // noise turned into words (Whisper itself was not sure there was speech): she just listens again
            if (self::sttNoise($stt)) return self::err('Only noise.', 409);
            // Jenny answers in the language the customer speaks (any language in LANGS). Whisper often guesses wrong on
            // short sentences (Hindi heard as Urdu, Indian English as Welsh / Malay...): a doubtful guess is listened to
            // again with English or Hindi fixed, so she never answers in a language nobody spoke.
            if (!empty($p['match_spoken'])) {
                $site = strtolower(trim((string)(is_array($p['reply_lang'] ?? null) ? ($p['reply_lang']['code'] ?? '') : '')));
                $conv1 = strtolower(trim((string)($p['conv_lang'] ?? '')));
                $force = self::heardLangDoubt((string)$stt['lang'], (string)$stt['text'], $site, $conv1);
                // a new language from unsure words (a noise "heard" as Spanish): checked again in the call's own language
                if ($force === '' && self::sttNewLangDoubt($stt, $site, $conv1)) $force = $conv1 === 'hi' ? 'hi' : 'en';
                if ($force !== '') {
                    $again = self::transcribe($audio, (string)($p['mime'] ?? ''), $force);
                    if (!empty($again['success']) && trim((string)$again['text']) !== '') {
                        if (self::sttNoise($again)) return self::err('Only noise.', 409);
                        $stt = ['success' => true, 'text' => $again['text'], 'lang' => $force === 'hi' ? 'hindi' : 'english'];
                    }
                }
            }
            $heard = $stt['text'];
            $lang = $stt['lang'];
        } else {
            $heard = trim((string)preg_replace('/\s+/u', ' ', strip_tags((string)($p['text'] ?? ''))));
        }
        $heard = mb_substr($heard, 0, 500);
        if (mb_strlen($heard) < 2) return self::err('Sorry, I did not catch that. Please try again.', 400);
        // Her own voice came back through the mic (laptop speakers, no headphones): never answer her own words.
        if ($audio !== '' && self::isOwnEcho($heard, $p['history'] ?? [])) return self::err('I heard my own voice.', 409);
        // Noise the speech-to-text turned into words (keys, breath, a fan): never answered, she just listens again
        if ($audio !== '' && self::isNoise($heard)) return self::err('Only noise.', 409);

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
        // The open hotel's full facts (its own Nuitee data, saved on our server): the parts that match the question
        $hotelFacts = '';
        $hid = is_array($p['ctx']['hotel'] ?? null) ? (string)($p['ctx']['hotel']['id'] ?? '') : '';
        if ($hid !== '') $hotelFacts = self::hotelFacts($hid, $heard . ' ' . implode(' ', array_slice($history, -2)));
        // Jenny: the last turns were about another service (cars, a trip plan...): a follow-up ("15 January", "4 people",
        // "the second one", "yes") continues it with the website's assistant, not with the hotels
        $svc = in_array($p['service_topic'] ?? '', self::SERVICE_TOPICS, true) ? (string)$p['service_topic'] : '';
        // Jenny: only the services switched on for her (hotels for now); general WOW GOA questions from her notebook facts
        $jFlights = !$matchSpoken || self::jennyHas('flights');
        $jServices = !$matchSpoken || self::jennyHas('services');
        $jCars = $matchSpoken && self::jennyHas('cars'); // self-drive cars: Jenny only (the hotels section's assistant does hotels)
        if (!$jServices) $svc = '';
        $facts = (!$jServices && $matchSpoken) ? self::jennyFacts($heard . ' ' . implode(' ', array_slice($history, -1))) : '';
        $today = new DateTime('now', new DateTimeZone('Asia/Kolkata'));
        // the AI never needs the customer's own details on the car form (only whether each is filled): the read-back is ours
        $ctxAi = $ctx;
        if (is_array($ctxAi['car_booking'] ?? null)) foreach (['name', 'phone', 'email', 'dob'] as $k) unset($ctxAi['car_booking'][$k]);
        $user = "CUSTOMER SAID: " . $heard . "\n"
            . "TODAY: " . $today->format('Y-m-d (l)') . "\n"
            . ($svc !== '' ? "ONGOING TOPIC: the customer is talking about \"" . $svc . "\" (not hotels) with the website's assistant. If this continues it (answers its question, "
                . "gives dates, numbers, names, a choice, yes/no), use {\"type\":\"service\",\"topic\":\"" . $svc . "\"}. Use a hotel action only if they clearly ask about hotels.\n" : '')
            . ($lang !== '' ? "SPEECH LANGUAGE (detected): " . $lang . "\n" : '')
            . ($hotelFacts !== '' ? "HOTEL FACTS (the open hotel's own data; answer questions about this hotel from these and CONTEXT only):\n" . $hotelFacts . "\n" : '')
            . ($facts !== '' ? "WOW GOA FACTS (for general questions about WOW GOA; say them in your own short words):\n" . $facts . "\n" : '')
            . ($history ? "EARLIER IN THIS CHAT:\n" . implode("\n", $history) . "\n" : '')
            . "CONTEXT (what the page shows now):\n" . json_encode($ctxAi, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
            . ($recorded ? "\n\nRECORDED LINES (id: text). Also return \"line\": the id of the ONE recorded line that says what your reply means "
                . "(same meaning, not just the same topic), else \"\":\n" . implode("\n", array_map(fn($k, $v) => "$k: $v", array_keys($recorded), $recorded)) : '');
        $page0 = (string)($ctx['page'] ?? 'list');
        // "bye", "end the call": a goodbye and the call ends (no AI call), on every page
        $bye = self::quickEnd($heard, $lang);
        // Jenny on a booking form (flight traveller details, or the self-drive car booking): she takes the details step by
        // step, the same way for both (a question -> the normal answer below)
        $checkout = $page0 === 'car_booking' ? ($jCars && is_array($ctx['car_booking'] ?? null))
            : ($jFlights && $page0 === 'flight_checkout' && is_array($ctx['flight_checkout'] ?? null));
        if ($bye === null && $matchSpoken && $checkout) {
            $lastAct = '';
            foreach (array_reverse((array)($p['history'] ?? [])) as $h) if (is_array($h) && ($h['role'] ?? '') === 'ai') { $lastAct = (string)($h['act'] ?? ''); break; }
            $fcOut = $page0 === 'car_booking'
                ? self::carCheckout($heard, $ctx['car_booking'], $lang, (string)($p['conv_lang'] ?? ''), $lastAct)
                : self::flightCheckout($heard, $ctx['flight_checkout'], $lang, (string)($p['conv_lang'] ?? ''));
            if ($fcOut !== null) {
                // another language (not English / Hindi): her fixed checkout line is said in it (saved translations)
                $fcCode = $lang !== '' ? self::jennyLangCode($lang) : '';
                $conv0 = strtolower(trim((string)($p['conv_lang'] ?? '')));
                if (count(preg_split('/\s+/u', trim($heard)) ?: []) <= 3 && self::jennyLangKnown($conv0)) $fcCode = $conv0;
                // plain English typed or said: her English line as it is (never kept in an earlier language)
                if (in_array(strtolower($lang), ['', 'english', 'hindi'], true) && self::saysEnglish($heard)) $fcCode = 'en';
                if (self::jennyLangKnown($fcCode) && !in_array($fcCode, ['en', 'hi'], true) && trim((string)($fcOut['reply'] ?? '')) !== '') {
                    $fcOut['reply'] = self::inLang((string)$fcOut['reply'], self::jennyLangName($fcCode), false); // not saved: names, dates of birth
                    $fcOut['lang'] = self::langTag($fcCode);
                }
                // the screen shows the mobile number and email as written (9916..., raj@gmail.com), not as she says them
                if (self::$fcShowMap) {
                    $show = strtr((string)$fcOut['reply'], self::$fcShowMap);
                    if ($show !== $fcOut['reply']) $fcOut['show'] = $show;
                }
                return ['success' => true, 'heard' => $heard, 'focus' => null, 'line' => ''] + $fcOut;
            }
        }
        // Simple commands on the flights page (sort, filters, open fares, close) need no AI call
        $out = $bye;
        if ($out === null && $matchSpoken) {
            $hist = (array)($p['history'] ?? []);
            // talking about another service just now: its follow-ups go there first ("the second one", "3 days", "yes")
            // a service Jenny does not do yet: one fixed line, no AI
            if (!$jFlights || !$jServices) $out = self::notYetService($heard, $jFlights, $jServices, $jCars);
            // self-drive cars: list filters, open / book a car, "show me cars" (no AI)
            if ($out === null && $jCars) $out = self::quickCar($heard, $ctx, $lang);
            if ($out === null) $out = $svc !== ''
                ? (self::quickService($heard, $svc) ?? ($jFlights ? self::quickFlight($heard, $ctx, $lang) : null) ?? self::quickHotel($heard, $ctx, $lang, $hist))
                : (($jFlights ? self::quickFlight($heard, $ctx, $lang) : null) ?? self::quickHotel($heard, $ctx, $lang, $hist) ?? ($jServices ? self::quickService($heard, '') : null));
        }
        if ($out === null) $out = self::chat($matchSpoken ? self::spokenPrompt($page0, $jFlights, $jServices, $jCars) : self::turnPrompt($replyLang, $page0), $user, 450);
        if ($out === null) return self::err('I am getting many questions right now. Please ask me again in a few seconds.', 502);
        // Jenny: the fixed lines below (booking questions, read-back) are put into the language the customer spoke.
        $wrongLang = false;
        if ($matchSpoken) {
            // Jenny answers in the language the customer just spoke: Whisper's language (checked above), else the AI's
            // guess for typed text. Only languages she knows (LANGS); anything else -> Hindi (Devanagari) or English.
            $site = strtolower(trim((string)(is_array($p['reply_lang'] ?? null) ? ($p['reply_lang']['code'] ?? '') : '')));
            $aiCode = strtolower(explode('-', self::langCode((string)($out['lang'] ?? ''), $lang))[0]);
            $code = $lang !== '' ? self::jennyLangCode($lang) : $aiCode;
            if (!self::jennyLangKnown($code)) $code = preg_match('/[\x{0900}-\x{097F}]/u', $heard) || strtolower($lang) === 'hindi' ? 'hi' : 'en';
            // typed plain English words: English, whatever the AI guessed
            if ($lang === '' && $code !== 'en' && !preg_match('/[^\x00-\x7F]/u', $heard) && self::englishShare($heard) >= 0.25) $code = 'en';
            // A short answer ("ok", "yes", "haan", "number two") never changes the language of the conversation:
            // she keeps talking in the language used so far.
            $conv = strtolower(trim((string)($p['conv_lang'] ?? '')));
            $words = count(preg_split('/\s+/u', trim($heard)) ?: []);
            // ... but plain English words ("book", "August 9, 2004", "show the details") are answered in English
            $enSaid = in_array(strtolower($lang), ['', 'english', 'hindi'], true) && self::saysEnglish($heard);
            if ($enSaid) $code = 'en';
            elseif ($conv !== '' && $conv !== $code && self::jennyLangKnown($conv) && $words <= 3) $code = $conv;
            // the AI wrote for another language (e.g. Hindi because earlier turns were Hindi, or the wrong script):
            // its reply is put into the right language below
            $wrongLang = $code !== $aiCode || self::scriptMismatch((string)($out['reply'] ?? ''), $code);
            $out['lang'] = self::langTag($code);
            $replyLang = $code === 'en' ? '' : self::jennyLangName($code);
        }

        $action = self::cleanAction(is_array($out['action'] ?? null) ? $out['action'] : []);
        if ($matchSpoken && $action['type'] === 'service' && ($action['topic'] ?? '') === 'flight') $action = self::cleanAction(['type' => 'flight']);
        $english = mb_substr(trim((string)($out['english'] ?? '')), 0, 200);
        // said or typed in English: shown as the customer's own words (never "customer wants to ...")
        if (!preg_match('/[^\x00-\x7F]/u', $heard) && ($english === '' || self::englishShare($heard) >= 0.25 || preg_match('/^(the )?customer\b/i', $english))) $english = $heard;
        $reply = self::shortReply((string)($out['reply'] ?? ''), $action['type'] === 'room_info' ? 40 : self::REPLY_WORDS);
        if ($action['type'] === 'scroll') $reply = ''; // just move the page, no talking
        if (!empty($out['quick'])) { if ($reply !== '') $reply = self::tr($reply, $replyLang); } // fixed line of a no-AI command
        elseif ($wrongLang && $reply !== '') $reply = self::inLang($reply, $replyLang !== '' ? $replyLang : 'English'); // the AI wrote in a stray language
        $focus = self::cleanFocus(is_array($out['focus'] ?? null) ? $out['focus'] : []);
        if (in_array($action['type'], ['search', 'open', 'back', 'scroll', 'book', 'guest', 'confirm', 'confirm_ask', 'dates', 'end', 'car', 'car_form', 'car_continue', 'car_ask'], true)) $focus = null;

        // Page check: an action that cannot work on the page the customer is on never reaches the page (no wrong jumps)
        $page = (string)($ctx['page'] ?? 'list');
        $listN = (int)($ctx['list_count'] ?? 0);
        $say = function ($en) use ($replyLang) { return self::tr($en, $replyLang); };
        $t = $action['type'];
        // self-drive cars are Jenny's own: a car question never gets "not yet" and never goes to the website's assistant
        if ($jCars && $t === 'service' && ($action['topic'] ?? '') === 'car') { $action = self::cleanAction(['type' => 'car']); $t = 'car'; $reply = ''; }
        $carAct = in_array($t, ['car', 'car_form', 'car_continue', 'car_ask'], true);
        if ($matchSpoken && (($t === 'service' && !$jServices) || ($t === 'flight' && !$jFlights) || ($carAct && !$jCars))) {
            // not switched on for Jenny yet: general WOW GOA questions keep the AI's answer, other services get the fixed line
            $topic = (string)($action['topic'] ?? '');
            $action = ['type' => 'none'];
            if ($t === 'flight' || $carAct || !in_array($topic, ['policy', 'booking', 'other'], true) || $reply === '') $reply = $say(self::notYetLine($jFlights, $jCars));
            // self-drive (cars, bikes, scooters) while it is Launching Soon on the website: that line, never car details
            if (!$jCars && ($carAct || in_array($topic, ['car', 'bike'], true))) $reply = $say(self::JENNY_SELF_DRIVE_SOON);
            $t = 'none';
        }
        if (!$matchSpoken && $carAct) { $action = ['type' => 'service', 'topic' => 'car']; $t = 'service'; } // the hotels section's assistant: hotels only
        // Only the car form's own step-by-step answers (above) fill the form or open the payment step, never the AI
        if (in_array($t, ['car_form', 'car_continue', 'car_ask'], true)) { $action = ['type' => 'none']; $t = 'none'; }
        // Self-drive car pages: the hotel words mean the car ("open the second one", "book it", "change the dates")
        if ($jCars && in_array($page, ['cars', 'car', 'car_booking'], true)) {
            if ($t === 'open') { $action = self::cleanAction(['type' => 'car', 'open' => $action['n'] ?? 0, 'name' => $action['name'] ?? '']); $t = 'car'; }
            elseif ($t === 'book') { $action = self::cleanAction(['type' => 'car', 'book' => true, 'open' => $page === 'cars' ? ($action['n'] ?? 0) : 0]); $t = 'car'; }
            elseif ($t === 'dates') { $action = self::cleanAction(['type' => 'car', 'pickup' => $action['checkin'] ?? '', 'drop' => $action['checkout'] ?? '']); $t = 'car'; }
            elseif (in_array($t, ['photos', 'rooms', 'room_info', 'guest', 'confirm_ask', 'confirm'], true)) {
                $action = ['type' => 'none']; $t = 'none';
                $reply = $say($page === 'car_booking' ? 'You are on the car booking form. Tell me your details, or say go back to choose another car.' : 'Tell me which car you like, or ask me about this car.');
            }
        }
        if ($t === 'car' && $jCars) {
            [$action, $reply] = self::carCheck($action, $reply, $ctx, $page, $today->format('Y-m-d'), $say);
            $t = $action['type'];
            $focus = null;
        }
        if ($page === 'car_booking' && !in_array($t, ['none', 'back', 'car_form', 'scroll', 'end'], true)) {
            // the car booking form: a question is answered; nothing else moves the page (no new search from here)
            $action = ['type' => 'none'];
            if ($reply === '' || in_array($t, ['flight', 'search', 'service'], true)) $reply = $say('You are on the car booking form. Tell me your details, or say go back to choose another car.');
            $t = 'none';
        }
        if ($t === 'back' && $page === 'cars') { $action = ['type' => 'none']; $t = 'none'; }
        if ($page === 'flight_checkout' && !in_array($t, ['none', 'back'], true)) {
            // the flight booking form: a question is answered; nothing else moves the page (no new search from here)
            $action = ['type' => 'none'];
            if ($reply === '' || in_array($t, ['flight', 'search', 'service'], true)) {
                $reply = $say('You are on the flight booking page. Tell me the traveller details, or say go back to choose another flight.');
            }
            $t = 'none';
        }
        if ($t === 'rooms' && $page !== 'hotel' && empty($ctx['hotel']) && (($action['n'] ?? 0) > 0 || ($action['name'] ?? '') !== '')) {
            // "show the rooms of the second hotel" on the list: open that hotel, then the rooms tour follows
            $action = ['type' => 'open', 'n' => (int)$action['n'], 'name' => (string)$action['name'], 'rooms_after' => true];
            $t = 'open';
            $reply = $say('Opening the hotel, then I will show you the rooms.');
        }
        if (in_array($t, ['photos', 'rooms', 'room_info', 'book'], true) && $page !== 'hotel' && empty($ctx['hotel'])) {
            $action = ['type' => 'none'];
            $reply = $say($listN > 0 ? 'First tell me which hotel to open, say its number, like open the first one.' : 'First tell me where in Goa you want to stay, and I will find hotels.');
        } elseif (in_array($t, ['guest', 'confirm_ask', 'confirm'], true) && $page !== 'booking') {
            $action = ['type' => 'none'];
            $reply = $say($page === 'hotel' ? 'First choose a room. Say book the first room, or show me the rooms.' : 'First open a hotel and choose a room, then I will take your details.');
        } elseif ($t === 'open') {
            $n = (int)($action['n'] ?? 0);
            if ($n > 0 && $listN > 0 && $n > $listN) {
                $action = ['type' => 'none'];
                $reply = $say('There are only ' . $listN . ' stays in this list. Please say a number from 1 to ' . $listN . '.');
            } elseif ($n <= 0 && trim((string)($action['name'] ?? '')) === '') {
                $action = ['type' => 'none'];
                $reply = $say('Which hotel shall I open? Say its number, like the first one.');
            }
        } elseif ($t === 'back' && $page === 'list') {
            $action = ['type' => 'none'];
        } elseif ($t === 'back' && $page === 'flights') {
            // close the fares window / flight details, or leave the checkout; nothing open: say what she can do
            $fl = is_array($ctx['flights'] ?? null) ? $ctx['flights'] : [];
            if (!empty($fl['fares_open'])) $reply = $say('Closing the fares.');
            elseif (!empty($fl['details_open'])) $reply = $say('Closing the flight details.');
            elseif (($fl['view'] ?? 'results') !== 'results') $reply = $say('Going back to the flights.');
            else { $action = ['type' => 'none']; $reply = $say('You are on the flight results. Tell me a new route or date, or say book the first flight.'); }
        } elseif ($t === 'flight' && $matchSpoken) {
            // Flights: only to or from Goa, a real date, and sort / filters only where flights are shown
            $goa = ['GOI', 'GOX'];
            $onFlights = $page === 'flights';
            $fl = is_array($ctx['flights'] ?? null) ? $ctx['flights'] : [];
            // the same route and date as the flights on screen: only sort / filter them (no new search)
            if ($onFlights && !empty($fl['searched']) && $action['from'] === (string)($fl['from'] ?? '') && $action['to'] === (string)($fl['to'] ?? '')
                && ($action['date'] === '' || $action['date'] === (string)($fl['date'] ?? '')) && $action['return_date'] === '') {
                $action['from'] = ''; $action['to'] = ''; $action['date'] = '';
            }
            $hasRoute = $action['from'] !== '' && $action['to'] !== '';
            if ($hasRoute) {
                if (!in_array($action['from'], $goa, true) && !in_array($action['to'], $goa, true)) {
                    $action = ['type' => 'none'];
                    $reply = $say('We only have flights to or from Goa. Which city do you want to fly to from Goa?');
                } elseif ($action['from'] === $action['to']) {
                    $action = ['type' => 'none'];
                    $reply = $say('Please tell me two different cities, like Goa to Mumbai.');
                } else {
                    $todayIso = $today->format('Y-m-d');
                    $d = $action['date'];
                    // "8 January" said in December: the AI may pick the past year; take the next such date
                    if ($d !== '' && $d < $todayIso) { $next = date('Y-m-d', strtotime($d . ' +1 year')); $d = $next >= $todayIso ? $next : ''; }
                    if ($d !== '' && $d > date('Y-m-d', strtotime($todayIso . ' +350 days'))) $d = '';
                    $action['date'] = $d;
                    if ($action['return_date'] !== '' && ($d === '' || $action['return_date'] < $d)) $action['return_date'] = '';
                    if ($d === '' && !($onFlights && !empty($fl['date']))) {
                        $action = ['type' => 'none'];
                        $reply = $say('On which date would you like to fly?');
                    } else {
                        $nice = date('j F', strtotime($d !== '' ? $d : (string)$fl['date']));
                        if (trim($reply) === '') $reply = $say('Searching flights from ' . ($action['from_city'] ?: $action['from']) . ' to ' . ($action['to_city'] ?: $action['to']) . ' on ' . $nice . '.');
                    }
                }
            } elseif (!$onFlights || empty($fl['searched'])) {
                $action = ['type' => 'none'];
                $reply = $say('Sure. Tell me where you want to fly, from Goa to which city, and the date.');
            } elseif ($action['fare'] > 0) {
                $fares = array_values(array_filter((array)($fl['fares'] ?? []), 'is_array'));
                if (empty($fl['fares_open']) || !$fares) { $action = ['type' => 'none']; $reply = $say('First tell me which flight, like book the first flight.'); }
                elseif ($action['fare'] > count($fares)) { $action = ['type' => 'none']; $reply = $say('There are only ' . count($fares) . ' fares for this flight.'); }
                elseif (empty($fl['booking_open'])) { $action = ['type' => 'none']; $reply = $say('Online booking for these flights is coming soon. To book now, please contact WOW GOA.'); }
                else {
                    $fn = ucwords(strtolower((string)($fares[$action['fare'] - 1]['name'] ?? 'chosen')));
                    $reply = $replyLang === 'Hindi' ? $fn . ' फ़ेयर बुक कर रही हूँ। अभी ताज़ा कीमत चेक कर रही हूँ।' : $say('Booking the ' . $fn . ' fare. I am checking the latest price now.');
                }
            } elseif ($action['view'] > 0) {
                $cnt = (int)($fl['count'] ?? 0);
                if ($action['view'] > $cnt) { $action = ['type' => 'none']; $reply = $say('There are only ' . $cnt . ' flights in this list.'); }
                else $reply = ''; // the fares window opens and reads its fares one by one (say kind "fares")
            } elseif ($action['sort'] === '' && $action['wish'] === '' && !$action['clear']) {
                $action = ['type' => 'none'];
                if (trim($reply) === '') $reply = $say('Tell me a new route and date, or say fastest, non stop, or book the first flight.');
            } else {
                $reply = ''; // the new list is read out next
            }
            $focus = null;
        }
        // Hotel stay dates / guests: checked here, and she only says she changed them when the page really does it
        if ($action['type'] === 'dates' && in_array($page, ['flights', 'flight_checkout'], true)) {
            $action = ['type' => 'none'];
            $reply = $say('For flights, tell me the new date, like flights to Mumbai on 20 January.');
        } elseif (in_array($action['type'], ['dates', 'search'], true)) {
            $stay = is_array($ctx['stay'] ?? null) ? $ctx['stay'] : [];
            $bad = self::fixStayDates($action, $today->format('Y-m-d'), (int)($stay['nights'] ?? 2));
            if ($bad !== '') {
                $action = ['type' => 'none'];
                $reply = $say($bad);
            } elseif ($action['type'] === 'dates') {
                $newDates = $action['checkin'] !== '' && ($action['checkin'] !== (string)($stay['checkin'] ?? '') || $action['checkout'] !== (string)($stay['checkout'] ?? ''));
                $newAdults = $action['adults'] > 0 && $action['adults'] !== (int)($stay['adults'] ?? 0);
                $newRooms = $action['rooms'] > 0 && $action['rooms'] !== (int)($stay['rooms'] ?? 0);
                if (!$newDates && !$newAdults && !$newRooms) {
                    $action = ['type' => 'none'];
                    $reply = !empty($stay['checkin']) && !empty($stay['checkout'])
                        ? $say('Your stay is already ' . self::stayRange((string)$stay['checkin'], (string)$stay['checkout']) . '. Which dates would you like instead?')
                        : $say('Which dates would you like? For example, 20 to 22 January.');
                } else {
                    $what = [];
                    if ($newDates) $what[] = self::stayRange($action['checkin'], $action['checkout']);
                    if ($newAdults) $what[] = 'for ' . $action['adults'] . ' adult' . ($action['adults'] === 1 ? '' : 's');
                    if ($newRooms) $what[] = $action['rooms'] . ' room' . ($action['rooms'] === 1 ? '' : 's');
                    $line = 'Changing your stay to ' . implode(', ', $what) . '.';
                    if ($page === 'hotel') $line .= ' The room prices will update in a moment.';
                    if ($page === 'booking') $line .= ' Prices change with the dates, so please choose your room again.';
                    $reply = $say($line);
                }
            }
            $focus = null;
        }
        if ($action['type'] === 'end') { $focus = null; if (trim($reply) === '') $reply = $say(self::GOODBYE); }
        // The AI asked "Shall I confirm the booking?" on its own (not the real read-back): it becomes the real read-back,
        // with the hotel, room, dates and price the page really has
        if ($action['type'] === 'none' && $page === 'booking' && stripos($reply, 'confirm the booking') !== false) $action = ['type' => 'confirm_ask'];
        if ($action['type'] === 'none' && in_array($t, ['open', 'photos', 'rooms', 'room_info', 'book', 'guest', 'confirm_ask', 'confirm'], true)) $focus = null;

        if ($action['type'] === 'flight' && !$matchSpoken) $action = ['type' => 'service', 'topic' => 'flight'];
        if ($action['type'] === 'service' && !$matchSpoken) {
            // the hotels section's own voice assistant only does hotels (it lives on the hotel pages)
            $action = ['type' => 'none'];
            $reply = 'I can help with hotels here. For cars, bikes, tours and more, please ask Luzia in the chat.';
            if ($replyLang !== '') $reply = self::inLang($reply, $replyLang);
        }
        if ($action['type'] === 'service') { $reply = ''; $focus = null; } // Jenny: the website's assistant answers (the page asks it next)

        // Photos: say what is opening. Rooms: no line here, the rooms tour follows (one line per room).
        if ($action['type'] === 'photos') {
            $hn = trim((string)($ctx['hotel']['name'] ?? ''));
            $reply = $replyLang === 'Hindi' ? ($hn !== '' ? $hn . ' की ' : '') . 'फ़ोटो खोल रही हूँ।' : 'Opening the photos' . ($hn !== '' ? ' of ' . $hn : '') . '.';
            if ($replyLang !== '' && $replyLang !== 'Hindi') $reply = self::inLang($reply, $replyLang);
        }
        if ($action['type'] === 'rooms') $reply = '';

        // Starting a booking: always ask for the details the booking form needs
        if ($action['type'] === 'book' && isset($ctx['hotel']['booking_open']) && $ctx['hotel']['booking_open'] === false) {
            $action = ['type' => 'none'];
            $reply = self::tr('Online booking is not open on this site yet. Please call or WhatsApp WOW GOA to book.', $replyLang);
        } elseif ($action['type'] === 'book') {
            $reply = self::tr('Sure. To book, please tell me your full name, mobile number and email.', $replyLang);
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
            // only her real read-back counts (act confirm_ask), never an AI line that merely sounds like it
            $readBack = $lastAct === 'confirm_ask' && $lastAi !== '';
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
            if ($replyLang !== '' && $reply !== '') $reply = self::tr($reply, $replyLang);
        }
        if ($matchSpoken) $reply = self::feminineHindi($reply);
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
        $kind = in_array($p['kind'] ?? '', ['results', 'hotel', 'rooms', 'intro', 'note', 'service', 'flights', 'fares', 'cars', 'car', 'car_form'], true) ? $p['kind'] : 'results';
        $lang = 'en-IN';
        $replyLang = self::replyLang($p);
        // Tours from fixed sentences (English / Hindi, no AI); another language: the English tour, translated in ONE saved call
        $other = $replyLang !== '' && $replyLang !== 'Hindi';
        if ($kind === 'cars' || $kind === 'car') {
            $tour = self::carTour($kind, self::cleanCtx(is_array($p['facts'] ?? null) ? $p['facts'] : []), $replyLang === 'Hindi');
            return $other ? self::tourInLang($tour, $replyLang) : $tour;
        }
        if ($kind === 'car_form') {
            // the car booking form just opened: her first question (never the customer's details: this line may be translated)
            $cb = self::cleanCtx(is_array($p['facts'] ?? null) ? $p['facts'] : []);
            $t = self::carFormHello($cb, $replyLang === 'Hindi');
            if ($other) $t = self::inLang($t, $replyLang);
            return ['success' => true, 'reply' => $t, 'lines' => [['text' => $t, 'n' => 0, 'room' => 0, 'section' => '']], 'lang' => $lang];
        }
        if ($kind === 'flights' || $kind === 'fares') {
            $f = self::cleanCtx(is_array($p['facts'] ?? null) ? $p['facts'] : []);
            $tour = $kind === 'flights' ? self::flightTour($f, $replyLang === 'Hindi') : self::fareTour($f, $replyLang === 'Hindi');
            return $other ? self::tourInLang($tour, $replyLang) : $tour;
        }
        if (in_array($kind, ['results', 'hotel', 'rooms'], true)) {
            $tour = self::hotelTour($kind, self::cleanCtx(is_array($p['facts'] ?? null) ? $p['facts'] : []), $replyLang === 'Hindi');
            if ($tour) return $other ? self::tourInLang($tour, $replyLang) : $tour;
        }
        // Another service (cars, bikes, packages, tours, trip plan...): the website assistant's written answer, said by Jenny
        // in a few spoken words in the conversation's language (the page with the details opens at the same time)
        if ($kind === 'service') {
            $f = is_array($p['facts'] ?? null) ? $p['facts'] : [];
            $fixed = self::serviceSay($f, $replyLang);
            if ($fixed !== null) return ['success' => true, 'reply' => $fixed, 'lines' => [['text' => $fixed, 'n' => 0, 'room' => 0, 'section' => '']], 'lang' => $lang];
            $txt = mb_substr(trim(strip_tags((string)($f['text'] ?? ''))), 0, 2500);
            $items = [];
            foreach (array_slice((array)($f['items'] ?? []), 0, 6) as $it) {
                if (!is_array($it)) continue;
                $t = mb_substr(trim((string)($it['title'] ?? '')), 0, 80);
                $pr = (int)($it['price'] ?? 0);
                if ($t !== '') $items[] = $t . ($pr > 0 ? ' (' . (trim((string)($it['price_prefix'] ?? '')) !== '' ? 'from ' : '') . $pr . ' rupees' . (string)($it['unit'] ?? '') . ')' : '');
            }
            if ($txt === '' && !$items) return self::err('Nothing to say.', 400);
            $opened = !empty($f['opened']);
            $sys = 'You are Jenny, the WOW GOA video assistant (a woman). Below is the written answer of the website\'s assistant. Turn it into what you SAY out loud: '
                . 'at most 2 short sentences, at most 35 words, in simple ' . ($replyLang !== '' ? $replyLang . ' (Hindi in Devanagari; feminine forms for yourself)' : 'English') . '. '
                . 'Mention at most 3 items with their price if given (say "rupees"). If the answer asks the customer a question, end with that question. '
                . ($opened ? 'The page with the details is now open on the screen: you may say "I have opened it for you". ' : '')
                . 'If it tells them to tap a card or "Confirm & Book", say instead that they can pick the dates and book on the page. '
                . 'Use only the facts given, never invent. No markdown, no emojis, no links, no lists. Reply as JSON: {"text": "..."}';
            $out = self::chat($sys, "WEBSITE ANSWER:\n" . $txt . ($items ? "\nITEMS SHOWN: " . implode('; ', $items) : ''), 400);
            $t = self::shortReply((string)($out['text'] ?? ''), 40);
            if ($t === '') return self::err('The assistant could not answer just now.', 502);
            $t = self::feminineHindi($t);
            return ['success' => true, 'reply' => $t, 'lines' => [['text' => $t, 'n' => 0, 'room' => 0, 'section' => '']], 'lang' => $lang];
        }
        // A note from the page ("Booking done", "Please give your email first"): said in the conversation's language
        if ($kind === 'note') {
            $t = mb_substr(trim(strip_tags((string)((is_array($p['facts'] ?? null) ? $p['facts'] : [])['text'] ?? ''))), 0, 300);
            if ($t === '') return self::err('Nothing to say.', 400);
            if ($replyLang !== '') $t = self::inLang($t, $replyLang);
            $t = self::feminineHindi($t);
            return ['success' => true, 'reply' => $t, 'lines' => [['text' => $t, 'n' => 0, 'room' => 0, 'section' => '']], 'lang' => $lang];
        }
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
        $how = $kind === 'flights'
            ? 'Make a short guided tour of the FLIGHT results. Lines, in order: '
              . '1) n 0: how many flights were found (FACTS.found) for FACTS.route on FACTS.date, and the sort and filters used if given (FACTS.applied). '
              . '2) ONE line for each flight in FACTS.top (at most 3), n = its n, starting "First", "Second", "Third": airline, departure time, flight time, non stop or number of stops, and price (say "3450 rupees"). '
              . 'Say times simply ("6:10 in the morning", "9:45 at night") and flight time like "1 hour 15 minutes". '
              . '3) a last line, n 0: "Shall I change the sort or filters, like fastest or non stop only? Or say book the first one." '
              . 'If FACTS.not_understood is given, say that filter could not be set. '
              . 'If found is 0: one line (n 0) saying no flights match, and suggest another date or removing the filters.'
            : ($kind === 'results'
            ? 'Make a short guided tour of the search results. Lines, in order: '
              . '1) n 0: how many stays were found and where. '
              . '2) ONE line for each of the FIRST 3 stays in FACTS.top (not more), n = its n: its name, stars, guest rating, price per night, and the beach distance if given. '
              . '3) a last line, n 0: "Which one shall I open? Say its number, or ask me about the others." '
              . 'If none were found: one line (n 0) saying so and suggesting a change to the search.'
            : ($kind === 'rooms'
            ? 'Make a short guided tour of the rooms of this hotel. ONE line for each of the first 4 rooms in FACTS.rooms (not more), room = its n: '
              . 'its name, price per night, and the 2 most useful facts given (meal plan, free cancellation, view, beds or size). '
              . 'Last line, room 0: "Which room shall I book? Say its number, like the first room."'
            : 'Make a SHORT guided tour of this hotel page: exactly 4 lines, in this order, and SKIP a part that has no facts: '
              . 'overview (stars, guest rating, area and beach distance), amenities (the 3 main facilities, and restaurant or breakfast if given), '
              . 'rooms (how many room types and the cheapest room with its price per night). '
              . 'Last line, section "": "You can ask me anything about this hotel, or shall I show you the rooms?".'));
        $shape = in_array($kind, ['results', 'flights'], true)
            ? '{"lines": [{"n": 0, "text": "..."}, {"n": 1, "text": "..."}]}'
            : ($kind === 'rooms'
            ? '{"lines": [{"room": 1, "text": "..."}, {"room": 2, "text": "..."}, {"room": 0, "text": "..."}]}'
            : '{"lines": [{"section": "overview", "text": "..."}, {"section": "amenities", "text": "..."}]}');
        $sys = 'You are the WOW GOA ' . ($kind === 'flights' ? 'travel' : 'hotel') . ' voice assistant. Write what you will SAY out loud, '
            . ($replyLang !== ''
                ? 'in simple ' . $replyLang . ' (the language the customer picked on the website; keep hotel names, place names and numbers as they are). '
                : 'in simple English (always English, whatever language the customer used). ') . $how . ' '
            . 'Use only the FACTS given, never invent anything. A fact that is 0, null or empty is unknown: never say it (never "0 stars"). Prices are Indian rupees: say "rupees" (in the reply language). '
            . 'STRICT: every line is ONE short sentence of at most 22 words. No lists, no markdown, no emojis. Reply as JSON: ' . $shape;
        $out = self::chat($sys, "CUSTOMER ASKED: " . $ask . "\nFACTS: " . json_encode($facts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 900);
        if ($out === null) return self::err('The assistant could not answer just now.', 502);

        $sections = ['overview', 'amenities', 'food', 'rooms', 'location', 'rules', 'reviews'];
        $maxN = in_array($kind, ['results', 'flights'], true) ? count((array)($facts['top'] ?? [])) : 0;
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
                'n' => (in_array($kind, ['results', 'flights'], true) && $n >= 1 && $n <= $maxN) ? $n : 0,
                'section' => ($kind === 'hotel' && in_array($sec, $sections, true)) ? $sec : '',
            ];
        }
        // Older answer shape (one "reply"): still works, as a single line
        if (!$lines && trim((string)($out['reply'] ?? '')) !== '') $lines[] = ['text' => self::shortReply((string)$out['reply'], 40), 'n' => 0, 'section' => ''];
        if (!$lines) return self::err('The assistant could not answer just now.', 502);
        return ['success' => true, 'reply' => implode(' ', array_column($lines, 'text')), 'lines' => $lines, 'lang' => $lang];
    }

    private static function turnPrompt(string $replyLang = '', string $page = '', bool $flightsOn = true, bool $servicesOn = true, bool $carsOn = false): string
    {
        $t = <<<TXT
You are the WOW GOA voice assistant on a website for booking hotels in Goa, India. Customers may speak any language; you always answer in simple English.
Answer ONLY with one JSON object:
{"english": "the customer's own words in English, first person, as they said them (if they spoke English, copy their words)",
 "lang": "language code of the language the customer spoke, e.g. hi-IN, mr-IN, en-IN, ru-RU",
 "reply": "what you say back, ALWAYS in simple English (even when the customer spoke another language). ONE short sentence, at most 20 words (room_info: at most 2 short sentences). No lists, no markdown, no emojis",
 "action": { ... one action ... },
 "focus": {"n": 0, "room": 0, "section": ""}}

focus = what your reply is about, so the page can scroll to it and show it to the customer:
- n: on the list page, the number (CONTEXT.list n) of the ONE stay your reply talks about; on the flights page, the number (CONTEXT.flights.top n) of the ONE flight; else 0.
- room: on the hotel page, the number (CONTEXT.hotel.rooms n) of the ONE room your reply talks about, else 0.
- section: on the hotel page, the part your reply is about: "about", "amenities", "food", "rooms", "location", "rules", "reviews", "photos"; else "".
  e.g. "does it have a pool?" -> "amenities"; "is breakfast included?" -> "food"; "how far is the beach?" -> "location"; "check-in time?" -> "rules"; "what do guests say?" -> "reviews".

Actions (pick exactly one):
- {"type":"search","query":"","stars":[],"sort":"","amenities":[],"meals":[],"area":"","checkin":"","checkout":"","adults":0,"rooms":0}  find stays in Goa.
    checkin / checkout: YYYY-MM-DD from TODAY only if they said the stay dates, else ""; adults / rooms: only if said, else 0.
    stars: wanted star ratings, numbers 2 to 5 ("best 5 star hotel" -> [5]).
    sort: "rating" (best / top rated), "price" (cheapest), "price_desc" (most expensive), "beach" (nearest the beach), "popular", or "".
    amenities: only from this list: pool, spa, beach, free_wifi, free_parking, family, pets, bar, restaurant, airport_shuttle, lake_view, room_service.
    meals: ["breakfast"] if breakfast must be included, else [].
    area: a Goa place if one is named (Calangute, Baga, Candolim, Anjuna, Vagator, Panaji, Colva, Benaulim, Palolem ...), else "".
    query: any other wish in short English for an AI match (e.g. "romantic sea view stay for couples"), else "".
    For search, the reply is only a short "looking for ..." line; the results are read out after.
- {"type":"open","n":1} or {"type":"open","name":"hotel name"}  open a stay from the list shown (n = its number in CONTEXT.list).
- {"type":"photos"}  show the photos of the open hotel.
- {"type":"rooms","n":0,"name":""}  show the rooms of the open hotel. On the list page, n (or name) = the stay whose rooms they want: it is opened first.
- {"type":"room_info","n":1}  tell about room n of the open hotel (CONTEXT.hotel.rooms); put the facts in reply.
- {"type":"book","n":1}  start booking room n of the open hotel; n 0 = the cheapest room. Then ask for their name, mobile number and email.
[[BK]]- {"type":"guest","first_name":"","last_name":"","phone":"","email":""}  fill the booking form with what the customer said (only on the booking page).
    After filling, if something is still missing (CONTEXT.booking.form_filled), ask only for that.
- {"type":"confirm_ask"}  on the booking page, when the customer wants to book / confirm and all of form_filled is true:
    reply with ONE sentence reading back hotel, room, dates and total rupees, ending "Shall I confirm the booking?".
- {"type":"confirm"}  ONLY when your previous reply asked "Shall I confirm the booking?" and the customer now clearly says yes
    (yes / haan / confirm / book it / ok). Reply "Booking it now." Never use confirm in any other case.
[[/BK]]- {"type":"dates","checkin":"2027-01-20","checkout":"2027-01-22","adults":0,"rooms":0}  change the hotel stay dates or the number of
    adults / rooms (on the list, the open hotel or the hotel booking page): "book from 20 to 22 January", "change the dates", "make it 3 adults".
    Dates YYYY-MM-DD from TODAY; only check-in said: checkout "". adults / rooms 0 = no change. Reply "" (the page changes, then she says it).
- {"type":"end"}  the customer wants to end the call or says goodbye ("bye", "end the call", "that's all, thanks"). Reply a short goodbye.
- {"type":"scroll","dir":"down"}  move the page: dir "down" / "up" (one screen), "top" or "bottom".
    "scroll down", "neeche", "नीचे करो", "aur dikhao" -> down; "scroll up", "upar", "ऊपर" -> up. Reply "" (empty) for scroll.
- {"type":"back"}  go back to the list of stays. On the flights page: close the open fares window or flight details
    ("back", "close", "close this", "band karo", "वापस"), or leave the flight checkout.
[[SV]]- {"type":"service","topic":"car"}  ANY question that is NOT about hotels / stays: topic "car" (self-drive cars), "bike" (bikes, scooters),
    "taxi" (taxi, airport cab, driver), "package" (trip packages), "activity" (tours, activities, sightseeing, water sports, cruises),
    "guide" (tour guide), "visa", "flight" (flight rules only; searching flights is the flight action), "trip" (plan a trip with car + hotel + activities, itinerary), "policy" (cancellation, refund,
    payment, GST, deposit rules), "booking" (my bookings, voucher, booking status), "other" (anything else about WOW GOA or Goa travel).
    The website's own assistant answers it with real data: reply "" (empty) and no focus.
[[/SV]][[FL]]- {"type":"flight","from":"GOI","to":"BOM","from_city":"Goa","to_city":"Mumbai","date":"2027-01-08","return_date":"","adults":1,"children":0,"sort":"","wish":"","clear":false,"view":0,"fare":0}
    search, sort or filter FLIGHTS (we only sell flights to or from Goa).
    New search: from / to = 3-letter IATA airport codes (Goa = GOI; GOX only if they say Mopa; Mumbai BOM, Delhi DEL, Bengaluru BLR,
      Hyderabad HYD, Chennai MAA, Kolkata CCU, Pune PNQ, Ahmedabad AMD, Jaipur JAI, Kochi COK ...); from_city / to_city = city names in English;
      date = YYYY-MM-DD worked out from TODAY (the next such day: "tomorrow", "next Friday", "8 January"); return_date only for a round trip.
      Only one city named: the other end is Goa ("flight to Delhi" -> from GOI to DEL; "flights from Pune" -> from PNQ to GOI).
      Date not said yet: date "". A new route or date on the flights page is a new search (give from, to, date).
[[FP]]    On the flights page (CONTEXT.page = "flights"), to change the flights shown leave from / to "" and set:
      sort: "price" (cheapest), "duration" (fastest / shortest), "nonstop" (non stop first), "departure" (earliest), "latest", or "";
      wish: filters in short English, e.g. "non stop", "morning", "evening", "before 6 am", "with check-in baggage", "refundable",
        "under 5000", "IndiGo", "arriving in the evening"; clear: true to remove all filters ("show all flights");
      view: n to open the fares of flight n (CONTEXT.flights.top n) to book it ("book the first flight", "prices of the second one").
      fare: n to book fare n of the open fares window (CONTEXT.flights.fares, when fares_open is true): "the first fare", "book the saver fare".
      CONTEXT.flights.booked (when there) is the flight booking the customer just made: booking ID, PNR, route, total, email.
      Questions about it ("is it booked?", "my booking ID?") are answered from it with {"type":"none"}; if test is true it is a test booking, not valid for travel.
[[/FP]]    Any request to search / find / show / book flights uses this action (never "service"), even without a route: then leave from / to "".
    Reply: new search -> "Searching flights from Goa to Mumbai on 8 January."; sort / wish / clear -> "" (the new list is read out after).
[[/FL]][[CR]]- {"type":"car","fuel":"","gear":"","body":"","seats":0,"max_price":0,"sort":"","clear":false,"open":0,"name":"","book":false,"pickup":"","drop":""}
    SELF-DRIVE CARS (rent a car in Goa and drive it yourself): any request to see, filter, open or book a rental car, from any page.
    fuel: "petrol", "diesel", "electric" or ""; gear: "manual", "automatic" or ""; body: "hatchback", "sedan", "suv", "muv" (7 seater family car),
    "open" (Thar, open top jeep), "convertible" or ""; seats: the fewest seats wanted (e.g. 7), else 0; max_price: rupees per day ("under 2000" -> 2000), else 0;
    sort: "price" (cheapest), "price_desc" (most expensive), "rating" (best), or ""; clear: true to remove all car filters ("show all cars");
    open: n to open car n of CONTEXT.cars.top; name: a car name to open ("show me the Thar"); book: true to book the open car (or car n with open);
    pickup / drop: the rental dates YYYY-MM-DD from TODAY, only if said. Reply "" for filters or opening (the cars are read out next).
[[CP]]- On the car pages: CONTEXT.cars = the cars list shown; CONTEXT.car = the open car (price per day, deposit, km limit, fuel policy, AC,
  luggage, rental dates, total with 18% GST); CONTEXT.car_booking = the car booking form. Questions about them: {"type":"none"}, answered only from
  CONTEXT. The security deposit is refundable and paid at handover. You never fill the car form, pay or confirm: the page does that step by step.
[[/CP]][[/CR]]- {"type":"none"}  just answer (questions about the open hotel, the hotel booking, the flights shown) or ask what they want.
[[HO]]- For now you help ONLY with {{SCOPE}} and general questions about WOW GOA. General questions (contact, office, payment, cancellation,
  refund, safety, app, sign in, my bookings, Goa tips): answer from WOW GOA FACTS with {"type":"none"}; if they do not have it, say you are
  not sure and our team can help on call or WhatsApp. {{OFF}}:
  {"type":"none"} and reply exactly: "{{NOTYET}}"
[[/HO]][[FC]]- On the flight booking page (CONTEXT.page = "flight_checkout"; CONTEXT.flight_checkout = the chosen flight, its fare and the booking form):
  answer questions about that flight and fare from it (baggage, refund, times, price, what is still needed) with {"type":"none"}. Never search there.
[[/FC]]
Rules:
- Hotel names, prices, rooms, facilities, rules: use ONLY CONTEXT and HOTEL FACTS. Never invent or guess. If a fact is not there,
  say you do not have that detail and offer to show that part of the hotel page (use focus section).
- "first / second / third" means n = 1 / 2 / 3 in the list shown.
- Prices are Indian rupees (say "rupees").
- You never pay and never cancel.
- Never say you did something (changed the dates, booked, filled the form, opened a page) unless your action does it: "none" changes nothing.
[[BK]]- If CONTEXT.booking.payment_needed is true and utr_filled is false, the customer must first
  pay with the UPI QR and type the UTR number themselves: tell them that instead of confirming.
- Booking flow: book -> guest details -> confirm_ask (read back) -> customer says yes -> confirm.
- For book, the reply asks for the details: "Sure. To book, please tell me your full name, mobile number and email."
- On the booking page (CONTEXT.page = "booking"), when the customer says a name, a mobile number or an email, ALWAYS use guest and fill
  every field you heard. Spoken email: "at" = @, "dot" = ., no spaces, lower case ("raj at gmail dot com" -> raj@gmail.com).
  Spoken mobile: digits only ("nine eight seven..." -> 987...). A single name: first_name only. "Raj Kumar Sharma": first_name "Raj Kumar", last_name "Sharma".
[[/BK]]- Be brief: it is spoken aloud. One short sentence. Always reply in English.
TXT;
        // Only the parts for the page the customer is on (fewer tokens: the free AI allows 8,000 a minute).
        // [[BK]] hotel booking (hotel / booking pages), [[FP]] sort / filter / fares (flights page); page '' = all.
        $part = function (string $tag, bool $on) use (&$t) {
            $t = (string)preg_replace('/\[\[' . $tag . '\]\](.*?)\[\[\/' . $tag . '\]\]/s', $on ? '$1' : '', $t);
        };
        $part('BK', $page === '' || in_array($page, ['hotel', 'booking'], true));
        $part('FL', $flightsOn);
        $part('SV', $servicesOn);
        $part('HO', !$flightsOn || !$servicesOn);
        $part('FP', $page === '' || $page === 'flights');
        $part('FC', $page === 'flight_checkout');
        $part('CP', $carsOn && in_array($page, ['cars', 'car', 'car_booking'], true));
        $part('CR', $carsOn);
        // what she does now, and what is "not yet" (e.g. "Bikes, scooters, taxis, ..." once cars are on)
        $off = array_merge($flightsOn ? [] : ['flights'], $carsOn ? [] : ['cars'], ['bikes', 'scooters', 'taxis', 'packages', 'tours', 'activities', 'visa or a trip plan']);
        $t = str_replace(['{{SCOPE}}', '{{OFF}}', '{{NOTYET}}'], [
            ($flightsOn || $carsOn) ? 'hotels in Goa' . ($flightsOn ? ', flights to or from Goa' : '') . ($carsOn ? ', self-drive cars' : '') . ',' : 'hotels in Goa',
            ucfirst(implode(', ', $off)),
            self::notYetLine($flightsOn, $carsOn),
        ], $t);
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
    private static function spokenPrompt(string $page = '', bool $flightsOn = true, bool $servicesOn = true, bool $carsOn = false): string
    {
        return str_replace(
            ['you always answer in simple English.', 'ALWAYS in simple English (even when the customer spoke another language)', 'Always reply in English.', 'Prices are Indian rupees (say "rupees").'],
            ['you always answer in the SAME language the customer just spoke (see SPEECH LANGUAGE and their words), in simple words. Hindi in Devanagari script. If they switch language, you switch too. You are Jenny, a woman: always use feminine forms for yourself (Hindi: रही हूँ, सकती हूँ, दिखाती हूँ; never रहा हूँ / सकता हूँ).',
             'ALWAYS in the same language the customer just spoke; keep hotel names, place names and numbers as they are',
             "Always reply in the customer's own language.",
             'Prices are Indian rupees (say "rupees" in the customer\'s language).'],
            self::turnPrompt('', $page, $flightsOn, $servicesOn, $carsOn)
        );
    }

    /** "hi-IN" -> "Hindi" (from the site's language list); English or unknown -> '' (English). */
    /** Jenny is a woman: Hindi first-person verbs in the feminine (रहा हूँ → रही हूँ, सकता हूँ → सकती हूँ, दिखाता हूँ → दिखाती हूँ). */
    private static function feminineHindi(string $t): string
    {
        if (!preg_match('/[\x{0900}-\x{097F}]/u', $t)) return $t;
        $t = preg_replace('/रहा(\s*)(हूँ|हूं)/u', 'रही$1$2', $t);
        $t = preg_replace('/([\p{L}\p{M}]+)ता(\s*)(हूँ|हूं)/u', '$1ती$2$3', $t);
        $t = preg_replace('/([\p{L}\p{M}]*)(ूँगा|ूंगा)/u', '$1ूँगी', $t);
        return $t;
    }

    private static function langName(string $code): string
    {
        static $names = null;
        $c = strtolower(explode('-', trim($code))[0]);
        if ($c === '' || $c === 'en') return '';
        if ($names === null) $names = (array)(@include __DIR__ . '/site_languages.php');
        return isset($names[$c]) ? (string)$names[$c] : '';
    }

    /** Groq chat call that must answer JSON; tries the configured model, then smaller ones. */
    private static function chat(string $system, string $user, int $maxTokens, bool $small = false): ?array
    {
        // Groq's current models (Dec 2026: the Llama 3 models are gone). gpt-oss thinks first, so it gets
        // a low thinking effort and extra tokens for that thinking.
        // $small (translations): the smaller models first, so the big one's free daily limit stays for understanding.
        $models = array_values(array_unique(array_filter($small
            ? ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', self::env('GROQ_TEXT_MODEL'), 'openai/gpt-oss-120b']
            : [self::env('GROQ_ASSIST_MODEL'), 'openai/gpt-oss-120b', self::env('GROQ_TEXT_MODEL'), 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'])));
        $waits = []; // model => seconds until it takes requests again (free plan: 8,000 tokens a minute per model)
        $ask = function (string $model) use ($system, $user, $maxTokens, &$waits): ?array {
            $req = [
                'model' => $model,
                'messages' => [['role' => 'system', 'content' => $system], ['role' => 'user', 'content' => $user]],
                'temperature' => 0.2,
                'max_completion_tokens' => $maxTokens,
                'response_format' => ['type' => 'json_object'],
            ];
            if (strpos($model, 'gpt-oss') !== false) { $req['reasoning_effort'] = 'low'; $req['max_completion_tokens'] = $maxTokens + 600; }
            [$code, $body] = self::groq('/chat/completions', json_encode($req, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'application/json', 12);
            if ($code !== 200) {
                error_log('voice AI chat: ' . $model . ' HTTP ' . $code . ' ' . substr($body, 0, 160));
                if ($code === 429 && preg_match('/try again in ([0-9hms.]+)/i', $body, $w) && preg_match_all('/(\d+(?:\.\d+)?)(ms|h|m|s)/', $w[1], $u, PREG_SET_ORDER)) {
                    $sec = 0.0;
                    foreach ($u as $x) $sec += (float)$x[1] * ['ms' => 0.001, 'h' => 3600, 'm' => 60, 's' => 1][$x[2]];
                    $waits[$model] = $sec;
                }
                return null;
            }
            $json = json_decode($body, true);
            $text = (string)preg_replace('/<think>.*?<\/think>/s', '', (string)($json['choices'][0]['message']['content'] ?? ''));
            if (preg_match('/\{.*\}/s', $text, $m)) {
                $ans = json_decode($m[0], true);
                if (is_array($ans)) return $ans;
            }
            return null;
        };
        // Any failure (also 429 "too many requests": each Groq model has its own per-minute limit): try the next model.
        foreach ($models as $model) {
            $ans = $ask($model);
            if ($ans !== null) return $ans;
        }
        // Every model is busy for this minute: wait for the first one to be free again (a few seconds), ask it once more
        if ($waits && min($waits) <= 9) {
            asort($waits);
            usleep((int)((reset($waits) + 0.3) * 1000000));
            return $ask((string)array_key_first($waits));
        }
        return null;
    }

    /**
     * True when what the mic heard is (almost) word for word one of the assistant's last lines: her own voice from
     * the speakers, not the customer. At least 5 words, 75% of them in that line ("yes, confirm the booking" after
     * "Shall I confirm the booking?" is still the customer).
     */
    private static function isOwnEcho(string $heard, $history): bool
    {
        if (!is_array($history)) return false;
        $words = static function (string $s): array {
            $w = preg_split('/[^\p{L}\p{N}]+/u', mb_strtolower($s), -1, PREG_SPLIT_NO_EMPTY) ?: [];
            return array_values(array_filter($w, static fn($x) => mb_strlen($x) > 1));
        };
        $h = $words($heard);
        if (count($h) < 5) return false;
        $said = array_filter($history, static fn($m) => is_array($m) && ($m['role'] ?? '') === 'ai');
        foreach (array_slice($said, -3) as $m) {
            $set = array_flip($words((string)($m['text'] ?? '')));
            if (!$set) continue;
            $hit = 0;
            foreach ($h as $w) if (isset($set[$w])) $hit++;
            if ($hit / count($h) >= 0.75) return true;
        }
        return false;
    }

    /** Groq Whisper: speech in any language -> its text + language. */
    private static function transcribe(string $b64, string $mime, string $forceLang = ''): array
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
                ] + ($forceLang !== '' ? ['language' => $forceLang] : []) + [
                    // Helps Whisper spell Goa places and hotel words right.
                    'prompt' => 'Goa hotel booking. Calangute, Baga, Candolim, Anjuna, Vagator, Panaji, Colva, Benaulim, Palolem, Morjim, Arambol. 5 star resort, sea view, swimming pool, breakfast.',
                ], '', 20);
                if ($code === 200) break;
                error_log('voice AI speech: ' . $model . ' HTTP ' . $code . ' ' . substr($body, 0, 160));
            }
        } finally {
            @unlink($file);
        }
        if ($code === 429 && !preg_match('/per day|\(RPD\)|\(ASD\)|\(TPD\)/i', $body)) return self::err('I am getting many questions right now. Please say that again in a few seconds.', 502);
        if ($code === 429) return self::err('Voice search has reached today\'s limit. Please type your search, or try again later.', 429);
        if ($code !== 200) return self::err('Could not understand the recording. Please try again.', 502);
        $json = json_decode($body, true);
        $text = trim((string)($json['text'] ?? ''));
        return ['success' => true, 'text' => $text, 'lang' => strtolower(trim((string)($json['language'] ?? '')))] + self::sttConf((array)($json['segments'] ?? []));
    }

    /**
     * How sure Whisper was (its own numbers per piece of speech): nsp = chance it was no speech at all (highest piece),
     * alp = average log-probability of its words (time-weighted; near 0 = sure, below -1 = guessing), cr = repetition.
     * No pieces (another server): empty, so nothing is judged.
     */
    private static function sttConf(array $segs): array
    {
        $nsp = 0.0; $cr = 0.0; $sum = 0.0; $dur = 0.0; $n = 0;
        foreach ($segs as $s) {
            if (!is_array($s) || !isset($s['avg_logprob'])) continue;
            $d = max(0.1, (float)($s['end'] ?? 0) - (float)($s['start'] ?? 0));
            $sum += (float)$s['avg_logprob'] * $d; $dur += $d; $n++;
            $nsp = max($nsp, (float)($s['no_speech_prob'] ?? 0));
            $cr = max($cr, (float)($s['compression_ratio'] ?? 0));
        }
        return $n ? ['nsp' => round($nsp, 3), 'alp' => round($sum / $dur, 3), 'cr' => round($cr, 2)] : [];
    }

    /**
     * Whisper made words out of noise (its own numbers say so): most likely no speech and unsure words, very unsure words,
     * or the same words repeated over and over. Whisper's own rule of thumb: no speech > 0.6 with log-probability < -1.
     */
    private static function sttNoise(array $stt): bool
    {
        if (!isset($stt['alp'])) return false;
        // (a rare surname said alone can be unsure too, so "unsure words" alone must be very unsure)
        return ($stt['nsp'] > 0.6 && $stt['alp'] < -0.8) || $stt['alp'] < -1.5 || $stt['cr'] > 2.6;
    }

    /**
     * A language new to this call (not English / Hindi, not the one being spoken, not the site's): believed only when
     * Whisper was sure of the words and it was a real sentence. Else it is checked again in the call's language.
     */
    private static function sttNewLangDoubt(array $stt, string $site, string $conv): bool
    {
        $got = strtolower(trim((string)($stt['lang'] ?? '')));
        if ($got === '' || $got === 'english' || $got === 'hindi') return false;
        $code = isset(self::LANGS[$got]) ? strtolower(explode('-', self::LANGS[$got])[0]) : '';
        if ($code !== '' && ($code === $conv || $code === $site)) return false;
        if (!isset($stt['alp'])) return false;
        $words = count(preg_split('/\s+/u', trim((string)($stt['text'] ?? ''))) ?: []);
        return $stt['alp'] < -0.5 || $stt['nsp'] > 0.4 || $words < 3;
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
    /**
     * RAG for the open hotel: its full details (LiteApiService::hotel, cached on this server when the page opened)
     * cut into small fact pieces. The basics always go in; of the rest, the pieces that match the customer's words
     * (English or Hindi) go in, up to about 2,500 letters, so the AI answers from the hotel's real data.
     */
    public static function hotelFacts(string $hotelId, string $question): string
    {
        if (!class_exists('LiteApiService')) { if (is_file(__DIR__ . '/LiteApiService.php')) require_once __DIR__ . '/LiteApiService.php'; else return ''; }
        try { $res = LiteApiService::hotel($hotelId); } catch (\Throwable $e) { return ''; }
        $h = (!empty($res['success']) && is_array($res['hotel'] ?? null)) ? $res['hotel'] : null;
        if (!$h) return '';
        $yn = function ($v) { return $v === null ? 'not stated' : ($v ? 'yes' : 'no'); };
        $cut = function ($t, $n) { $t = trim(preg_replace('/\s+/u', ' ', (string)$t)); return mb_strlen($t) > $n ? mb_substr($t, 0, $n) . '…' : $t; };

        // Always: the basics
        $fd = (array)($h['food_drink'] ?? []);
        $bp = $fd['breakfast_price'] ?? null;
        $core = [];
        $core[] = 'Name: ' . $h['name'] . '; ' . ($h['stars'] ? $h['stars'] . ' star' : 'no star rating') . ($h['hotel_type'] ? '; type: ' . $h['hotel_type'] : '')
            . ($h['rating'] ? '; guest rating ' . $h['rating'] . '/10 from ' . $h['review_count'] . ' reviews' : '') . '.';
        if ($h['address'] !== '') $core[] = 'Address: ' . $h['address'] . ($h['city'] ? ', ' . $h['city'] : '') . '.';
        $core[] = 'Check-in from ' . ($h['checkin_time'] ?: 'not stated') . ($h['checkin_end'] ? ' until ' . $h['checkin_end'] : '') . '; check-out by ' . ($h['checkout_time'] ?: 'not stated') . '.';
        $core[] = 'Children allowed: ' . $yn($h['child_allowed']) . '; pets allowed: ' . $yn($h['pets_allowed']) . ($h['parking'] ? '; parking: ' . $h['parking'] : '') . '.';
        $core[] = 'Food: restaurant ' . ($fd['restaurant'] ?? false ? 'yes' : 'not stated') . ', bar ' . ($fd['bar'] ?? false ? 'yes' : 'not stated')
            . ', room service ' . ($fd['room_service'] ?? false ? 'yes' : 'not stated')
            . ', breakfast ' . (($fd['breakfast_included'] ?? false) ? 'included' : (($fd['breakfast_available'] ?? false) ? 'available' : 'not stated'))
            . (!empty($fd['breakfast_type']) ? ' (' . $fd['breakfast_type'] . ')' : '')
            . (is_array($bp) ? ', breakfast price ' . $bp['amount'] . ' ' . $bp['currency'] . ($bp['period'] ? ' ' . $bp['period'] : '') : '')
            . (!empty($fd['restaurant_names']) ? ', restaurants: ' . implode(', ', $fd['restaurant_names']) : '') . '. (Which rooms include breakfast: see CONTEXT rooms meal.)';
        // (the COVID-time cleaning and safety lines say nothing a guest asks about: left out to keep it short)
        $fac = array_values(array_filter((array)($h['facilities'] ?? []), fn($x) => !preg_match('/clean|disinfect|saniti|mask|thermometer|distancing|protocol|sealed|guideline|coronavirus|health care|first aid|extinguisher|smoke alarm|invoice|cashless|key access|cctv|fax|security alarm|opt-out|tableware/i', $x)));
        if ($fac) $core[] = 'Facilities: ' . $cut(implode(', ', $fac), 1100) . '.';
        if (!empty($h['pros'])) $core[] = 'Guests liked: ' . $cut(implode('; ', $h['pros']), 400) . '.';
        if (!empty($h['cons'])) $core[] = 'Guests disliked: ' . $cut(implode('; ', $h['cons']), 400) . '.';
        if (!empty($h['categories'])) $core[] = 'Review scores: ' . implode(', ', array_map(fn($c) => $c['name'] . ' ' . $c['rating'], $h['categories'])) . '.';

        // The rest: small pieces, picked by the question
        $pieces = [];
        $desc = (string)($h['description'] ?? '');
        if ($desc !== '') {
            $buf = '';
            foreach (preg_split('/(?<=[.!?])\s+/u', $desc) ?: [] as $snt) {
                if (mb_strlen($buf) + mb_strlen($snt) > 380 && $buf !== '') { $pieces[] = ['About', $buf]; $buf = ''; }
                $buf .= ($buf === '' ? '' : ' ') . $snt;
            }
            if ($buf !== '') $pieces[] = ['About', $buf];
        }
        foreach (preg_split('/(?<=[.!?])\s+(?=[A-Z])/u', (string)($h['important_info'] ?? '')) ?: [] as $t) if (trim($t) !== '') $pieces[] = ['Important', $cut($t, 400)];
        foreach ((array)($h['policies'] ?? []) as $pol) $pieces[] = ['Policy ' . $pol['name'], $cut($pol['description'], 450)];
        foreach ((array)($h['rule_groups'] ?? []) as $g) $pieces[] = ['Rules ' . $g['label'], $cut(implode(' ', $g['items']), 600)];
        foreach ((array)($h['checkin_instructions'] ?? []) as $t) $pieces[] = ['Check-in instructions', $cut($t, 450)];
        if (!empty($h['special_instructions'])) $pieces[] = ['Special check-in instructions', $cut($h['special_instructions'], 500)];
        foreach (array_slice((array)($h['room_types'] ?? []), 0, 20) as $rt) {
            $pieces[] = ['Room type ' . $rt['name'], trim(($rt['size'] ? 'size ' . $rt['size'] . '; ' : '') . ($rt['view'] ? 'view ' . $rt['view'] . '; ' : '')
                . ($rt['beds'] ? 'beds ' . implode(', ', $rt['beds']) . '; ' : '') . ($rt['max_occupancy'] ? 'sleeps ' . $rt['max_occupancy'] . '; ' : '')
                . ($rt['amenities'] ? 'amenities: ' . $cut(implode(', ', $rt['amenities']), 350) . '; ' : '') . $cut($rt['description'], 250))];
        }

        // The customer's words -> search words (Hindi and Hinglish words mapped to the English used in the facts)
        $q = mb_strtolower($question);
        $map = [
            'पूल' => 'pool swimming', 'स्विमिंग' => 'pool swimming', 'नाश्ता' => 'breakfast', 'नाश्ते' => 'breakfast', 'nashta' => 'breakfast',
            'खाना' => 'restaurant food meal', 'khana' => 'restaurant food meal', 'पार्किंग' => 'parking', 'गाड़ी' => 'parking car', 'वाईफाई' => 'wifi internet',
            'इंटरनेट' => 'wifi internet', 'बच्चे' => 'children child kids', 'बच्चों' => 'children child kids', 'bacche' => 'children child kids', 'baccho' => 'children child kids',
            'पालतू' => 'pets pet dog', 'कुत्ता' => 'pets pet dog', 'kutta' => 'pets pet dog', 'चेक इन' => 'check-in checkin', 'चेक-इन' => 'check-in checkin',
            'चेक आउट' => 'check-out checkout', 'कैंसल' => 'cancel cancellation refund', 'रद्द' => 'cancel cancellation refund', 'रिफंड' => 'refund',
            'नियम' => 'rules policy', 'niyam' => 'rules policy', 'समुद्र' => 'beach sea', 'बीच' => 'beach sea', 'एयरपोर्ट' => 'airport shuttle transfer',
            'जिम' => 'gym fitness', 'स्पा' => 'spa massage', 'बार' => 'bar alcohol', 'शराब' => 'bar alcohol', 'सिगरेट' => 'smoking', 'धूम्रपान' => 'smoking',
            'कमरा' => 'room', 'कमरे' => 'room', 'kamra' => 'room', 'kamre' => 'room', 'बेड' => 'bed beds', 'बिस्तर' => 'bed beds', 'व्यू' => 'view',
            'पैसे' => 'payment deposit', 'जमा' => 'deposit', 'पहचान' => 'id identity', 'आईडी' => 'id identity', 'लिफ्ट' => 'lift elevator',
            'एसी' => 'air conditioning', 'रिव्यू' => 'reviews guests', 'लोग' => 'guests reviews', 'कपल' => 'couples unmarried', 'शादी' => 'unmarried couples',
        ];
        foreach ($map as $k => $v) if (mb_strpos($q, $k) !== false) $q .= ' ' . $v;
        $syn = ['wifi' => 'wi-fi internet', 'pool' => 'swimming', 'kids' => 'children child', 'child' => 'children', 'pet' => 'pets dog',
            'cancel' => 'cancellation refund', 'airport' => 'shuttle transfer', 'gym' => 'fitness', 'beach' => 'sea', 'smoke' => 'smoking',
            'deposit' => 'payment', 'id' => 'identity passport', 'couple' => 'unmarried couples', 'ac' => 'air conditioning', 'late' => 'check-out'];
        foreach ($syn as $k => $v) if (preg_match('/\b' . preg_quote($k, '/') . '\b/u', $q)) $q .= ' ' . $v;
        $stop = ['the', 'and', 'for', 'this', 'that', 'hotel', 'there', 'what', 'does', 'have', 'has', 'with', 'are', 'you', 'can', 'please', 'tell', 'about', 'show', 'kya', 'hai', 'mein', 'me', 'ka', 'ki', 'ke'];
        $words = array_values(array_unique(array_filter(preg_split('/[^\p{L}\p{N}-]+/u', $q) ?: [], fn($w) => mb_strlen($w) >= 3 && !in_array($w, $stop, true) && preg_match('/[a-z0-9]/', $w))));
        $scored = [];
        foreach ($pieces as $i => $pc) {
            $txt = mb_strtolower($pc[0] . ' ' . $pc[1]);
            $sc = 0;
            foreach ($words as $w) if (mb_strpos($txt, $w) !== false) $sc += mb_strpos(mb_strtolower($pc[0]), $w) !== false ? 3 : 1;
            if ($sc > 0) $scored[] = [$sc, $i];
        }
        usort($scored, fn($a, $b) => $b[0] <=> $a[0] ?: $a[1] <=> $b[1]);
        $pick = array_map(fn($x) => $x[1], $scored);
        if (!$pick) foreach ($pieces as $i => $pc) if ($pc[0] === 'About' || strpos($pc[0], 'Must Read') !== false) $pick[] = $i; // nothing matched: the start
        $extra = []; $len = 0;
        foreach ($pick as $i) {
            $line = $pieces[$i][0] . ': ' . $pieces[$i][1];
            if ($len + mb_strlen($line) > 2500) continue;
            $extra[] = $line; $len += mb_strlen($line);
        }
        return implode("\n", array_merge($core, $extra));
    }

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

    /** A service switched on for Jenny? ('hotels', 'flights', 'services'); .env JENNY_SERVICES overrides the list in the code. */
    private static function jennyHas(string $s): bool
    {
        $env = trim((string)self::env('JENNY_SERVICES'));
        $on = $env !== '' ? array_map('trim', explode(',', strtolower($env))) : self::JENNY_SERVICES;
        return in_array($s, $on, true);
    }

    /** The fixed "for now I can help with ..." line, naming what is switched on. */
    private static function notYetLine(bool $flightsOn, bool $carsOn = false): string
    {
        if ($carsOn) return self::JENNY_NOT_YET_CR;
        return $flightsOn ? self::JENNY_NOT_YET_FL : self::JENNY_NOT_YET;
    }

    /**
     * Jenny: the customer asks for a service she does not do yet (flights, cars, bikes, taxi, packages, tours, visa, trip plan).
     * Word matching only (no AI): the fixed "hotels only for now" line. Null when it is about hotels or general WOW GOA questions.
     */
    private static function notYetService(string $heard, bool $flightsOn, bool $servicesOn, bool $carsOn = false): ?array
    {
        $t = mb_strtolower($heard);
        $hi = (bool)preg_match('/[\x{0900}-\x{097F}]/u', $heard);
        if (preg_match('/\b(hotels?|stays?|rooms?|resorts?|villas?|homestays?|hostels?|apartments?|check.?in|check.?out)\b|होटल|कमरा|कमरे|रूम|रिसॉर्ट/u', $t)) return null;
        $hit = false;
        $selfDrive = false; // self-drive cars / bikes / scooters: "launching soon" while they are not on the website yet
        if (!$flightsOn && preg_match('/\b(flights?|fly|flying|airfare|air ?tickets?|plane|airlines?|indigo|air india|akasa|spicejet)\b|फ्लाइट|फ़्लाइट|हवाई|विमान/u', $t)) $hit = true;
        if (!$servicesOn && !$hit) {
            // "how far by car", "car parking", "10 minutes by bike": a question about the hotel or a place, not a rental
            $notRental = (bool)preg_match('/\b(parking|park|by car|by bike|by scooter|how far|far|distance|minutes?|mins?|km|kms)\b|पार्किंग|दूर|मिनट/u', $t);
            $q = self::quickService($heard, '');
            $topic = (string)($q['action']['topic'] ?? '');
            $vehicle = in_array($topic, ['car', 'bike'], true);
            if ($q && !in_array($topic, ['policy', 'booking', 'other'], true) && !($carsOn && $topic === 'car') && !($vehicle && $notRental)) { $hit = true; $selfDrive = $vehicle; }
            if (preg_match($carsOn || $notRental ? '/टैक्सी|कैब|पैकेज|टूर|घूमने|वीज़ा|वीजा|गाइड|एक्टिविटी' . ($carsOn && !$notRental ? '|बाइक|स्कूटर|स्कूटी' : '') . '/u'
                : '/कार|बाइक|स्कूटर|स्कूटी|टैक्सी|कैब|पैकेज|टूर|घूमने|वीज़ा|वीजा|गाइड|एक्टिविटी/u', $t)) $hit = true;
            // a rental wish ("rent a scooter", "self drive", "show me cars", "bike chahiye"), never "how far by car" or "car parking"
            if (!$carsOn && !$notRental && !preg_match('/\b(taxi|cabs?|driver|chauffeur|transfer)\b|टैक्सी|कैब|ड्राइवर/u', $t)) {
                $rental = preg_match('/\b(self ?drive|rental cars?|rent(ing)? a (car|bike|scooter|scooty)|(car|bike|scooter|scooty|two wheeler) (rental|on rent|hire)|hire a (car|bike|scooter)|scooty|activa|two wheelers?)\b|सेल्फ ड्राइव|किराए|किराये/u', $t)
                    || (preg_match('/\b(cars?|bikes?|scooters?|motorbikes?|gaadi|gadi)\b|कार|बाइक|स्कूटर|स्कूटी|गाड़ी|गाडी/u', $t)
                        && (count(preg_split('/\s+/u', trim($t)) ?: []) <= 3 || preg_match('/\b(rent|hire|book|need|want|looking|show|available|price|cost|rate|per day|daily|chahiye|dikhao|kiraye)\b|चाहिए|दिखा|बुक|कीमत|रेट/u', $t)));
                if ($rental) { $hit = true; $selfDrive = true; }
            }
        }
        if (!$hit) return null;
        $line = $selfDrive && !$carsOn ? self::JENNY_SELF_DRIVE_SOON : self::notYetLine($flightsOn, $carsOn);
        return ['english' => $hi ? '' : $heard, 'lang' => $hi ? 'hi-IN' : 'en-IN', 'reply' => $line, 'action' => ['type' => 'none'], 'quick' => true];
    }

    /** Jenny's notebook facts (jenny_knowledge.php) that match the question: the best 4 lines, or ''. */
    private static function jennyFacts(string $q): string
    {
        static $rows = null;
        if ($rows === null) {
            $f = __DIR__ . '/jenny_knowledge.php';
            $rows = is_file($f) ? (array)(include $f) : [];
        }
        if (!$rows) return '';
        $t = mb_strtolower($q);
        // Hindi words -> the English keywords of the facts
        $map = ['रिफंड' => 'refund', 'पैसा वापस' => 'refund', 'पैसे वापस' => 'refund', 'कैंसल' => 'cancel', 'रद्द' => 'cancel', 'नंबर' => 'contact phone',
            'फोन' => 'phone', 'फ़ोन' => 'phone', 'संपर्क' => 'contact', 'व्हाट्सएप' => 'whatsapp', 'ईमेल' => 'email', 'पेमेंट' => 'payment', 'भुगतान' => 'payment',
            'यूपीआई' => 'upi', 'ऑफिस' => 'office address', 'पता' => 'address', 'सुरक्षित' => 'safe', 'भरोसा' => 'trust genuine', 'ऐप' => 'app',
            'लॉगिन' => 'login sign', 'ओटीपी' => 'otp code', 'बुकिंग' => 'my bookings', 'मौसम' => 'best time weather', 'बारिश' => 'monsoon',
            'बीच' => 'beaches', 'खाना' => 'food', 'नाइटलाइफ' => 'nightlife', 'पार्टी' => 'parties', 'चर्च' => 'churches', 'कितने दिन' => 'how many days',
            'उत्तर गोवा' => 'north goa', 'दक्षिण गोवा' => 'south goa', 'कौन हो' => 'who are you', 'क्या कर सकती' => 'what can you do', 'डिस्काउंट' => 'discount',
            'ऑफर' => 'offer', 'कूपन' => 'coupon', 'जीएसटी' => 'gst invoice', 'बिल' => 'bill', 'शिकायत' => 'complaint', 'इंसान' => 'talk to human',
            'पालतू' => 'pets', 'कपल' => 'couple', 'चेक इन' => 'check in time', 'सामान' => 'baggage luggage', 'बैग' => 'baggage', 'सीट' => 'seat selection',
            'खिड़की' => 'window seat', 'होल्ड' => 'fare hold', 'एयरपोर्ट' => 'airport', 'हवाई अड्डा' => 'airport',
            'लाइसेंस' => 'driving licence', 'डिपॉज़िट' => 'deposit', 'डिपॉजिट' => 'deposit', 'पेट्रोल' => 'fuel', 'किलोमीटर' => 'km kilometres'];
        foreach ($map as $h => $en) if (mb_strpos($t, $h) !== false) $t .= ' ' . $en;
        $stop = ['the', 'and', 'for', 'you', 'your', 'are', 'what', 'how', 'can', 'is', 'do', 'does', 'my', 'me', 'a', 'an', 'of', 'to', 'in', 'on', 'i', 'it', 'with', 'this', 'that', 'please', 'tell', 'about', 'want', 'goa', 'wow'];
        $words = array_diff(preg_split('/[^a-z0-9]+/', $t) ?: [], $stop, ['']); // may be empty: whole phrases ("what can you do") still match
        $scored = [];
        foreach ($rows as $r) {
            [$id, $ask, $body] = $r;
            // a line for a service that is on / off: 'flights' = only when on, '-flights' = only when off; 'flights,-cars' = both must hold
            $need = (string)($r[3] ?? '');
            $fits = true;
            foreach (array_filter(array_map('trim', explode(',', $need)), 'strlen') as $nd) {
                if (self::jennyHas(ltrim($nd, '-')) === ($nd[0] === '-')) { $fits = false; break; }
            }
            if (!$fits) continue;
            $score = 0.0;
            foreach (array_filter(array_map('trim', explode(';', strtolower($ask)))) as $phrase) {
                if ($phrase !== '' && strpos(' ' . $t . ' ', $phrase) !== false) $score += 3;
                foreach (preg_split('/[^a-z0-9]+/', $phrase) ?: [] as $w) if (strlen($w) > 2 && in_array($w, $words, true)) $score += 1;
            }
            foreach (array_unique(preg_split('/[^a-z0-9]+/', strtolower($body)) ?: []) as $w) if (strlen($w) > 3 && in_array($w, $words, true)) $score += 0.3;
            if ($score >= 1) $scored[] = [$score, $body];
        }
        usort($scored, function ($a, $b) { return $b[0] <=> $a[0]; });
        // only lines nearly as good as the best one (a weak word match would confuse the answer)
        $top = $scored ? $scored[0][0] : 0;
        $scored = array_filter($scored, function ($x) use ($top) { return $x[0] >= $top * 0.5; });
        return implode("\n", array_map(function ($x) { return '- ' . $x[1]; }, array_slice($scored, 0, 4)));
    }

    // ---------- Jenny on the flight booking page: she asks for each traveller's details and fills the form ----------
    const FC_NATIONS = ['indian' => 'IN', 'british' => 'GB', 'english' => 'GB', 'uk' => 'GB', 'american' => 'US', 'usa' => 'US', 'russian' => 'RU',
        'german' => 'DE', 'french' => 'FR', 'italian' => 'IT', 'dutch' => 'NL', 'israeli' => 'IL', 'emirati' => 'AE', 'australian' => 'AU',
        'canadian' => 'CA', 'singaporean' => 'SG', 'nepali' => 'NP', 'nepalese' => 'NP', 'sri lankan' => 'LK', 'bangladeshi' => 'BD'];
    const FC_CODES = ['IN', 'GB', 'US', 'RU', 'DE', 'FR', 'IT', 'NL', 'IL', 'AE', 'AU', 'CA', 'SG', 'NP', 'LK', 'BD'];
    const FC_MONTHS = ['jan' => 1, 'feb' => 2, 'mar' => 3, 'apr' => 4, 'may' => 5, 'jun' => 6, 'jul' => 7, 'aug' => 8, 'sep' => 9, 'oct' => 10, 'nov' => 11, 'dec' => 12];
    const FC_MONTHS_EN = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const FC_MONTHS_HI = ['', 'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];

    /**
     * Jenny on the flight checkout page. The page sends what the form holds; she fills in what the customer said
     * (no AI for plain English; one small AI call for Hindi or unclear speech) and asks for the next missing detail,
     * in a fixed order. When everything is there she reads it back; "yes" presses Continue (holds the fare).
     * She never presses Pay. Returns null for a question (the normal assistant answers it).
     */
    private static function flightCheckout(string $heard, array $fc, string $sttLang, string $conv): ?array
    {
        $words = count(preg_split('/\s+/u', trim($heard)) ?: []);
        // plain English ("August 9, 2004", "male", "book"): English, even if Whisper guessed Hindi or the chat was Hindi before
        $en = in_array(strtolower($sttLang), ['', 'english', 'hindi'], true) && self::saysEnglish($heard);
        $hi = (bool)preg_match('/[\x{0900}-\x{097F}]/u', $heard) || (!$en && (strtolower($sttLang) === 'hindi' || ($words <= 3 && strtolower($conv) === 'hi')));
        $ascii = !preg_match('/[^\x00-\x7F]/', $heard);
        $t = strtolower(trim((string)preg_replace('/\s+/u', ' ', $heard)));
        $t = trim((string)preg_replace('/[!,;]+/', ' ', $t));
        $t = (string)preg_replace('/\s+/', ' ', $t);
        $pick = function (string $en, string $hiText) use ($hi) { return $hi ? $hiText : $en; };
        $done = function (string $reply, array $action = ['type' => 'none'], string $english = '') use ($hi, $heard, $ascii) {
            return ['english' => $english !== '' ? $english : ($ascii ? $heard : ''), 'lang' => $hi ? 'hi-IN' : 'en-IN', 'reply' => $reply, 'action' => $action];
        };
        $fc['pax'] = array_values(array_filter((array)($fc['pax'] ?? []), 'is_array'));
        $fc['contact'] = is_array($fc['contact'] ?? null) ? $fc['contact'] : [];
        if (!$fc['pax']) return null;
        $step = (string)($fc['step'] ?? 'travellers');
        $yes = self::SAY_YES;
        $no = self::SAY_NO;
        $question = self::SAY_QUESTION;

        if (preg_match('/\b(go back|back to (the )?flights?|previous page|change (the )?(flight|fare))\b|^back$|वापस/u', $t)) {
            return $done($pick('Going back to the flights.', 'फ्लाइट्स पर वापस जा रही हूँ।'), ['type' => 'back']);
        }
        if (!empty($fc['expired'])) return $done($pick('The held fare has expired. Say go back, and choose the flight again for a fresh price.', 'होल्ड किया गया किराया खत्म हो गया है। वापस जाओ बोलिए, और फ्लाइट फिर से चुनिए।'));
        if (!empty($fc['busy'])) return $done($pick('One moment, please. I am holding your fare.', 'एक पल रुकिए, आपका किराया होल्ड कर रही हूँ।'));

        // "scroll down / up / to the top": move the page (every step), no talking
        if (($dir = self::scrollDir($t)) !== '') return $done('', ['type' => 'scroll', 'dir' => $dir]);

        if ($step === 'review') {
            $btn = !empty($fc['demo']) ? 'Confirm demo booking' : 'Pay';
            $payWords = '/\b(pay|book|booking|confirm|proceed|go ahead|finish)\b|पे|बुक|कन्फ़?र्म/u';
            // "show / read / check the details": she reads back what is being booked, and who presses the button
            if (preg_match('/\b(details?|summary|review|read|check|show|total|price|amount)\b|डिटेल|विवरण|कुल/u', $t) && !preg_match('/\b(pay|confirm)\b|पे/u', $t)
                && !preg_match('/\b(bag|bags|baggage|luggage|kg|refund\w*|cancel\w*|meals?|seats?|time|timing|depart\w*|arriv\w*|airline|terminal|stops?)\b|सामान|रिफंड/u', $t)) {
                $total = number_format((int)($fc['total'] ?? 0));
                return $done(self::fcSummary($fc, $hi) . $pick(" The total is $total rupees. When it is all correct, press the $btn button yourself.",
                    " कुल $total रुपये। सब सही हो तो $btn बटन खुद दबाइए।"));
            }
            // asked to pay / book / confirm (or just "yes"): she never presses Pay herself
            if (preg_match($payWords, $t) || ($words <= 3 && preg_match($yes, $t))) {
                return $done($pick("For your safety, I never press Pay. Please check the details, then press the $btn button yourself.",
                    "आपकी सुरक्षा के लिए मैं कभी Pay नहीं दबाती। कृपया विवरण जाँचकर $btn बटन खुद दबाइए।"));
            }
            return null; // a question or anything else: the assistant answers it from the page
        }
        if ($step === 'extras') {
            // a short answer only ("skip", "no thanks", "continue"): a long sentence that happens to hold "no" is not a skip
            if ($words <= 6 && (preg_match('/\b(skip|no|nothing|none|continue|next|no thanks|not needed|done|proceed)\b|स्किप|नहीं|आगे/u', $t) || preg_match($yes, $t))) {
                return $done($pick('Okay.', 'ठीक है।'), ['type' => 'flight_continue']);
            }
            if (preg_match($question, $t)) return null;
            return $done($pick('You can choose seats or extra bags on the screen. Say skip when you are ready.', 'आप स्क्रीन पर सीट या अतिरिक्त बैग चुन सकते हैं। तैयार हों तो स्किप बोलिए।'));
        }

        // Traveller details
        $nx = self::fcNext($fc);
        $detailWords = '/\b(name|email|mail|mobile|phone|number|born|birth|passport|nationality|male|female|mr|mrs|ms|miss)\b/';
        if (preg_match('/\b(fare|fares|flight|flights|another|different|cheaper)\b|फेयर|फ्लाइट/u', $t) && !preg_match($detailWords, $t)) {
            if (preg_match($question, $t)) return null;
            $fare = trim((string)($fc['fare'] ?? '')) ?: 'chosen';
            return $done($pick("You are on the booking page of the $fare fare. To choose another fare or flight, say go back. ", "आप $fare फेयर के बुकिंग पेज पर हैं। दूसरा फेयर या फ्लाइट चुनने के लिए वापस जाओ बोलिए। ")
                . self::fcAsk($nx, $fc, $hi));
        }
        if ($nx['k'] === 'confirm' && $words <= 8 && preg_match($yes, $t) && !preg_match($no, $t)) {
            return $done($pick('Holding your fare now.', 'आपका किराया होल्ड कर रही हूँ।'), ['type' => 'flight_continue']);
        }
        if ($nx['k'] === 'confirm' && $words <= 4 && preg_match($no, $t)) {
            return $done($pick('Tell me what to change, for example, change the email. To fix a name, spell it letter by letter.', 'बताइए क्या बदलना है, जैसे ईमेल बदलो। नाम ठीक करना हो तो उसकी स्पेलिंग एक-एक अक्षर बोलिए।'));
        }
        if ($ascii && preg_match($question, $t) && !preg_match('/^(is|it is|it\'s)\b.*\d/', $t)) return null; // a question: the assistant answers it
        if ($ascii && $words <= 3 && preg_match($yes, $t)) return $done(self::fcAsk($nx, $fc, $hi)); // "ok" / "yes": ask for the detail again

        $f = $ascii ? self::fcParse($t, $nx, $fc) : [];
        $spelled = !empty($f['spelled']); // the name was spelt letter by letter: never changed to the email's spelling
        unset($f['spelled']);
        $english = '';
        if (!array_diff_key($f, ['n' => 1])) {
            // Hindi, Hinglish or unclear English: one small AI call reads the details
            $ai = self::fcExtract($heard, $nx);
            if ($ai === null) return $done($pick('Sorry, I did not get that. ', 'माफ़ कीजिए, मैं समझ नहीं पाई। ') . self::fcAsk($nx, $fc, $hi));
            $english = mb_substr(trim((string)($ai['english'] ?? '')), 0, 200);
            if (!empty($ai['question'])) return null;
            if ($nx['k'] === 'confirm' && !empty($ai['yes'])) return $done($pick('Holding your fare now.', 'आपका किराया होल्ड कर रही हूँ।'), ['type' => 'flight_continue'], $english);
            if ($nx['k'] === 'confirm' && !empty($ai['no'])) return $done($pick('Tell me what to change, for example, change the email. To fix a name, spell it letter by letter.', 'बताइए क्या बदलना है, जैसे ईमेल बदलो। नाम ठीक करना हो तो उसकी स्पेलिंग एक-एक अक्षर बोलिए।'), ['type' => 'none'], $english);
            $f = self::fcClean($ai, $nx, $fc) + ($f['bad'] ?? '' ? ['bad' => $f['bad']] : []);
        }
        $bad = (string)($f['bad'] ?? '');
        unset($f['bad']);
        $count = count($fc['pax']);
        $i = max(1, min($count, (int)($f['n'] ?? ($nx['n'] ?? 1)))) - 1;
        unset($f['n']);
        $type = (string)($fc['pax'][$i]['type'] ?? 'ADT');
        if (isset($f['title'])) {
            if ($type !== 'ADT' && in_array($f['title'], ['MS', 'MRS'], true)) $f['title'] = 'MISS';
            if ($type === 'ADT' && $f['title'] === 'MISS') $f['title'] = 'MS';
            if (!isset($f['gender'])) $f['gender'] = $f['title'] === 'MR' ? 'M' : 'F';
        }
        if (isset($f['birthday']) && ($why = self::fcDobCheck($f['birthday'], $type, (string)($fc['depart'] ?? ''))) !== '') { unset($f['birthday']); $bad = $why; }
        if (isset($f['document_expiry']) && $f['document_expiry'] <= (string)($fc['depart'] ?? '')) { unset($f['document_expiry']); $bad = 'expiry'; }
        if (!$f) {
            return $done(($bad !== '' ? self::fcBad($bad, $hi) : $pick('Sorry, I did not get that. ', 'माफ़ कीजिए, मैं समझ नहीं पाई। ') . self::fcAsk($nx, $fc, $hi)), ['type' => 'none'], $english);
        }
        // what is still missing once these are filled in
        $fc2 = $fc;
        foreach (['first_name', 'last_name', 'title', 'gender', 'birthday', 'nationality', 'document_number', 'document_expiry'] as $k) {
            if (isset($f[$k])) $fc2['pax'][$i][$k] = $f[$k];
        }
        if (isset($f['gender'])) $fc2['pax'][$i]['gender_ok'] = true;
        if (isset($f['phone'])) $fc2['contact']['phone'] = $f['phone'];
        if (isset($f['email'])) $fc2['contact']['email'] = $f['email'];
        // adult 1's name heard a little wrong ("Dalvanjan") while the email holds it right ("rajdalabanjan@..."): the email's spelling
        $fromMail = '';
        $mail = self::fcEmail((string)($fc2['contact']['email'] ?? ''));
        if ($i === 0 && !$spelled && $mail !== '') {
            foreach (['last_name', 'first_name'] as $k) {
                $cur = trim((string)($fc2['pax'][0][$k] ?? ''));
                if ($cur === '' || !(isset($f[$k]) || isset($f['email']))) continue;
                $fix = self::fcNameFromEmail($cur, $mail);
                if ($fix !== '') { $f[$k] = $fix; $fc2['pax'][0][$k] = $fix; $fromMail = $fix; }
            }
        }
        $nx2 = self::fcNext($fc2);
        // "Thank you" only when this answer moved the form on (a title alone, "Mr", still needs the name)
        $moved = $nx2['k'] !== $nx['k'] || (int)($nx2['n'] ?? 0) !== (int)($nx['n'] ?? 0);
        $reply = $bad !== '' ? self::fcBad($bad, $hi) : (($nx2['k'] === 'confirm' || !$moved) ? '' : $pick('Thank you. ', 'धन्यवाद। ')) . self::fcAsk($nx2, $fc2, $hi);
        if ($fromMail !== '') $reply = $pick("I took the spelling $fromMail from your email. ", "स्पेलिंग $fromMail आपके ईमेल से ली है। ") . $reply;
        return $done($reply, ['type' => 'flight_pax', 'n' => $i + 1] + $f, $english);
    }

    /** The next detail the form still needs: name, last name, gender, date of birth, passport, mobile, email, then confirm. */
    private static function fcNext(array $fc): array
    {
        $doc = !empty($fc['doc_required']);
        foreach ((array)($fc['pax'] ?? []) as $i => $p) {
            if (!is_array($p)) continue;
            $base = ['n' => (int)($p['n'] ?? ($i + 1)), 'label' => (string)($p['label'] ?? ('Traveller ' . ($i + 1))), 'type' => (string)($p['type'] ?? 'ADT'),
                'first' => trim((string)($p['first_name'] ?? ''))];
            if (trim((string)($p['first_name'] ?? '')) === '') return ['k' => 'name'] + $base;
            if (trim((string)($p['last_name'] ?? '')) === '') return ['k' => 'last'] + $base;
            if (empty($p['gender_ok'])) return ['k' => 'gender'] + $base;
            if (trim((string)($p['birthday'] ?? '')) === '') return ['k' => 'dob'] + $base;
            if ($doc && trim((string)($p['document_number'] ?? '')) === '') return ['k' => 'passport'] + $base;
            if ($doc && trim((string)($p['document_expiry'] ?? '')) === '') return ['k' => 'expiry'] + $base;
        }
        $c = (array)($fc['contact'] ?? []);
        if (self::fcPhone((string)($c['phone'] ?? '')) === '') return ['k' => 'phone', 'n' => 0];
        if (self::fcEmail((string)($c['email'] ?? '')) === '') return ['k' => 'email', 'n' => 0];
        return ['k' => 'confirm', 'n' => 0];
    }

    /** Jenny's question for the next detail (fixed words, English or Hindi). */
    private static function fcAsk(array $nx, array $fc, bool $hi): string
    {
        $pax = (array)($fc['pax'] ?? []);
        $multi = count($pax) > 1;
        $first = ucwords((string)($nx['first'] ?? ''));
        $child = ($nx['type'] ?? 'ADT') !== 'ADT';
        $n = (int)($nx['n'] ?? 1);
        switch ($nx['k']) {
            case 'name':
                if ($hi) return ($multi ? "यात्री $n का" : 'अपना') . ' पूरा नाम बताइए, ' . ($child ? 'मास्टर या मिस' : 'मिस्टर, मिसेज़ या मिस') . ' के साथ, जैसा ID पर लिखा है।' . ($multi ? '' : ' जैसे, मिस्टर Rahul Sharma.');
                return $multi
                    ? 'Please tell me the full name of ' . strtolower((string)$nx['label']) . ', with ' . ($child ? 'Master or Miss' : 'Mr, Mrs or Ms') . ', as on the ID.'
                    : 'Please tell me your full name with Mr, Mrs or Ms, as on your ID. For example, Mr Rahul Sharma.';
            case 'last':
                return $hi ? ($first !== '' ? "$first का" : 'और') . ' सरनेम, यानी अंतिम नाम, क्या है?' : 'And the last name' . ($first !== '' ? " of $first" : '') . '?';
            case 'gender':
                return $hi ? "$first पुरुष हैं या महिला?" : ($child ? "Is $first a boy or a girl?" : "Is $first male or female?");
            case 'dob':
                if ($hi) return ($multi ? "$first की" : 'आपकी') . ' जन्म तारीख क्या है?' . ($multi ? '' : ' जैसे, 5 मई 1995.');
                return $multi ? "What is the date of birth of $first?" : 'What is your date of birth? For example, 5 May 1995.';
            case 'passport':
                return $hi ? "$first का पासपोर्ट नंबर क्या है?" : "What is the passport number of $first?";
            case 'expiry':
                return $hi ? "$first का पासपोर्ट किस तारीख तक वैध है?" : "Until which date is $first's passport valid?";
            case 'phone':
                return $hi ? 'आपका 10 अंकों का मोबाइल नंबर क्या है?' : 'What is your 10-digit mobile number?';
            case 'email':
                return $hi ? 'और आपका ईमेल? जैसे, rahul at gmail dot com.' : 'And your email address? For example, rahul at gmail dot com.';
        }
        // everything is there: read it back
        return ($hi ? 'एक बार जाँच लेती हूँ। ' : 'Let me check. ') . self::fcSummary($fc, $hi) . ($hi ? ' क्या मैं आगे बढ़ूँ?' : ' Shall I continue?');
    }

    /** Spoken forms in her line ("9 9 1 6 ...", "raj at gmail dot com") -> how the screen shows them (9916..., raj@gmail.com). */
    private static $fcShowMap = [];

    /** The travellers and contact in words: "Mr Raj Sharma, born 9 August 2004. Mobile 9 9 1 6 ..., email raj at gmail dot com." */
    private static function fcSummary(array $fc, bool $hi): string
    {
        $items = [];
        foreach ((array)($fc['pax'] ?? []) as $p) {
            if (!is_array($p)) continue;
            $title = ['MR' => ($p['type'] ?? 'ADT') === 'ADT' ? 'Mr' : 'Master', 'MRS' => 'Mrs', 'MS' => 'Ms', 'MISS' => 'Miss'][$p['title'] ?? 'MR'] ?? '';
            $name = trim($title . ' ' . ucwords((string)($p['first_name'] ?? '')) . ' ' . ucwords((string)($p['last_name'] ?? '')));
            $d = (string)($p['birthday'] ?? '');
            $born = preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m)
                ? ((int)$m[3] . ' ' . ($hi ? self::FC_MONTHS_HI[(int)$m[2]] : self::FC_MONTHS_EN[(int)$m[2]]) . ' ' . $m[1]) : '';
            $nat = (string)($p['nationality'] ?? '');
            // the surname spelt out: a wrong letter ("Dalvanjan" for "Dalabanjan") is hard to hear in the name alone
            $sp = implode(', ', str_split(strtoupper((string)preg_replace('/[^A-Za-z]/', '', (string)($p['last_name'] ?? '')))));
            if (strlen($sp) >= 7) $name .= $hi ? ", स्पेलिंग $sp" : ", spelt $sp";
            $items[] = $name . ($born !== '' ? ($hi ? ", जन्म $born" : ", born $born") : '') . ($nat !== '' && stripos($nat, 'ind') !== 0 && $nat !== 'IN' ? ", $nat" : '');
        }
        $c = (array)($fc['contact'] ?? []);
        $phoneRaw = self::fcPhone((string)($c['phone'] ?? ''));
        $mailRaw = self::fcEmail((string)($c['email'] ?? ''));
        $phone = implode(' ', str_split($phoneRaw));
        $mail = str_replace(['@', '.'], [' at ', ' dot '], $mailRaw);
        if ($phoneRaw !== '') self::$fcShowMap[$phone] = $phoneRaw;
        if ($mailRaw !== '') self::$fcShowMap[$mail] = $mailRaw;
        // the contact's name, when it is not adult 1's name (so a wrong one is heard and can be fixed)
        $p0 = (array)($fc['pax'][0] ?? []);
        $cName = trim(ucwords((string)($c['first_name'] ?? '')) . ' ' . ucwords((string)($c['last_name'] ?? '')));
        $pName = trim(ucwords((string)($p0['first_name'] ?? '')) . ' ' . ucwords((string)($p0['last_name'] ?? '')));
        $who = ($cName !== '' && strcasecmp($cName, $pName) !== 0) ? ($hi ? " संपर्क नाम $cName," : " Contact name $cName,") : '';
        return implode('. ', $items) . '.' . $who . ($hi ? " मोबाइल $phone, ईमेल $mail." : " Mobile $phone, email $mail.");
    }

    /** A month said with a typo next to a number ("aagust 9 2004", "9 setember 2004") -> the month's name. */
    private static function fcMonthFix(string $t): string
    {
        $months = ['january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
        $fix = function (array $m) use ($months) {
            $w = $m[0];
            foreach ($months as $mo) if (strpos($mo, $w) === 0) return $w; // a month or its short form already
            $best = $w; $bd = 99;
            foreach ($months as $mo) { $d = levenshtein($w, $mo); if ($d < $bd) { $bd = $d; $best = $mo; } }
            return $bd <= (strlen($w) >= 6 ? 2 : 1) ? $best : $w;
        };
        $t = (string)preg_replace_callback('/\b[a-z]{4,10}\b(?=\s+\d)/', $fix, $t);
        return (string)preg_replace_callback('/(?<=\d |\dst |\dnd |\drd |\dth |\d of )[a-z]{4,10}\b/', $fix, $t);
    }

    /** What to say when a detail could not be used. */
    private static function fcBad(string $why, bool $hi): string
    {
        $en = ['email' => 'I did not get the email right. Please say it slowly, like rahul at gmail dot com.',
            'phone' => 'I did not get the mobile number. Please say all 10 digits slowly.',
            'date' => 'I did not get the date. Please say it like 5 May 1995.',
            'passport' => 'I did not get the passport number. Please say it letter by letter.',
            'adult' => 'An adult must be 12 or older on the travel date. Please tell me the date of birth again.',
            'child' => 'A child must be 2 to 11 years old on the travel date. Please tell me the date of birth again.',
            'infant' => 'An infant must be under 2 on the travel date. Please tell me the date of birth again.',
            'expiry' => 'The passport must be valid after the trip. Please tell me the expiry date again.'];
        $hiT = ['email' => 'ईमेल ठीक से नहीं मिला। कृपया धीरे बोलिए, जैसे rahul at gmail dot com.',
            'phone' => 'मोबाइल नंबर पूरा नहीं मिला। कृपया सभी 10 अंक धीरे-धीरे बोलिए।',
            'date' => 'तारीख समझ नहीं आई। कृपया ऐसे बोलिए, जैसे 5 मई 1995.',
            'passport' => 'पासपोर्ट नंबर समझ नहीं आया। कृपया एक-एक अक्षर बोलिए।',
            'adult' => 'वयस्क यात्री यात्रा की तारीख पर 12 साल या उससे बड़े होने चाहिए। कृपया जन्म तारीख फिर से बताइए।',
            'child' => 'बच्चा यात्रा की तारीख पर 2 से 11 साल का होना चाहिए। कृपया जन्म तारीख फिर से बताइए।',
            'infant' => 'शिशु यात्रा की तारीख पर 2 साल से छोटा होना चाहिए। कृपया जन्म तारीख फिर से बताइए।',
            'expiry' => 'पासपोर्ट यात्रा के बाद तक वैध होना चाहिए। कृपया समाप्ति की तारीख फिर से बताइए।'];
        return ($hi ? $hiT : $en)[$why] ?? ($hi ? $hiT['date'] : $en['date']);
    }

    /** Age on the travel date fits the traveller type: '' when fine, else adult / child / infant. */
    private static function fcDobCheck(string $dob, string $type, string $depart): string
    {
        $today = (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
        $dep = preg_match('/^\d{4}-\d{2}-\d{2}$/', $depart) ? $depart : $today;
        $minus = function (int $y) use ($dep) { $d = new DateTime($dep); $d->modify("-$y years"); return $d->format('Y-m-d'); };
        if ($dob > $today) return $type === 'INF' ? 'infant' : ($type === 'CHD' ? 'child' : 'adult');
        if ($type === 'ADT') return $dob <= $minus(12) ? '' : 'adult';
        if ($type === 'CHD') return ($dob > $minus(12) && $dob <= $minus(2)) ? '' : 'child';
        return $dob > $minus(2) ? '' : 'infant';
    }

    private static function fcPhone(string $s): string
    {
        $d = (string)preg_replace('/\D/', '', $s);
        if (strlen($d) === 12 && strpos($d, '91') === 0) $d = substr($d, 2);
        if (strlen($d) === 11 && $d[0] === '0') $d = substr($d, 1);
        return preg_match('/^[6-9]\d{9}$/', $d) ? $d : '';
    }

    private static function fcEmail(string $s): string
    {
        $e = strtolower(trim($s));
        return preg_match('/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/', $e) ? $e : '';
    }

    /** "nine eight double seven..." -> digits (only used where a number is expected). */
    private static function fcDigitWords(string $t): string
    {
        $map = ['zero' => '0', 'oh' => '0', 'one' => '1', 'two' => '2', 'three' => '3', 'four' => '4', 'five' => '5', 'six' => '6', 'seven' => '7', 'eight' => '8', 'nine' => '9'];
        $t = (string)preg_replace_callback('/\b(double|triple)\s+(zero|oh|one|two|three|four|five|six|seven|eight|nine|\d)\b/', function ($m) use ($map) {
            return str_repeat($map[$m[2]] ?? $m[2], $m[1] === 'double' ? 2 : 3);
        }, $t);
        return (string)preg_replace_callback('/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/', function ($m) use ($map) { return $map[$m[1]]; }, $t);
    }

    /** A date in what was said: [YYYY-MM-DD, the words it came from], or ['', '']. Day first (Indian style) for 05/06/1995. */
    private static function fcDate(string $t): array
    {
        $mon = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
        $mk = function ($y, $m, $d) {
            $y = (int)$y; $m = (int)$m; $d = (int)$d;
            return ($y >= 1900 && $y <= 2100 && checkdate($m, $d, $y)) ? sprintf('%04d-%02d-%02d', $y, $m, $d) : '';
        };
        if (preg_match('/\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?\s+' . $mon . '\.?,?\s+(\d{4})\b/', $t, $m)) return [$mk($m[3], self::FC_MONTHS[substr($m[2], 0, 3)], $m[1]), $m[0]];
        if (preg_match('/\b' . $mon . '\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/', $t, $m)) return [$mk($m[3], self::FC_MONTHS[substr($m[1], 0, 3)], $m[2]), $m[0]];
        // typed without separators: 09082004 (day month year), or 20040809 (year month day)
        if (preg_match('/\b(\d{2})(\d{2})(\d{4})\b/', $t, $m) && ($d = $mk($m[3], $m[2], $m[1])) !== '') return [$d, $m[0]];
        if (preg_match('/\b(\d{4})(\d{2})(\d{2})\b/', $t, $m) && ($d = $mk($m[1], $m[2], $m[3])) !== '') return [$d, $m[0]];
        if (preg_match('/\b(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/', $t, $m)) return [$mk($m[1], $m[2], $m[3]), $m[0]];
        if (preg_match('/\b(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{4})\b/', $t, $m)) return [$mk($m[3], $m[2], $m[1]), $m[0]];
        return ['', ''];
    }

    /** Plain English: the details in what was said. ['n' => traveller, field => value..., 'bad' => what could not be read]. */
    private static function fcParse(string $t, array $nx, array $fc): array
    {
        $k = (string)$nx['k'];
        $pax = (array)($fc['pax'] ?? []);
        $f = ['n' => max(1, (int)($nx['n'] ?? 1))];
        // another traveller named: "adult 2", "the second traveller", "child one"
        $ord = ['one' => 1, 'first' => 1, '1' => 1, 'two' => 2, 'second' => 2, '2' => 2, 'three' => 3, 'third' => 3, '3' => 3, 'four' => 4, 'fourth' => 4, '4' => 4];
        if (preg_match('/\b(adult|child|infant)\s+(one|two|three|four|[1-4])\b|\b(first|second|third|fourth)\s+(adult|child|infant|traveller|passenger)\b|\b(traveller|passenger)\s+(one|two|three|four|[1-4])\b/', $t, $m)) {
            $kind = $m[1] ?: ($m[4] ?? '') ?: ($m[5] ?? '');
            $num = $ord[$m[2] ?: ($m[3] ?? '') ?: ($m[6] ?? '')] ?? 1;
            $type = ['adult' => 'ADT', 'child' => 'CHD', 'infant' => 'INF'][$kind] ?? '';
            $seen = 0;
            foreach ($pax as $idx => $p) {
                if ($type === '' ? ++$seen === $num : (($p['type'] ?? '') === $type && ++$seen === $num)) { $f['n'] = $idx + 1; break; }
            }
        } elseif (in_array($k, ['phone', 'email', 'confirm'], true)) {
            $f['n'] = 1; // a correction without a traveller named: the first traveller
        }
        $rest = $t;
        // email
        if ($k === 'email' || preg_match('/@|\b(email|e-mail|mail id|gmail|yahoo|hotmail|outlook|rediffmail|icloud|dot com)\b/', $t)) {
            $s = $t;
            if (preg_match('/\b(?:email|e-mail|mail)(?:\s+(?:id|address))?\s*(?:is|to|:)?\s+(.+)$/', $s, $m)) $s = $m[1];
            elseif (preg_match('/([^,]*(?:@|\bat\b)[^,]*)/', $s, $m)) $s = $m[1];
            $s = (string)preg_replace('/\b(it is|its|it\'s|my|is|please|the|okay|ok|and|to|change|update|new)\b/', ' ', $s);
            $s = (string)preg_replace('/\s+at\s+the\s+rate\s+(of\s+)?|\s+at\s+/', '@', ' ' . $s . ' ');
            $s = (string)preg_replace(['/\s*\bdot\b\s*/', '/\s*\bunderscore\b\s*/', '/\s*\b(dash|hyphen)\b\s*/'], ['.', '_', '-'], $s);
            $s = rtrim((string)preg_replace('/\s+/', '', $s), '.');
            if (preg_match('/[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/', $s, $m) && self::fcEmail($m[0]) !== '') {
                $f['email'] = self::fcEmail($m[0]);
                $rest = str_replace($m[0], ' ', $rest);
            } elseif ($k === 'email') {
                $f['bad'] = 'email';
            }
        }
        // a date: date of birth or passport expiry (a month typed with a typo is read as that month)
        $rest = self::fcMonthFix($rest);
        [$iso, $raw] = self::fcDate($rest);
        if ($raw !== '') {
            $rest = str_replace($raw, ' ', $rest);
            $isExp = $k === 'expiry' || preg_match('/\b(expir\w*|valid|validity)\b/', $t);
            $isDob = $k === 'dob' || preg_match('/\b(born|birth|dob|birthday)\b/', $t);
            if ($iso === '') { if ($k === 'dob' || $k === 'expiry') $f['bad'] = 'date'; }
            elseif ($isExp && !preg_match('/\b(born|birth|dob|birthday)\b/', $t)) $f['document_expiry'] = $iso;
            elseif ($isDob) $f['birthday'] = $iso;
        } elseif (($k === 'dob' || $k === 'expiry') && preg_match('/\d/', $t)) {
            $f['bad'] = 'date';
        }
        // mobile number
        $num = self::fcDigitWords($rest);
        $digits = preg_match_all('/\d/', $num);
        if ($k === 'phone' || preg_match('/\b(mobile|phone|contact number|cell)\b/', $t) || $digits >= 10) {
            $p = self::fcPhone($num);
            if ($p !== '') { $f['phone'] = $p; $rest = (string)preg_replace('/[\d\s+-]{10,}/', ' ', $rest); }
            elseif ($k === 'phone' && $digits > 0) $f['bad'] = 'phone';
        }
        // passport number
        if ($k === 'passport' || preg_match('/\bpassport (number|no)\b/', $t)) {
            $s = (string)preg_replace('/\b(passport|number|no|is|my|it|its|the|and)\b/', ' ', self::fcDigitWords($rest));
            $s = strtoupper((string)preg_replace('/[^a-z0-9]/', '', $s));
            if (preg_match('/^[A-Z0-9]{5,15}$/', $s) && preg_match('/\d/', $s)) $f['document_number'] = $s;
            elseif ($k === 'passport') $f['bad'] = 'passport';
        }
        // nationality (said on its own, or with "nationality")
        $nat = preg_match('/\b(nationality|citizen|national)\b/', $t) || count(explode(' ', $t)) <= 3;
        if ($nat) foreach (self::FC_NATIONS as $w => $code) if (preg_match('/\b' . $w . '\b/', $t)) { $f['nationality'] = $code; break; }
        // title / gender
        if (preg_match('/\b(mrs|missus)\b/', $t)) $f['title'] = 'MRS';
        elseif (preg_match('/\b(ms|miss)\b/', $t)) $f['title'] = 'MS';
        elseif (preg_match('/\b(mr|mister|master)\b/', $t)) $f['title'] = 'MR';
        if (preg_match('/\b(female|woman|lady|girl|mahila)\b/', $t)) $f['gender'] = 'F';
        elseif (preg_match('/\b(male|man|boy|gent|gentleman|purush)\b/', $t)) $f['gender'] = 'M';
        // the name (also spelt letter by letter: "D A L A B A N J A N", "d-a-l-a-b-a-n-j-a-n", "spelling is ...")
        $spellSaid = (bool)preg_match('/\bspel(?:l|ls|ling|t|led)\b/', $t);
        $letters = !isset($f['email']) && preg_match('/\b[a-z](?:[\s.-]+[a-z]\b){2,}/', $t);
        if (in_array($k, ['name', 'last'], true) || preg_match('/\b(name|surname)\b/', $t) || $spellSaid || ($k === 'confirm' && $letters)) {
            $s = ' ' . (string)preg_replace('/[^a-z\' -]/', ' ', $rest) . ' ';
            $joined = self::fcJoinLetters($s);
            $spelt = $joined !== $s;
            $s = $joined;
            $first = ''; $last = '';
            // "last name is / as / was / should be X" ("as" is often how "is" is heard): the linking word is never the name
            $link = '(?:(?:is|as|was|its|it\'s|it is|should be|will be|to|of|spelling|spelt|spelled|spells|spell|letters)\s+)*';
            if (preg_match('/\b(?:last name|surname)\s*' . $link . '(?!(?:is|as|was|its|to|of|and)\b)([a-z][a-z\'-]+)/', $s, $m)) $last = $m[1];
            if (preg_match('/\bfirst name\s*' . $link . '(?!(?:is|as|was|its|to|of|and)\b)([a-z][a-z\'-]+(?:\s+(?!and\b|last\b|surname\b)[a-z][a-z\'-]+)?)/', $s, $m)) $first = $m[1];
            if ($first === '' && $last === '') {
                $s = preg_split('/\b(born|birth|date|dob|mobile|phone|number|email|mail|nationality|passport|male|female)\b/', $s)[0];
                $s = (string)preg_replace('/\b(my|full|name|names|is|as|was|it|its|it\'s|i|am|i\'m|this|that|the|traveller|passenger|of|adult|child|infant|'
                    . 'first|last|surname|mrs|missus|ms|miss|mr|mister|master|yes|ok|okay|sure|please|hello|hi|so|well|um|uh|her|his|he|she|and|change|to|'
                    . 'update|correct|should|be|a|one|two|three|sir|madam|ji|spell|spells|spelling|spelt|spelled|letter|letters|by|no|not|wrong|right)\b/', ' ', $s);
                $w = array_values(array_filter(preg_split('/\s+/', trim($s)) ?: [], function ($x) { return (bool)preg_match('/^[a-z][a-z\'-]{1,29}$/', $x); }));
                if (count($w) >= 1 && count($w) <= 4) {
                    $p = (array)($pax[$f['n'] - 1] ?? []);
                    $curF = strtolower(trim((string)($p['first_name'] ?? '')));
                    $curL = strtolower(trim((string)($p['last_name'] ?? '')));
                    if ($k === 'last' && count($w) === 1) $last = $w[0];
                    elseif (count($w) === 1 && $k !== 'name' && ($curF !== '' || $curL !== '')) {
                        // a fix of one name ("spelling is D A L A B A N J A N"): the part it is closest to, the surname when unsure
                        $dF = $curF === '' ? 99 : levenshtein($w[0], $curF) / max(strlen($curF), 1);
                        $dL = $curL === '' ? 99 : levenshtein($w[0], $curL) / max(strlen($curL), 1);
                        if ($dF < $dL) $first = $w[0]; else $last = $w[0];
                    }
                    elseif (count($w) === 1) $first = $w[0];
                    else { $last = array_pop($w); $first = implode(' ', $w); }
                }
            }
            if ($first !== '') $f['first_name'] = ucwords($first);
            if ($last !== '') $f['last_name'] = ucwords($last);
            if ($spelt && ($first !== '' || $last !== '')) $f['spelled'] = 1;
        }
        return $f;
    }

    /** Letters said one by one joined into the word: " d a l a b a n j a n " / "d-a-l-a" -> "dalabanjan" (3 letters or more; "double n" -> "nn"). */
    private static function fcJoinLetters(string $s): string
    {
        $s = (string)preg_replace('/\bdouble\s+([a-z])\b/', '$1 $1', $s);
        return (string)preg_replace_callback('/\b[a-z](?:[\s-]+[a-z]\b){2,}/', function ($m) {
            return (string)preg_replace('/[\s-]+/', '', $m[0]);
        }, $s);
    }

    /**
     * A name heard a little wrong while the email holds it right: "Dalvanjan" + rajdalabanjan@gmail.com -> "Dalabanjan".
     * Only a word of 5 letters or more, with the same first and last letter, at most 2 letters off (1 for a short word).
     * '' when nothing needs fixing.
     */
    private static function fcNameFromEmail(string $name, string $email): string
    {
        $local = strtolower((string)strstr($email, '@', true));
        $parts = preg_split('/[^a-z]+/', $local, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        if (!$parts) return '';
        $changed = false;
        $out = [];
        foreach (preg_split('/\s+/', trim($name)) ?: [] as $w) {
            $lw = strtolower($w);
            $len0 = strlen($lw);
            $best = ''; $bd = 99;
            if ($len0 >= 5 && preg_match('/^[a-z]+$/', $lw)) {
                foreach ($parts as $p) {
                    if (strpos($p, $lw) !== false) { $best = ''; $bd = 0; break; } // the email spells it the same way
                    for ($len = $len0 - 2; $len <= $len0 + 2; $len++) {
                        for ($s = 0; $s + $len <= strlen($p); $s++) {
                            $c = substr($p, $s, $len);
                            if ($c[0] !== $lw[0] || substr($c, -1) !== substr($lw, -1)) continue;
                            $d = levenshtein($lw, $c);
                            if ($d < $bd) { $bd = $d; $best = $c; }
                        }
                    }
                }
            }
            if ($best !== '' && $bd >= 1 && $bd <= min(2, intdiv($len0, 4))) { $out[] = ucfirst($best); $changed = true; }
            else $out[] = $w;
        }
        return $changed ? implode(' ', $out) : '';
    }

    /** Hindi / unclear speech: one small AI call reads the details. Null when the AI is busy. */
    private static function fcExtract(string $heard, array $nx): ?array
    {
        $today = (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
        $sys = 'You read what a customer said on a flight booking page (Hindi, Hinglish or English) and pull out the traveller details. '
            . 'Reply only JSON: {"first_name":"","last_name":"","title":"","gender":"","birthday":"","phone":"","email":"","nationality":"","document_number":"",'
            . '"document_expiry":"","yes":false,"no":false,"question":false,"english":""}. '
            . 'Names in English letters (transliterate, e.g. "राज कुमार शर्मा" -> first_name "Raj Kumar", last_name "Sharma"). title: MR, MRS, MS, MISS or "". '
            . 'gender: M, F or "" (पुरुष/लड़का = M, महिला/लड़की = F). Dates as YYYY-MM-DD. phone: the 10 digits. email in lowercase (spoken "at" = @, "dot" = .). '
            . 'nationality: 2-letter country code. yes / no: the customer agrees / disagrees. question: true if they asked a question instead of giving details. '
            . 'english: what they said, in English. Use "" for anything not said. Never invent details.';
        $out = self::chat($sys, 'THE ASSISTANT ASKED FOR: ' . $nx['k'] . "\nTODAY: " . $today . "\nCUSTOMER SAID: " . $heard, 260);
        return is_array($out) ? $out : null;
    }

    /** The AI's details, checked like the form checks them. */
    private static function fcClean(array $a, array $nx, array $fc): array
    {
        $f = ['n' => max(1, (int)($nx['n'] ?? 1))];
        if (in_array($nx['k'], ['phone', 'email', 'confirm'], true)) $f['n'] = 1;
        foreach (['first_name', 'last_name'] as $k) {
            $v = trim((string)preg_replace('/\s+/', ' ', (string)($a[$k] ?? '')));
            if (preg_match('/^[A-Za-z][A-Za-z \'-]{0,39}$/', $v)) $f[$k] = ucwords(strtolower($v));
        }
        $title = strtoupper(trim((string)($a['title'] ?? '')));
        if (in_array($title, ['MR', 'MRS', 'MS', 'MISS'], true)) $f['title'] = $title;
        $g = strtoupper(trim((string)($a['gender'] ?? '')));
        if ($g === 'M' || $g === 'F') $f['gender'] = $g;
        foreach (['birthday', 'document_expiry'] as $k) {
            $v = trim((string)($a[$k] ?? ''));
            if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1])) $f[$k] = $v;
        }
        if (($p = self::fcPhone((string)($a['phone'] ?? ''))) !== '') $f['phone'] = $p;
        if (($e = self::fcEmail((string)($a['email'] ?? ''))) !== '') $f['email'] = $e;
        $nat = strtoupper(trim((string)($a['nationality'] ?? '')));
        if (in_array($nat, self::FC_CODES, true)) $f['nationality'] = $nat;
        $doc = strtoupper((string)preg_replace('/[^A-Za-z0-9]/', '', (string)($a['document_number'] ?? '')));
        if (preg_match('/^[A-Z0-9]{5,15}$/', $doc)) $f['document_number'] = $doc;
        return $f;
    }

    /** "scroll down", "go up", "to the top", "neeche karo", "और दिखाओ": 'down', 'up', 'top' or 'bottom'; '' when it is not a scroll. */
    private static function scrollDir(string $said): string
    {
        $ts = trim((string)preg_replace('/\s+/u', ' ', mb_strtolower((string)preg_replace('/[^\p{L}\p{M}\p{N}\' ]+/u', ' ', $said))));
        if (!preg_match('/^(please )?scroll( the page)?( down| up| to the top| to the bottom)?( please)?$|^(go |move )?(down|up)( please)?$|^(go to |scroll to )?(the )?(top|bottom)$'
            . '|neeche (karo|jao)|niche (karo|jao)|upar (karo|jao)|नीचे (करो|जाओ|कीजिए)|ऊपर (करो|जाओ|कीजिए)|^नीचे$|^ऊपर$|aur dikhao|और दिखाओ|sabse (upar|neeche)|सबसे (ऊपर|नीचे)/u', $ts)) return '';
        if (preg_match('/\btop\b|sabse upar|सबसे ऊपर/u', $ts)) return 'top';
        if (preg_match('/\bbottom\b|sabse neeche|सबसे नीचे/u', $ts)) return 'bottom';
        return preg_match('/\bup\b|upar|ऊपर/u', $ts) ? 'up' : 'down';
    }

    // ---------- Jenny and self-drive cars: the cars list, a car's page, and its booking form (the same way as flights) ----------

    /**
     * Jenny on the car booking form (the booking window of a self-drive car). The page sends what the form holds; she fills
     * in what the customer said (the flight form's readers for name, mobile, email and date of birth: no AI for plain
     * English) and asks for the next missing detail: full name, mobile, email, date of birth, driving licence. The pickup /
     * drop place, time and dates can be changed at any time. Then she reads it all back, and "yes" right after that read-back
     * opens the payment step. She never pays and never confirms: the customer pays by UPI, types the UTR and presses
     * Confirm and Reserve Booking. Returns null for a question (the normal assistant answers it from the page).
     */
    private static function carCheckout(string $heard, array $cb, string $sttLang, string $conv, string $lastAct = ''): ?array
    {
        $words = count(preg_split('/\s+/u', trim($heard)) ?: []);
        // plain English ("August 9, 2004", "book"): English, even if Whisper guessed Hindi or the chat was Hindi before
        $en = in_array(strtolower($sttLang), ['', 'english', 'hindi'], true) && self::saysEnglish($heard);
        $hi = (bool)preg_match('/[\x{0900}-\x{097F}]/u', $heard) || (!$en && (strtolower($sttLang) === 'hindi' || ($words <= 3 && strtolower($conv) === 'hi')));
        $ascii = !preg_match('/[^\x00-\x7F]/', $heard);
        $t = strtolower(trim((string)preg_replace('/\s+/u', ' ', $heard)));
        $t = trim((string)preg_replace('/\s+/', ' ', (string)preg_replace('/[!,;]+/', ' ', $t)));
        $pick = function (string $en, string $hiText) use ($hi) { return $hi ? $hiText : $en; };
        $done = function (string $reply, array $action = ['type' => 'none'], string $english = '') use ($hi, $heard, $ascii) {
            return ['english' => $english !== '' ? $english : ($ascii ? $heard : ''), 'lang' => $hi ? 'hi-IN' : 'en-IN', 'reply' => $reply, 'action' => $action];
        };
        if (!empty($cb['booked'])) return null; // the booking is done: only questions now
        $step = strtoupper((string)($cb['step'] ?? 'DETAILS'));
        if (preg_match('/\b(go back|back to (the )?(cars?|details|form)|previous (page|step)|change (the )?car|another car|different car|close (the |this )?(booking|form|window))\b|^back$|वापस/u', $t)) {
            return $step === 'PAYMENT'
                ? $done($pick('Going back to your details.', 'आपकी जानकारी पर वापस जा रही हूँ।'), ['type' => 'back'])
                : $done($pick('Closing the booking form.', 'बुकिंग फ़ॉर्म बंद कर रही हूँ।'), ['type' => 'back']);
        }
        if (($dir = self::scrollDir($t)) !== '') return $done('', ['type' => 'scroll', 'dir' => $dir]);

        if ($step === 'PAYMENT') {
            // the payment step: she explains it and reads the booking back; the customer pays and confirms
            $btn = 'Confirm and Reserve Booking';
            $how = !empty($cb['upi'])
                ? $pick('pay with the UPI QR, type the 12-digit UTR number, tick the cancellation policy box, and press ' . $btn . ' yourself.',
                    'UPI QR से पेमेंट कीजिए, 12 अंकों का UTR नंबर लिखिए, कैंसलेशन पॉलिसी वाला बॉक्स टिक कीजिए, और ' . $btn . ' बटन खुद दबाइए।')
                : $pick('read the cancellation policy, tick its box, and press ' . $btn . ' yourself. Our team will send you the payment details.',
                    'कैंसलेशन पॉलिसी पढ़कर उसका बॉक्स टिक कीजिए, और ' . $btn . ' बटन खुद दबाइए। पेमेंट की जानकारी हमारी टीम भेजेगी।');
            if (preg_match('/\b(details?|summary|review|read|check|show|total|price|amount)\b|डिटेल|विवरण|कुल/u', $t)
                && !preg_match('/\b(pay|confirm|deposit|refund\w*|cancel\w*|fuel|km|kilomet\w*|licen[cs]e|insurance)\b|पेमेंट|रिफंड/u', $t)) {
                return $done(self::cbSummary($cb, $hi) . ' ' . $pick('To book, ', 'बुक करने के लिए ') . $how);
            }
            if ($ascii && preg_match(self::SAY_QUESTION, $t) && !preg_match('/^(can|could|will) you (please )?(pay|confirm|book|reserve)/', $t)) return null;
            if (preg_match('/\b(pay|paid|book|booking|confirm|reserve|proceed|go ahead|finish)\b|पेमेंट|भुगतान|बुक|कन्फ़?र्म/u', $t) || ($words <= 3 && preg_match(self::SAY_YES, $t))) {
                return $done($pick('For your safety, I never pay or confirm for you. Please ', 'आपकी सुरक्षा के लिए मैं कभी पेमेंट या कन्फ़र्म नहीं करती। कृपया ') . $how);
            }
            return null; // anything else: the assistant answers it from the page
        }

        $nx = self::cbNext($cb);
        $readBack = $lastAct === 'car_ask'; // her last line was the read-back ("... Shall I open the payment step?")
        // the trip: pickup / drop place, time and dates ("pickup at Mopa airport at 9 am", "drop at Calangute", "10 to 12 January")
        $f = self::cbTrip($t, $cb);
        $tripSaid = (bool)array_diff_key($f, ['bad' => 1]);
        if (!$tripSaid && !isset($f['bad']) && $nx['k'] === 'confirm') {
            // "yes" right after her read-back: the payment step opens (the customer still pays and confirms there)
            if ($readBack && $words <= 8 && preg_match(self::SAY_YES, $t) && !preg_match(self::SAY_NO, $t)) {
                return $done($pick('Opening the payment step.', 'पेमेंट वाला स्टेप खोल रही हूँ।'), ['type' => 'car_continue']);
            }
            if ($readBack && $words <= 4 && preg_match(self::SAY_NO, $t)) {
                return $done($pick('Tell me what to change, for example, change the pickup time.', 'बताइए क्या बदलना है, जैसे पिकअप का समय बदलो।'));
            }
            // "read the details", "ok", "book it", "continue" (no read-back just before): she reads it all back first
            if (($words <= 4 && preg_match(self::SAY_YES, $t) && !preg_match(self::SAY_NO, $t))
                || (preg_match('/\b(details?|summary|review|read|check|book|booking|pay|payment|continue|proceed|next)\b|डिटेल|बुक|पेमेंट|आगे/u', $t) && !preg_match(self::SAY_QUESTION, $t))) {
                return $done(self::cbAsk($nx, $cb, $hi), self::cleanAction(['type' => 'car_ask']));
            }
        }
        if (!$tripSaid && !isset($f['bad']) && $ascii && preg_match(self::SAY_QUESTION, $t) && !preg_match('/^(is|it is|it\'s)\b.*\d/', $t)) return null; // a question
        if (!$tripSaid && !isset($f['bad']) && $ascii && $words <= 3 && preg_match(self::SAY_YES, $t)) return $done(self::cbAsk($nx, $cb, $hi)); // "ok": ask again

        // the customer's details (the flight form's readers); Hindi or unclear speech: one small AI call
        $english = '';
        if ($ascii) $f += self::cbParse($t, $nx, $tripSaid);
        if ($f === []) {
            $ai = self::cbExtract($heard, $nx);
            if ($ai === null) return $done($pick('Sorry, I did not get that. ', 'माफ़ कीजिए, मैं समझ नहीं पाई। ') . self::cbAsk($nx, $cb, $hi));
            $english = mb_substr(trim((string)($ai['english'] ?? '')), 0, 200);
            if (!empty($ai['question'])) return null;
            if ($nx['k'] === 'confirm' && !empty($ai['yes'])) {
                return $readBack ? $done($pick('Opening the payment step.', 'पेमेंट वाला स्टेप खोल रही हूँ।'), ['type' => 'car_continue'], $english)
                    : $done(self::cbAsk($nx, $cb, $hi), self::cleanAction(['type' => 'car_ask']), $english);
            }
            if ($nx['k'] === 'confirm' && !empty($ai['no'])) return $done($pick('Tell me what to change, for example, change the pickup time.', 'बताइए क्या बदलना है, जैसे पिकअप का समय बदलो।'), ['type' => 'none'], $english);
            $f = self::cbClean($ai);
        }
        $bad = (string)($f['bad'] ?? '');
        unset($f['bad']);
        if (isset($f['dob']) && ($why = self::cbDobCheck((string)$f['dob'], (string)($cb['pickup_date'] ?? ''))) !== '') { unset($f['dob']); $bad = $why; }
        if (!$f) {
            return $done($bad !== '' ? self::cbBad($bad, $hi) : $pick('Sorry, I did not get that. ', 'माफ़ कीजिए, मैं समझ नहीं पाई। ') . self::cbAsk($nx, $cb, $hi), ['type' => 'none'], $english);
        }
        // what is still missing once these are filled in
        $cb2 = $cb;
        foreach (['name', 'phone', 'email', 'dob', 'license'] as $k) if (isset($f[$k])) { $cb2[$k] = $f[$k]; $cb2[$k . '_ok'] = true; }
        foreach (['pickup_loc', 'drop_loc', 'pickup_time', 'drop_time', 'pickup_date', 'drop_date'] as $k) if (isset($f[$k])) $cb2[$k] = $f[$k];
        $nx2 = self::cbNext($cb2);
        $datesNew = isset($f['pickup_date']) || isset($f['drop_date']);
        $head = '';
        if ($datesNew) {
            $head = $pick('Changing the rental dates to ' . self::stayRange((string)$cb2['pickup_date'], (string)$cb2['drop_date']) . '. The total will update on the screen. ',
                'रेंटल की तारीखें बदल रही हूँ। कुल रकम स्क्रीन पर बदल जाएगी। ');
        } elseif ($tripSaid) {
            $head = $pick('Okay, changed. ', 'ठीक है, बदल दिया। ');
        } elseif ($nx2['k'] !== $nx['k'] && $nx2['k'] !== 'confirm') {
            $head = $pick('Thank you. ', 'धन्यवाद। '); // only when this answer moved the form on
        }
        $ask = false;
        if ($bad !== '') $reply = $head . self::cbBad($bad, $hi);
        elseif ($nx2['k'] === 'confirm' && ($datesNew || $tripSaid)) $reply = $head . $pick('When you are ready, say read the details.', 'तैयार हों तो बोलिए डिटेल पढ़ो।');
        else { $reply = $head . self::cbAsk($nx2, $cb2, $hi); $ask = $nx2['k'] === 'confirm'; }
        return $done($reply, self::cleanAction(['type' => $ask ? 'car_ask' : 'car_form'] + $f), $english);
    }

    /** The next detail the car form still needs (the page's own checks say what is filled): name, mobile, email, date of birth, licence. */
    private static function cbNext(array $cb): array
    {
        if (empty($cb['name_ok'])) return ['k' => 'name'];
        if (empty($cb['phone_ok'])) return ['k' => 'phone'];
        if (empty($cb['email_ok'])) return ['k' => 'email'];
        if (empty($cb['dob_ok'])) return ['k' => 'dob'];
        if (empty($cb['license_ok']) && empty($cb['driver'])) return ['k' => 'license']; // with a driver the licence is not needed
        return ['k' => 'confirm'];
    }

    /** Jenny's question for the next car form detail (fixed words, English or Hindi); everything there: the read-back. */
    private static function cbAsk(array $nx, array $cb, bool $hi): string
    {
        switch ($nx['k']) {
            case 'name': return $hi ? 'अपना पूरा नाम बताइए, जैसा ड्राइविंग लाइसेंस पर लिखा है।' : 'Please tell me your full name, as on your driving licence.';
            case 'phone': return $hi ? 'आपका 10 अंकों का मोबाइल नंबर क्या है?' : 'What is your 10-digit mobile number?';
            case 'email': return $hi ? 'और आपका ईमेल? जैसे, rahul at gmail dot com.' : 'And your email address? For example, rahul at gmail dot com.';
            case 'dob': return $hi ? 'आपकी जन्म तारीख क्या है? जैसे, 5 मई 1995.' : 'What is your date of birth? For example, 5 May 1995.';
            case 'license': return $hi ? 'आपका ड्राइविंग लाइसेंस नंबर क्या है? एक-एक अक्षर धीरे बोलिए।' : 'What is your driving licence number? Please say it slowly, letter by letter.';
        }
        return ($hi ? 'एक बार जाँच लेती हूँ। ' : 'Let me check. ') . self::cbSummary($cb, $hi) . ($hi ? ' क्या मैं पेमेंट वाला स्टेप खोलूँ?' : ' Shall I open the payment step?');
    }

    /** The car booking in words: car, dates and times, days, places, total, name, mobile, email (mobile / email spoken, shown written). */
    private static function cbSummary(array $cb, bool $hi): string
    {
        $day = function (string $d) use ($hi) {
            return preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m) ? (int)$m[3] . ' ' . ($hi ? self::FC_MONTHS_HI[(int)$m[2]] : self::FC_MONTHS_EN[(int)$m[2]]) : '';
        };
        $clock = function (string $x) { return preg_match('/^0?(\d{1,2}):00 (AM|PM)$/', $x, $m) ? $m[1] . ' ' . $m[2] : $x; };
        // "Goa Airport (Dabolim - GOI)" -> "Goa Airport, Dabolim"; "Madgaon Railway Station (MAO)" -> "Madgaon Railway Station"
        $place = function (string $x) {
            $x = (string)preg_replace('/\s*-\s*[A-Z]{2,4}\)/', ')', $x);
            $x = (string)preg_replace('/\s*\([A-Z]{2,4}\)/', '', $x);
            return trim(str_replace([')', ' / '], ['', ' or '], (string)preg_replace('/\s*\(\s*/', ', ', $x)));
        };
        $car = trim((string)($cb['car'] ?? ''));
        $days = max(1, (int)($cb['days'] ?? 1));
        $from = trim($day((string)($cb['pickup_date'] ?? '')) . ' ' . $clock((string)($cb['pickup_time'] ?? '')));
        $to = trim($day((string)($cb['drop_date'] ?? '')) . ' ' . $clock((string)($cb['drop_time'] ?? '')));
        $pl = $place((string)($cb['pickup_loc'] ?? ''));
        $dl = $place((string)($cb['drop_loc'] ?? ''));
        $total = (int)($cb['total'] ?? 0);
        $phoneRaw = self::fcPhone((string)($cb['phone'] ?? ''));
        $mailRaw = self::fcEmail((string)($cb['email'] ?? ''));
        $phone = implode(' ', str_split($phoneRaw));
        $mail = str_replace(['@', '.'], [' at ', ' dot '], $mailRaw);
        if ($phoneRaw !== '') self::$fcShowMap[$phone] = $phoneRaw;
        if ($mailRaw !== '') self::$fcShowMap[$mail] = $mailRaw;
        $name = trim((string)($cb['name'] ?? ''));
        if ($hi) {
            return trim(($car !== '' ? $car . ', ' : '') . $from . ' से ' . $to . ' तक, ' . $days . ' दिन।'
                . ($pl !== '' ? ' पिकअप ' . $pl . ($dl !== '' && $dl !== $pl ? ', ड्रॉप ' . $dl : ', ड्रॉप वहीं') . '।' : '')
                . ($total > 0 ? ' कुल ' . number_format($total) . ' रुपये।' : '') . ($name !== '' ? ' नाम ' . $name . '।' : '')
                . ($phone !== '' ? ' मोबाइल ' . $phone . '।' : '') . ($mail !== '' ? ' ईमेल ' . $mail . '।' : ''));
        }
        return trim(($car !== '' ? $car . ', ' : '') . 'from ' . $from . ' to ' . $to . ', ' . $days . ($days === 1 ? ' day.' : ' days.')
            . ($pl !== '' ? ' Pickup at ' . $pl . ($dl !== '' && $dl !== $pl ? ', drop at ' . $dl : ', drop at the same place') . '.' : '')
            . ($total > 0 ? ' Total ' . number_format($total) . ' rupees.' : '') . ($name !== '' ? ' Name ' . $name . '.' : '')
            . ($phone !== '' ? ' Mobile ' . $phone . '.' : '') . ($mail !== '' ? ' Email ' . $mail . '.' : ''));
    }

    /**
     * The trip in what was said on the car form: pickup / drop place and time, rental dates. A place, time or date belongs
     * to the last "pickup" / "drop" word before it ("pickup at Mopa at 9 am, drop at Calangute"). 'bad' => why one could not be used.
     */
    private static function cbTrip(string $t, array $cb): array
    {
        $f = [];
        $marks = [];
        if (preg_match_all('/\b(pick ?up|pickup|collect|start|deliver\w*|from)\b|पिकअप|पिक अप/u', $t, $m, PREG_OFFSET_CAPTURE)) foreach ($m[0] as $x) $marks[] = [(int)$x[1], 'pickup'];
        if (preg_match_all('/\b(drop|drop ?off|return|returning|leave)\b|ड्रॉप|वापसी/u', $t, $m, PREG_OFFSET_CAPTURE)) foreach ($m[0] as $x) $marks[] = [(int)$x[1], 'drop'];
        usort($marks, function ($a, $b) { return $a[0] <=> $b[0]; });
        $both = (bool)preg_match('/\b(pick ?up and drop|pickup and drop|pick ?up \& drop|both)\b|पिकअप और ड्रॉप/u', $t);
        $whose = function (int $pos) use ($marks, $both): string {
            if ($both) return 'both';
            $w = '';
            foreach ($marks as [$p, $k]) { if ($p <= $pos) $w = $k; else break; }
            if ($w === '') foreach ($marks as [$p, $k]) if ($p > $pos) { $w = $k; break; } // "Mopa for pickup"
            return $w;
        };
        // places: the form's own options ("Mopa airport" is one place)
        $places = [];
        foreach (self::CAR_PLACES as $w => $opt) {
            $re = preg_match('/^[a-z ]+$/', $w) ? '/\b' . $w . '\b/u' : '/' . preg_quote($w, '/') . '/u';
            if (!preg_match($re, $t, $m, PREG_OFFSET_CAPTURE)) continue;
            $pos = (int)$m[0][1];
            foreach ($places as $x) if ($x[1] === $opt || abs($x[0] - $pos) < 14) continue 2;
            $places[] = [$pos, $opt];
        }
        foreach ($places as [$pos, $opt]) {
            $k = $whose($pos);
            if ($k === 'both') { $f['pickup_loc'] = $opt; $f['drop_loc'] = $opt; }
            elseif ($k !== '' && !isset($f[$k . '_loc'])) $f[$k . '_loc'] = $opt;
        }
        if (preg_match('/\bsame (place|spot|location|point)\b|वहीं|उसी जगह/u', $t) && preg_match('/\b(drop|return)\b|ड्रॉप|वापसी/u', $t) && !isset($f['drop_loc'])) {
            $same = (string)($f['pickup_loc'] ?? ($cb['pickup_loc'] ?? ''));
            if (in_array($same, self::CAR_PLACES, true)) $f['drop_loc'] = $same;
        }
        // times: "9 am", "6 in the evening", "at 10", "सुबह 9 बजे" (the form has 8 AM to 9 PM, on the hour)
        $times = [];
        if (preg_match_all('/(?:(सुबह|शाम|दोपहर|रात)\s*)?\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\b\.?|p\.?\s?m\b\.?|o\'?clock|in the morning|in the afternoon|in the evening|at night|baje|बजे)/u', $t, $mm, PREG_SET_ORDER | PREG_OFFSET_CAPTURE)) {
            foreach ($mm as $m) $times[] = [(int)$m[2][1], (int)$m[2][0], (($m[1][0] ?? '') . ' ' . ($m[4][0] ?? ''))];
        }
        if (preg_match_all('/\b(?:at|time(?: is| to)?)\s+(\d{1,2})(?:[:.]\d{2})?\b(?!\s*(?:st|nd|rd|th|days?|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|a\.?\s?m|p\.?\s?m|o\'?clock|in the|at night|baje))/u', $t, $mm, PREG_SET_ORDER | PREG_OFFSET_CAPTURE)) {
            foreach ($mm as $m) $times[] = [(int)$m[1][1], (int)$m[1][0], ''];
        }
        usort($times, function ($a, $b) { return $a[0] <=> $b[0]; });
        $clock = function (int $h, string $cue): string {
            if (preg_match('/a\.?\s?m|morning|सुबह/u', $cue)) { if ($h === 12) $h = 0; }
            elseif (preg_match('/p\.?\s?m|afternoon|evening|night|शाम|दोपहर|रात/u', $cue)) { if ($h < 12) $h += 12; }
            elseif ($h >= 1 && $h <= 7) $h += 12; // "at 6", "6 o'clock": the desk is open 8 am to 9 pm, so the evening
            if ($h < 8 || $h > 21) return '';
            return sprintf('%02d:00 %s', ($h % 12) ?: 12, $h >= 12 ? 'PM' : 'AM');
        };
        $hasDrop = (bool)array_filter($marks, function ($x) { return $x[1] === 'drop'; });
        foreach ($times as $i => [$pos, $h, $cue]) {
            $v = $clock($h, $cue);
            if ($v === '') { $f['bad'] = 'time'; continue; }
            $k = $whose($pos);
            if (count($times) === 2 && !$hasDrop) $k = $i === 0 ? 'pickup' : 'drop'; // "10 am to 6 pm", "from 10 am to 6 pm"
            if ($k === 'both') $k = 'pickup';
            if ($k !== '' && !isset($f[$k . '_time'])) $f[$k . '_time'] = $v;
        }
        // rental dates (a date with a year, or with "born", is a date of birth, not the trip)
        if (!preg_match('/\b(born|birth|dob|birthday)\b|जन्म/u', $t)) {
            $tt = self::fcMonthFix($t);
            $mon = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
            $noYear = '(?!,?\s*\d{4})';
            $mo = function (string $x) { return self::FC_MONTHS[substr($x, 0, 3)] ?? 0; };
            $today = (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
            $pk = ''; $dr = '';
            if (preg_match('/\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+(?:of\s+)?' . $mon . ')?(?:\s+(?:to|till|until)\s+|\s*-\s*)(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?' . $mon . '\b' . $noYear . '/u', $tt, $m)) {
                $m2 = $mo($m[4]); $m1 = ($m[2] ?? '') !== '' ? $mo($m[2]) : $m2;
                $pk = self::cbNextDay((int)$m[1], $m1, $today);
                $dr = self::cbNextDay((int)$m[3], $m2, $pk !== '' ? $pk : $today);
            } elseif (preg_match('/\b' . $mon . '\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(?:to|till|until)\s+|\s*-\s*)(?:' . $mon . '\s+)?(\d{1,2})(?:st|nd|rd|th)?\b' . $noYear . '/u', $tt, $m)) {
                $m1 = $mo($m[1]); $m2 = ($m[3] ?? '') !== '' ? $mo($m[3]) : $m1;
                $pk = self::cbNextDay((int)$m[2], $m1, $today);
                $dr = self::cbNextDay((int)$m[4], $m2, $pk !== '' ? $pk : $today);
            } elseif (preg_match_all('/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?' . $mon . '\b' . $noYear . '|\b' . $mon . '\s+(\d{1,2})(?:st|nd|rd|th)?\b' . $noYear . '/u', $tt, $mm, PREG_SET_ORDER | PREG_OFFSET_CAPTURE)) {
                // one date: the drop date after "drop" / "return", else the pickup date
                foreach ($mm as $m) {
                    $one = ($m[1][0] ?? '') !== '' ? self::cbNextDay((int)$m[1][0], $mo((string)$m[2][0]), $today) : self::cbNextDay((int)($m[4][0] ?? 0), $mo((string)($m[3][0] ?? '')), $today);
                    if ($whose((int)$m[0][1]) === 'drop') { if ($dr === '') $dr = $one; }
                    elseif ($pk === '') $pk = $one;
                }
            }
            if ($pk !== '' || $dr !== '') {
                [$a, $b, $why] = self::carDates($pk, $dr, (string)($cb['pickup_date'] ?? ''), max(1, (int)($cb['days'] ?? 1)), $today);
                if ($why !== '') $f['bad'] = 'dates:' . $why;
                else { $f['pickup_date'] = $a; $f['drop_date'] = $b; }
            }
        }
        return $f;
    }

    /** The first date with this day and month on or after $from (YYYY-MM-DD), or ''. */
    private static function cbNextDay(int $d, int $m, string $from): string
    {
        $y = (int)substr($from, 0, 4);
        for ($i = 0; $i <= 1; $i++) {
            if ($m < 1 || !checkdate($m, $d, $y + $i)) continue;
            $iso = sprintf('%04d-%02d-%02d', $y + $i, $m, $d);
            if ($iso >= $from) return $iso;
        }
        return '';
    }

    /**
     * Rental dates checked: pickup from today to a year ahead, drop after pickup (only pickup said: the same number of days),
     * at most 30 days. [pickup, drop, ''] or ['', '', the English line saying what is wrong].
     */
    private static function carDates(string $pk, string $dr, string $curPick, int $days, string $todayIso): array
    {
        // "8 January" said in December: the AI may pick the past year; take the next such date
        $next = function (string $d) use ($todayIso) {
            if ($d !== '' && $d < $todayIso) { $n = date('Y-m-d', strtotime($d . ' +1 year')); return $n >= $todayIso ? $n : ''; }
            return $d;
        };
        $pk = $next($pk);
        $dr = $next($dr);
        if ($pk === '') $pk = $curPick >= $todayIso ? $curPick : '';
        if ($pk === '') return ['', '', 'Which date do you want to pick up the car? For example, 20 January.'];
        if ($pk > date('Y-m-d', strtotime($todayIso . ' +365 days'))) return ['', '', 'Please choose dates within the next year.'];
        if ($dr === '') $dr = date('Y-m-d', strtotime($pk . ' +' . max(1, $days) . ' days'));
        if ($dr <= $pk) return ['', '', 'The drop date must be after the pickup date.'];
        if ((strtotime($dr) - strtotime($pk)) / 86400 > 30) return ['', '', 'Please choose a rental of 30 days or fewer.'];
        return [$pk, $dr, ''];
    }

    /** Plain English on the car form: the driving licence, or the flight form's readers (email, date of birth, mobile, name). */
    private static function cbParse(string $t, array $nx, bool $tripSaid): array
    {
        $k = (string)$nx['k'];
        if ($k === 'license' || preg_match('/\b(licen[cs]e|dl number|dl no)\b/', $t)) {
            $lic = self::cbLicense($t);
            if ($lic !== '') return ['license' => $lic];
            if ($k === 'license' && preg_match('/\d/', $t)) return ['bad' => 'license'];
            if ($k === 'license' && !preg_match('/\b(name|email|mail|mobile|phone|born|birth)\b|@/', $t)) return [];
        }
        $fk = in_array($k, ['name', 'phone', 'email', 'dob', 'confirm'], true) ? $k : 'none';
        $g = self::fcParse($t, ['k' => $fk, 'n' => 1], ['pax' => [['type' => 'ADT']]]);
        $f = [];
        if (isset($g['email'])) $f['email'] = $g['email'];
        if (isset($g['birthday'])) $f['dob'] = $g['birthday'];
        if (isset($g['phone'])) $f['phone'] = $g['phone'];
        // the name: at its step or with "name" ("change my name to ..."), never the places / times of the trip
        $named = preg_match('/\bname\b/', $t);
        if ((isset($g['first_name']) || isset($g['last_name'])) && ($named || ($k === 'name' && !$tripSaid))) {
            $f['name'] = trim(($g['first_name'] ?? '') . ' ' . ($g['last_name'] ?? ''));
        }
        if (!empty($g['bad']) && !$f) $f['bad'] = $g['bad'];
        return $f;
    }

    /** "G A zero seven 2019 0012345", "my licence number is GA07-2019-0012345" -> GA0720190012345, or ''. */
    private static function cbLicense(string $t): string
    {
        $s = self::fcDigitWords(strtolower($t));
        $s = (string)preg_replace('/\b(driving licen[cs]e number|driving licen[cs]e|licen[cs]e number|licen[cs]e no|licen[cs]e|dl number|dl no|driving|number|'
            . 'my|it is|it\'s|its|is|the|okay|ok|please|yes|sure|and|so|dash|hyphen|slash)\b/', ' ', $s);
        $s = strtoupper((string)preg_replace('/[^a-z0-9]/', '', $s));
        return self::licenseOk($s) ? $s : '';
    }

    /** The page's own licence check: 8 to 20 letters and digits, at least 4 digits in a row, not one character repeated. */
    private static function licenseOk(string $s): bool
    {
        return strlen($s) >= 8 && strlen($s) <= 20 && (bool)preg_match('/^[A-Z0-9]+$/', $s) && (bool)preg_match('/\d{4,}/', $s) && !preg_match('/^(.)\1+$/', $s);
    }

    /** Hindi / unclear speech on the car form: one small AI call reads the details. Null when the AI is busy. */
    private static function cbExtract(string $heard, array $nx): ?array
    {
        $sys = 'You read what a customer said on a self-drive car booking form (Hindi, Hinglish or English) and pull out their details. '
            . 'Reply only JSON: {"name":"","phone":"","email":"","dob":"","license":"","yes":false,"no":false,"question":false,"english":""}. '
            . 'name: the full name in English letters (transliterate, e.g. "राज कुमार शर्मा" -> "Raj Kumar Sharma"). phone: the 10 digits. '
            . 'email in lowercase (spoken "at" = @, "dot" = .). dob: date of birth as YYYY-MM-DD. license: the driving licence number, capital letters and digits only. '
            . 'yes / no: the customer agrees / disagrees. question: true if they asked a question instead of giving details. '
            . 'english: what they said, in English. Use "" for anything not said. Never invent details.';
        $out = self::chat($sys, 'THE ASSISTANT ASKED FOR: ' . $nx['k'] . "\nCUSTOMER SAID: " . $heard, 220);
        return is_array($out) ? $out : null;
    }

    /** The AI's car form details, checked like the form checks them. */
    private static function cbClean(array $a): array
    {
        $f = [];
        $nm = trim((string)preg_replace('/\s+/', ' ', (string)($a['name'] ?? '')));
        if (preg_match('/^[A-Za-z][A-Za-z \'.-]{0,59}$/', $nm)) $f['name'] = ucwords(strtolower($nm));
        if (($p = self::fcPhone((string)($a['phone'] ?? ''))) !== '') $f['phone'] = $p;
        if (($e = self::fcEmail((string)($a['email'] ?? ''))) !== '') $f['email'] = $e;
        $d = trim((string)($a['dob'] ?? ''));
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1])) $f['dob'] = $d;
        $lic = strtoupper((string)preg_replace('/[^A-Za-z0-9]/', '', (string)($a['license'] ?? '')));
        if (self::licenseOk($lic)) $f['license'] = $lic;
        return $f;
    }

    /** The driver's age on the pickup date: '' when fine, 'age' under 21 (the car page's rule), 'date' for an impossible date. */
    private static function cbDobCheck(string $dob, string $pickup): string
    {
        $today = (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
        if ($dob > $today || $dob < '1900-01-01') return 'date';
        $ref = new DateTime(preg_match('/^\d{4}-\d{2}-\d{2}$/', $pickup) && $pickup > $today ? $pickup : $today);
        $ref->modify('-21 years');
        return $dob <= $ref->format('Y-m-d') ? '' : 'age';
    }

    /** What to say when a car form detail could not be used. */
    private static function cbBad(string $why, bool $hi): string
    {
        if (strpos($why, 'dates:') === 0) return self::tr(substr($why, 6), $hi ? 'Hindi' : '');
        $en = ['license' => 'I did not get the licence number. Please say it slowly, letter by letter.',
            'age' => 'For self-drive cars the driver must be at least 21 years old on the pickup date. Please tell me the date of birth again.',
            'time' => 'Pickup and drop times are between 8 in the morning and 9 at night. Please tell me another time.'];
        $hiT = ['license' => 'लाइसेंस नंबर समझ नहीं आया। कृपया एक-एक अक्षर धीरे बोलिए।',
            'age' => 'सेल्फ़-ड्राइव कार के लिए ड्राइवर की उम्र पिकअप की तारीख पर कम से कम 21 साल होनी चाहिए। कृपया जन्म तारीख फिर से बताइए।',
            'time' => 'पिकअप और ड्रॉप का समय सुबह 8 से रात 9 बजे के बीच है। कृपया कोई दूसरा समय बताइए।'];
        if (isset($en[$why])) return $hi ? $hiT[$why] : $en[$why];
        return self::fcBad($why, $hi); // email, phone, date: the flight form's words
    }

    /** The car booking form just opened: which car, and her first question (no personal details: this line may be translated and saved). */
    private static function carFormHello(array $cb, bool $hi): string
    {
        $car = trim((string)($cb['car'] ?? ''));
        $nx = self::cbNext($cb);
        $head = $hi ? ($car !== '' ? $car . ' का ' : '') . 'बुकिंग फ़ॉर्म खुल गया है। ' : 'Here is the booking form' . ($car !== '' ? ' for the ' . $car : '') . '. ';
        if ($nx['k'] === 'confirm') {
            return $head . ($hi ? 'आपकी जानकारी पहले से भरी है। जाँचने के लिए बोलिए डिटेल पढ़ो, या बताइए क्या बदलना है।'
                : 'Your details are already filled in. Say read the details to check them, or tell me what to change.');
        }
        return $head . self::cbAsk($nx, $cb, $hi);
    }

    /**
     * Jenny: a car action (from the AI or the quick words) checked against the page: dates, the list's numbers, booking.
     * She only says what the page will really do. Returns [action, reply].
     */
    private static function carCheck(array $a, string $reply, array $ctx, string $page, string $todayIso, callable $say): array
    {
        $cars = is_array($ctx['cars'] ?? null) ? $ctx['cars'] : [];
        $car = is_array($ctx['car'] ?? null) ? $ctx['car'] : [];
        $cb = is_array($ctx['car_booking'] ?? null) ? $ctx['car_booking'] : [];
        $days = max(1, (int)($cb['days'] ?? $car['days'] ?? $cars['days'] ?? 2));
        $curPick = (string)($cb['pickup_date'] ?? $car['pickup'] ?? $cars['pickup'] ?? '');
        $dateLine = '';
        if ($a['pickup'] !== '' || $a['drop'] !== '') {
            [$pk, $dr, $bad] = self::carDates($a['pickup'], $a['drop'], $curPick, $days, $todayIso);
            if ($bad !== '') return [['type' => 'none'], $say($bad)];
            $a['pickup'] = $pk;
            $a['drop'] = $dr;
            $dateLine = 'Changing the rental dates to ' . self::stayRange($pk, $dr) . '.' . (in_array($page, ['car', 'car_booking'], true) ? ' The total will update in a moment.' : '');
        }
        if ($page === 'car_booking') {
            // the booking form: only its dates change here; the details are asked step by step
            if ($a['pickup'] === '') return [['type' => 'none'], trim($reply) !== '' ? $reply : $say('You are on the car booking form. Tell me your details, or say go back to choose another car.')];
            return [self::cleanAction(['type' => 'car_form', 'pickup_date' => $a['pickup'], 'drop_date' => $a['drop']]), $say($dateLine)];
        }
        $list = $a['fuel'] !== '' || $a['gear'] !== '' || $a['body'] !== '' || $a['seats'] > 0 || $a['max_price'] > 0 || $a['sort'] !== '' || $a['clear'];
        $count = (int)($cars['count'] ?? 0);
        if ($page === 'cars' && $a['open'] > 0 && $count > 0 && $a['open'] > $count) {
            return [['type' => 'none'], $say('There are only ' . $count . ' cars in this list. Please say a number from 1 to ' . $count . '.')];
        }
        // a number means a car of the list shown: on a car's page the list is not on screen
        if ($page === 'car' && $a['open'] > 0) return [['type' => 'none'], $say('Say go back to the cars list first, then tell me its number.')];
        if ($page !== 'cars') $a['open'] = 0;
        if ($a['book']) {
            if ($page === 'car' && !$list && $a['name'] === '') return [$a, $say('Sure. Opening the booking form.')];
            if ($page === 'cars' && ($a['open'] > 0 || $a['name'] !== '')) return [$a, $say('Opening it now.')];
            if ($page === 'cars') return [['type' => 'none'], $say('Which car shall I book? Say its number, like book the first car.')];
            $a['book'] = false; // from another page: the cars list opens first
        }
        if ($a['open'] > 0 || $a['name'] !== '') return [$a, $say('Opening it now.')];
        if ($list) return [$a, $dateLine !== '' ? $say($dateLine) : '']; // the new list is read out next
        if ($dateLine !== '') return [$a, $say($dateLine)];
        if ($page === 'cars') return [['type' => 'none'], trim($reply) !== '' ? $reply : $say('Say automatic, diesel, SUV, 7 seater or under 2000, or say open the first car.')];
        if ($page === 'car') return [['type' => 'none'], trim($reply) !== '' ? $reply : $say('You can ask me about this car, change the dates, or say book it.')];
        return [$a, '']; // from another page: the cars list opens and is read out
    }

    /**
     * Jenny and self-drive cars: simple commands understood by word matching (no AI call). On the cars list: fuel, gear,
     * body type, seats, budget, sort, all cars, open or book car n (or by a word of its name); on a car's page: book it,
     * back; scroll on both. From any other page, "show me cars" or "an automatic SUV" opens the cars list.
     * Questions, dates and anything unclear go to the AI.
     */
    private static function quickCar(string $heard, array $ctx, string $sttLang): ?array
    {
        $page = (string)($ctx['page'] ?? 'list');
        if (in_array($page, ['car_booking', 'flight_checkout', 'booking'], true) || strpos($heard, '?') !== false) return null;
        $t = ' ' . trim((string)preg_replace('/\s+/u', ' ', mb_strtolower((string)preg_replace('/[^\p{L}\p{M}\p{N}₹ ]+/u', ' ', $heard)))) . ' ';
        $nw = count(preg_split('/\s+/u', trim($t)) ?: []);
        if ($nw > 14) return null;
        $onCars = $page === 'cars';
        $onCar = $page === 'car';
        $carWord = (bool)preg_match('/\b(cars?|self ?drive|rental car|rent a car|hire a car|gaadi|gadi|suvs?|sedans?|hatchbacks?|thar|jeep|convertible|muv|seven seater|7 seater)\b|कार|गाड़ी|गाडी|सेल्फ ड्राइव/u', $t);
        if (!$onCars && !$onCar && !$carWord) return null;
        $hi = preg_match('/[\x{0900}-\x{097F}]/u', $heard) || strtolower($sttLang) === 'hindi';
        $mk = function (array $act, string $en, string $reply = '') use ($heard, $hi) {
            return ['english' => preg_match('/[^\x00-\x7F]/u', $heard) ? $en : $heard, 'lang' => $hi ? 'hi-IN' : 'en-IN', 'reply' => $reply,
                'action' => $act, 'focus' => [], 'line' => '', 'quick' => true];
        };
        $car = function (array $a) { return self::cleanAction(['type' => 'car'] + $a); };
        if (($onCars || $onCar) && ($dir = self::scrollDir($t)) !== '') return $mk(['type' => 'scroll', 'dir' => $dir], 'Scroll ' . $dir);
        // hotels, flights, other services, a question, dates or days: not here
        if (preg_match('/\b(hotels?|stays?|rooms?|resorts?|villas?|flights?|fly|bikes?|scooters?|scooty|activa|taxi|cabs?|driver|chauffeur|packages?|tours?|visa)\b|होटल|फ्लाइट|फ़्लाइट|बाइक|स्कूटी|स्कूटर|टैक्सी/u', $t)) return null;
        if (preg_match('/\b(what|which|how|why|when|where|does|do|is|are|can|could|will|kya|kaun|kaunsi|kitna|kitne|kab|kyun|kahan|deposit|km|kms|kilomet\w*|insurance|licen[cs]e|documents?|age|'
            . 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|tomorrow|today|tonight|kal|parso|days?|weeks?|din)\b'
            . '|क्या|कौन|कितन|कब|क्यों|कहाँ|जनवरी|फरवरी|मार्च|अप्रैल|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर|दिन/u', $t)) return null;
        $book = (bool)preg_match('/\b(book|reserve)\b|बुक/u', $t);
        if ($onCar) {
            if (preg_match('/^ (please )?(go )?back( please)? $|back to (the )?(list|cars)|other cars|another car|\bwapas\b|वापस|^ close( this| it)? $/u', $t)) return $mk(['type' => 'back'], 'Back to the cars');
            if (($book || preg_match('/\b(rent|take|continue|proceed)\b|ले लो|लेना/u', $t)) && !preg_match('/\b(another|other|different|first|second|third)\b/', $t)) {
                return $mk($car(['book' => true]), 'Book this car', 'Sure. Opening the booking form.');
            }
        }
        $n = 0;
        // "the cheapest first", "best rated first" is an order, not car number 1
        $tn = (string)preg_replace('/\b(cheap\w*|expensive|rated|best|lowest|highest|luxury|premium|price\w*|sasta|sasti|mehenga|mehngi)( \w+)? first\b/u', '$1', $t);
        foreach (self::ORDINALS as $w => $k) if (mb_strpos($tn, ' ' . $w . ' ') !== false) { $n = $k; break; }
        if (!$n && preg_match('/(?:number|no|नंबर|car|कार) (\d{1,2})\b/u', $t, $m)) $n = (int)$m[1];
        if (!$n && preg_match('/^ (\d{1,2}) $/', $t, $m)) $n = (int)$m[1]; // just "2"
        if ($onCar && $n) return $mk($car(['open' => $n, 'book' => $book]), 'Open car ' . $n); // the page check says: back to the list first
        if ($onCars && $n) {
            if ($book) return $mk($car(['open' => $n, 'book' => true]), 'Book car ' . $n, 'Opening it now.');
            if (preg_match('/\b(open|show|see|view|details|dikhao|kholo|khol do|wali|wala|want|choose|select|pick|take|that one|this one)\b|खोल|दिखा|वाली|वाला|चाहिए/u', $t)
                || preg_match('/^ (the )?(\S+ )?(one|car|number \d+|\d+) $|^ \S+ (car|कार|वाली|वाला) $|^ \S+ $/u', $t)) {
                return $mk($car(['open' => $n]), 'Open car ' . $n, 'Opening it now.');
            }
        }
        // open / book by a word of its name that only one car in the list has ("open the Thar", "book the Creta")
        if ($onCars && preg_match('/\b(open|show|see|view|book|kholo|dikhao)\b|खोल|दिखा|बुक/u', $t)) {
            $generic = ['car', 'cars', 'maruti', 'suzuki', 'hyundai', 'mahindra', 'toyota', 'tata', 'honda', 'kia', 'renault', 'nissan', 'skoda', 'volkswagen', 'ford',
                'new', 'the', 'and', 'with', 'auto', 'manual', 'automatic', 'petrol', 'diesel', 'electric', 'plus', 'pro', 'max'];
            $hits = [];
            foreach ((array)($ctx['cars']['top'] ?? []) as $c) {
                $nm = is_array($c) ? mb_strtolower(trim((string)($c['name'] ?? ''))) : '';
                foreach (preg_split('/[^\p{L}\p{N}]+/u', $nm) ?: [] as $w) {
                    if (mb_strlen($w) >= 3 && !in_array($w, $generic, true) && mb_strpos($t, ' ' . $w . ' ') !== false) { $hits[(int)($c['n'] ?? 0)] = $nm; break; }
                }
            }
            if (count($hits) === 1 && (int)array_key_first($hits) > 0) return $mk($car(['open' => (int)array_key_first($hits), 'book' => $book]), 'Open ' . reset($hits), 'Opening it now.');
        }
        // filters of the cars list
        $a = [];
        if (preg_match('/\bpetrol\b|पेट्रोल/u', $t)) $a['fuel'] = 'petrol';
        elseif (preg_match('/\bdiesel\b|डीज़ल|डीजल/u', $t)) $a['fuel'] = 'diesel';
        elseif (preg_match('/\b(electric|ev)\b|इलेक्ट्रिक/u', $t)) $a['fuel'] = 'electric';
        if (preg_match('/\b(automatic|auto|amt|cvt)\b|ऑटोमैटिक|ऑटोमेटिक/u', $t)) $a['gear'] = 'automatic';
        elseif (preg_match('/\b(manual|gear)\b|मैनुअल/u', $t)) $a['gear'] = 'manual';
        if (preg_match('/\bsuvs?\b|एसयूवी/u', $t)) $a['body'] = 'suv';
        elseif (preg_match('/\bsedans?\b|सेडान/u', $t)) $a['body'] = 'sedan';
        elseif (preg_match('/\bhatchbacks?\b|हैचबैक/u', $t)) $a['body'] = 'hatchback';
        elseif (preg_match('/\b(thar|jeep|open top|open jeep)\b|थार|जीप/u', $t)) $a['body'] = 'open';
        elseif (preg_match('/\bconvertible\b/u', $t)) $a['body'] = 'convertible';
        elseif (preg_match('/\b(muv|innova|ertiga|family car)\b/u', $t)) $a['body'] = 'muv';
        $num = ['four' => 4, 'five' => 5, 'six' => 6, 'seven' => 7, 'eight' => 8, 'paanch' => 5, 'saat' => 7];
        if (preg_match('/\b(\d|four|five|six|seven|eight|paanch|saat)\s*(seater|seaters|seats?|people|persons?|log)\b|(\d)\s*(सीटर|सीट|लोग)/u', $t, $m)) {
            $v = ($m[1] ?? '') !== '' ? (ctype_digit($m[1]) ? (int)$m[1] : ($num[$m[1]] ?? 0)) : (int)($m[3] ?? 0);
            if ($v >= 2 && $v <= 9) $a['seats'] = $v;
        }
        $k = '(k|thousand|hazar|hazaar|हज़ार|हजार)?';
        $v = 0;
        if (preg_match('/(under|below|less than|within|max|up ?to|budget)\s*(?:rs|inr|₹|rupees)?\s*(\d+(?:\.\d+)?)\s*' . $k . '/u', $t, $m)) $v = (float)$m[2] * (!empty($m[3]) ? 1000 : 1);
        elseif (preg_match('/(?:rs|₹)?\s*(\d+(?:\.\d+)?)\s*' . $k . '\s*(?:rupees|rupaye|रुपये|रुपए)?\s*(se kam|से कम|tak|तक|ke andar|के अंदर|ke niche|के नीचे)/u', $t, $m)) $v = (float)$m[1] * (!empty($m[2]) ? 1000 : 1);
        if ($v >= 300) $a['max_price'] = (int)$v;
        if (preg_match('/cheap|lowest|low price|budget car|sasta|sasti|सस्त/u', $t)) $a['sort'] = 'price';
        elseif (preg_match('/expensive|luxury|premium|mehenga|mehngi|महंग/u', $t)) $a['sort'] = 'price_desc';
        elseif (preg_match('/\bbest\b|top rated|highest rated|सबसे अच्छ/u', $t)) $a['sort'] = 'rating';
        if (preg_match('/\ball (the )?cars\b|\bshow all\b|clear (all )?(the )?filters?|remove (all )?(the )?filters?|\breset\b|sab(hi)? (cars?|gaadi)|सारी कार|सभी कार|फ़िल्टर हटा|फिल्टर हटा|filter hata/u', $t)) $a['clear'] = true;
        if ($a) {
            $en = 'Show ' . (!empty($a['clear']) ? 'all ' : '') . trim(implode(' ', array_filter([$a['gear'] ?? '', $a['fuel'] ?? '', strtoupper($a['body'] ?? '') === 'SUV' ? 'SUV' : ($a['body'] ?? ''),
                isset($a['seats']) ? $a['seats'] . ' seater' : ''])) . ' cars') . (isset($a['max_price']) ? ' under ' . $a['max_price'] . ' rupees' : '')
                . (isset($a['sort']) ? ', ' . ['price' => 'cheapest', 'price_desc' => 'most expensive', 'rating' => 'best rated'][$a['sort']] . ' first' : '');
            return $mk($car($a), $en);
        }
        // "show me cars", "I want a self drive car", "cars": the cars list
        if (!$onCars && $carWord && (preg_match('/\b(show|see|want|need|get|find|rent|hire|book|looking|list|open|dikhao|chahiye)\b|दिखा|चाहिए|खोल/u', $t) || $nw <= 3)) {
            return $mk($car([]), 'Show me self-drive cars');
        }
        return null;
    }

    /** Spoken tours of the self-drive car pages from fixed sentences (English / Hindi): the cars list, or the car just opened. */
    private static function carTour(string $kind, array $f, bool $hi): array
    {
        $rs = function ($v) use ($hi) { return number_format((int)$v) . ($hi ? ' रुपये' : ' rupees'); };
        // "Petrol", "AUTOMATIC", "Compact SUV" said simply (Hindi: the usual Hindi words)
        $word = function (string $x) use ($hi): string {
            $x = strtolower(trim($x));
            if ($hi) return strtr($x, ['petrol' => 'पेट्रोल', 'diesel' => 'डीज़ल', 'electric' => 'इलेक्ट्रिक', 'manual' => 'मैनुअल', 'automatic' => 'ऑटोमैटिक',
                'suv' => 'SUV', 'muv' => 'MUV', 'sedan' => 'सेडान', 'hatchback' => 'हैचबैक']);
            return (string)preg_replace_callback('/\b(suv|muv|ev|amt|cvt)\b/', function ($m) { return strtoupper($m[1]); }, $x);
        };
        $lines = [];
        if ($kind === 'cars') {
            $found = (int)($f['found'] ?? 0);
            $ap = is_array($f['applied'] ?? null) ? $f['applied'] : [];
            $bodyW = ['suv' => 'SUV', 'sedan' => $hi ? 'सेडान' : 'sedan', 'hatchback' => $hi ? 'हैचबैक' : 'hatchback', 'muv' => $hi ? '7 सीटर फ़ैमिली कार' : '7 seater family car',
                'open' => $hi ? 'ओपन टॉप' : 'open top', 'convertible' => $hi ? 'कन्वर्टिबल' : 'convertible'];
            $sortW = ['price' => $hi ? 'सबसे सस्ती पहले' : 'cheapest first', 'price_desc' => $hi ? 'सबसे महंगी पहले' : 'most expensive first', 'rating' => $hi ? 'सबसे अच्छी रेटिंग पहले' : 'best rated first'];
            $seats = (int)($ap['seats'] ?? 0);
            $max = (int)($ap['max'] ?? 0);
            $applied = implode(', ', array_filter([
                $word((string)($ap['gear'] ?? '')), $word((string)($ap['fuel'] ?? '')), $bodyW[(string)($ap['body'] ?? '')] ?? '',
                $seats > 0 ? ($hi ? $seats . ' या ज़्यादा सीट' : $seats . ' seats or more') : '',
                $max > 0 ? ($hi ? 'अधिकतम ' . $rs($max) . ' प्रति दिन' : 'up to ' . $rs($max) . ' a day') : '',
                $sortW[(string)($ap['sort'] ?? '')] ?? '',
            ]));
            if ($found < 1) {
                $lines[] = ['text' => $hi ? 'इन फ़िल्टर के साथ कोई कार नहीं मिली। बोलिए सारी कारें दिखाओ, या कोई दूसरा फ़िल्टर बताइए।'
                    : 'I found no cars' . ($applied !== '' ? ' for ' . $applied : '') . '. Say show all cars, or try another filter.', 'n' => 0];
            } else {
                $lines[] = ['text' => $hi ? $found . ' सेल्फ़-ड्राइव ' . ($found > 1 ? 'कारें' : 'कार') . ' मिलीं' . ($applied !== '' ? ', ' . $applied : '') . '।'
                    : 'I found ' . $found . ' self-drive car' . ($found > 1 ? 's' : '') . ($applied !== '' ? ', ' . $applied : '') . '.', 'n' => 0];
                $ordEn = ['First', 'Second', 'Third']; $ordHi = ['पहली', 'दूसरी', 'तीसरी'];
                foreach (array_slice(array_values(array_filter((array)($f['top'] ?? []), 'is_array')), 0, 3) as $i => $x) {
                    $st = (int)($x['seats'] ?? 0); $pr = (int)($x['price_per_day'] ?? 0);
                    $parts = array_filter([trim((string)($x['name'] ?? '')), $word((string)($x['category'] ?? '')), $st > 0 ? ($hi ? $st . ' सीट' : $st . ' seats') : '',
                        $word((string)($x['fuel'] ?? '')), $word((string)($x['gear'] ?? '')), $pr > 0 ? $rs($pr) . ($hi ? ' प्रति दिन' : ' a day') : '']);
                    $lines[] = ['text' => ($hi ? $ordHi[$i] : $ordEn[$i]) . ', ' . implode(', ', $parts) . ($hi ? '।' : '.'), 'n' => (int)($x['n'] ?? $i + 1)];
                }
                $lines[] = ['text' => $hi ? 'कौन सी कार खोलूँ? नंबर बोलिए, या बोलिए ऑटोमैटिक, SUV, या 2000 से कम।' : 'Which car shall I open? Say its number, or say automatic, SUV, or under 2000.', 'n' => 0];
            }
        } else {
            $name = trim((string)($f['name'] ?? ''));
            if ($name !== '') {
                $st = (int)($f['seats'] ?? 0);
                $cat = $word((string)($f['category'] ?? ''));
                $spec = implode(', ', array_filter([$word((string)($f['fuel'] ?? '')), $word((string)($f['gear'] ?? ''))]));
                $ac = !array_key_exists('ac', $f) || !empty($f['ac']);
                $lines[] = ['text' => $hi
                    ? $name . ', ' . ($st > 0 ? $st . ' सीट वाली ' : '') . ($cat !== '' ? $cat : 'कार') . ' है' . ($spec !== '' ? ', ' . $spec : '') . ($ac ? ', AC के साथ।' : ', बिना AC के।')
                    : $name . ' is a ' . ($st > 0 ? $st . '-seat ' : '') . ($cat !== '' ? $cat : 'car') . ($spec !== '' ? ', ' . $spec : '') . ($ac ? ', with AC.' : ', without AC.')];
                $pr = (int)($f['price_per_day'] ?? 0); $days = max(1, (int)($f['days'] ?? 1)); $total = (int)($f['total'] ?? 0);
                $pu = (string)($f['pickup'] ?? ''); $dr = (string)($f['drop'] ?? '');
                $dated = preg_match('/^\d{4}-\d{2}-\d{2}$/', $pu) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dr);
                $rangeHi = $dated ? (int)substr($pu, 8) . ' ' . self::FC_MONTHS_HI[(int)substr($pu, 5, 2)] . ' से ' . (int)substr($dr, 8) . ' ' . self::FC_MONTHS_HI[(int)substr($dr, 5, 2)] : '';
                if ($pr > 0) $lines[] = ['text' => $hi
                    ? 'इसका किराया ' . $rs($pr) . ' प्रति दिन है।' . ($total > 0 ? ' ' . ($rangeHi !== '' ? $rangeHi . ', ' : '') . $days . ' दिन का कुल ' . $rs($total) . ', GST के साथ।' : '')
                    : 'It costs ' . $rs($pr) . ' a day.' . ($total > 0 ? ' For ' . $days . ($days === 1 ? ' day' : ' days') . ($dated ? ', ' . self::stayRange($pu, $dr) : '') . ', the total is ' . $rs($total) . ' with GST.' : '')];
                $dep = (int)($f['deposit'] ?? 0); $km = trim((string)($f['km_limit'] ?? ''));
                $p3 = array_filter([
                    $dep > 0 ? ($hi ? $rs($dep) . ' की सिक्योरिटी डिपॉज़िट वापस मिलती है' : 'the security deposit of ' . $rs($dep) . ' is refundable') : '',
                    $km !== '' ? (stripos($km, 'unlimited') !== false ? ($hi ? 'किलोमीटर अनलिमिटेड हैं' : 'kilometres are unlimited') : ($hi ? 'किलोमीटर लिमिट ' . $km . ' है' : 'the kilometre limit is ' . $km)) : '',
                ]);
                if ($p3) $lines[] = ['text' => $hi ? implode(', और ', $p3) . '।' : ucfirst(implode(', and ', $p3)) . '.'];
            }
            $lines[] = ['text' => $hi ? 'इस कार के बारे में कुछ भी पूछिए, तारीख बदलिए, या बोलिए बुक करो।' : 'You can ask me anything about this car, change the dates, or say book it.'];
        }
        $lines = array_map(function ($l) { return ['text' => $l['text'], 'n' => (int)($l['n'] ?? 0), 'room' => 0, 'section' => '']; }, $lines);
        return ['success' => true, 'reply' => implode(' ', array_column($lines, 'text')), 'lines' => $lines, 'lang' => 'en-IN'];
    }

    /**
     * Jenny on the flights results page: simple commands (sort, filters, open a flight's fares, pick a fare, close)
     * are understood here by word matching, with no AI call (the free AI allows only a few calls a minute).
     * Returns the same shape as the AI's answer, or null when the AI is needed (a new search, a question...).
     */
    private static function quickFlight(string $heard, array $ctx, string $sttLang): ?array
    {
        $fl = is_array($ctx['flights'] ?? null) ? $ctx['flights'] : [];
        if (($ctx['page'] ?? '') !== 'flights' || empty($fl['searched']) || strpos($heard, '?') !== false) return null;
        $t = ' ' . trim((string)preg_replace('/\s+/u', ' ', mb_strtolower((string)preg_replace('/[^\p{L}\p{M}\p{N}₹ ]+/u', ' ', $heard)))) . ' ';
        if (count(preg_split('/\s+/u', trim($t)) ?: []) > 14) return null;
        // a question, a new search (cities, dates), or another service: the AI answers
        if (preg_match('/\b(what|which|how|why|when|where|does|can|could|kya|kaun|kaunsi|kitna|kitne|kab|kyun|from|hotel|hotels|stay|room|rooms|car|cars|bike|bikes|scooter|taxi|cab|package|tour|trip|visa|guide|'
            . 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|tomorrow|today|kal|parso|monday|tuesday|wednesday|thursday|friday|saturday|sunday|round|return|adults?|child|children|kids?|people|log)\b'
            . '|क्या|कौन|कितन|कब|क्यों|जनवरी|फरवरी|मार्च|अप्रैल|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर| कल |होटल|मुंबई|दिल्ली|बेंगलुरु|बैंगलोर|हैदराबाद|चेन्नई|कोलकाता|पुणे|अहमदाबाद|जयपुर|कोच्चि/u', $t)) return null;
        foreach (array_keys(self::CITY_AIRPORTS) as $c) if (!in_array($c, ['goa', 'dabolim', 'mopa', 'north goa'], true) && strpos($t, ' ' . $c . ' ') !== false) return null;

        $ord = ['first' => 1, '1st' => 1, 'pehla' => 1, 'pehli' => 1, 'pahla' => 1, 'pahli' => 1, 'पहला' => 1, 'पहली' => 1,
            'second' => 2, '2nd' => 2, 'doosra' => 2, 'dusra' => 2, 'doosri' => 2, 'dusri' => 2, 'दूसरा' => 2, 'दूसरी' => 2, 'दूसरे' => 2,
            'third' => 3, '3rd' => 3, 'teesra' => 3, 'tisra' => 3, 'teesri' => 3, 'तीसरा' => 3, 'तीसरी' => 3, 'तीसरे' => 3,
            'fourth' => 4, '4th' => 4, 'चौथा' => 4, 'चौथी' => 4, 'fifth' => 5, '5th' => 5, 'पांचवा' => 5, 'पांचवी' => 5];
        $n = 0;
        foreach ($ord as $w => $k) if (mb_strpos($t, ' ' . $w . ' ') !== false) { $n = $k; break; }
        if (!$n && preg_match('/(?:number|no|नंबर) (\d)\b/u', $t, $m)) $n = (int)$m[1];
        $faresOpen = !empty($fl['fares_open']);
        $fareByName = 0;
        if ($faresOpen) foreach ((array)($fl['fares'] ?? []) as $i => $fa) {
            $nm = mb_strtolower(trim((string)(is_array($fa) ? ($fa['name'] ?? '') : '')));
            if (mb_strlen($nm) >= 3 && $nm !== 'standard fare' && mb_strpos($t, ' ' . $nm . ' ') !== false) { $fareByName = (int)($fa['n'] ?? $i + 1); break; }
        }

        $act = null; $en = '';
        if (preg_match('/^ (please )?(go )?back( please)? $|^ close( (this|it|that|window|popup|the (fares?|window|details|popup)))?( please)? $| band kar| बंद कर| वापस|^ (peeche|piche|wapas) /u', $t)) {
            $act = ['type' => 'back']; $en = 'Close this';
        } elseif ($fareByName) {
            $act = ['type' => 'flight', 'fare' => $fareByName]; $en = 'Book fare ' . $fareByName;
        } elseif ($n && (preg_match('/\b(book|open|select|choose|take|pick|show|view|want|le lo|karo|kar do|chahiye|dikhao)\b|बुक|खोल|दिखा|चाहिए/u', $t)
            || ($faresOpen && preg_match('/\b(fare|fares)\b|फ़ेयर|फेयर/u', $t)))) {
            $fare = $faresOpen && (preg_match('/\b(fare|fares|option|plan)\b|फ़ेयर|फेयर/u', $t) || !preg_match('/\bflights?\b|फ़्लाइट|फ्लाइट/u', $t));
            $act = ['type' => 'flight', $fare ? 'fare' : 'view' => $n]; $en = $fare ? 'Book fare ' . $n : 'Book flight ' . $n;
        } else {
            $w = [];
            if (preg_match('/non ?stop|\bdirect\b|no stops?|without stop|नॉन ?स्टॉप|सीधी|seedhi|sidhi/u', $t)) $w[] = 'non stop';
            elseif (preg_match('/\b(1|one|ek) stop|एक स्टॉप/u', $t)) $w[] = '1 stop';
            $slot = function (string $x): string {
                if (preg_match('/early morning|before 6/u', $x)) return 'early morning';
                if (preg_match('/morning|subah|सुबह/u', $x)) return 'morning';
                if (preg_match('/afternoon|\bnoon\b|dopahar|दोपहर/u', $x)) return 'afternoon';
                if (preg_match('/evening|night|\blate\b|shaam|\bsham\b|raat|शाम|रात/u', $x)) return 'evening';
                return '';
            };
            $rest = $t;
            if (preg_match('/arriv\w*( in the| by| at)? (early morning|morning|afternoon|noon|evening|night)|(subah|shaam|sham|raat|dopahar|सुबह|शाम|रात|दोपहर) (tak |को )?(pahunch|पहुंच|पहुँच)\S*/u', $t, $m)) {
                if ($x = $slot($m[0])) $w[] = 'arriving in the ' . $x;
                $rest = str_replace($m[0], ' ', $t);
            }
            if ($x = $slot($rest)) $w[] = $x;
            if (preg_match('/\b(bag|bags|baggage|luggage|check ?in)\b|सामान|बैग/u', $t)) $w[] = 'with check-in baggage';
            if (preg_match('/refund|रिफंड/u', $t)) $w[] = 'refundable';
            $k = '(k|thousand|hazar|hazaar|हज़ार|हजार)?';
            $v = 0;
            if (preg_match('/(under|below|less than|within|max|up ?to|budget)\s*(?:rs|inr|₹|rupees)?\s*(\d+(?:\.\d+)?)\s*' . $k . '/u', $t, $m)) $v = (float)$m[2] * (!empty($m[3]) ? 1000 : 1);
            elseif (preg_match('/(?:rs|₹)?\s*(\d+(?:\.\d+)?)\s*' . $k . '\s*(?:rupees|rupaye|रुपये|रुपए)?\s*(se kam|से कम|tak|तक|ke andar|के अंदर|ke niche|के नीचे)/u', $t, $m)) $v = (float)$m[1] * (!empty($m[2]) ? 1000 : 1);
            if ($v >= 500) $w[] = 'under ' . (int)$v;
            $air = ['air india express' => 'Air India Express', 'air india' => 'Air India', 'indigo' => 'IndiGo', 'akasa' => 'Akasa Air', 'spicejet' => 'SpiceJet',
                'spice jet' => 'SpiceJet', 'vistara' => 'Vistara', 'star air' => 'Star Air', 'alliance air' => 'Alliance Air', 'emirates' => 'Emirates',
                'qatar' => 'Qatar Airways', 'etihad' => 'Etihad', 'oman air' => 'Oman Air', 'इंडिगो' => 'IndiGo', 'एयर इंडिया' => 'Air India', 'अकासा' => 'Akasa Air', 'स्पाइसजेट' => 'SpiceJet'];
            $tt = $t;
            foreach ($air as $a => $name) if (mb_strpos($tt, ' ' . $a . ' ') !== false) { $w[] = $name; $tt = str_replace(' ' . $a . ' ', ' ', $tt); }
            if (preg_match('/\bmopa\b|मोपा/u', $t)) $w[] = 'mopa'; elseif (preg_match('/\bdabolim\b|डाबोलिम/u', $t)) $w[] = 'dabolim';
            $sort = '';
            if (preg_match('/cheap|lowest|low price|sasta|sasti|सस्त/u', $t)) $sort = 'price';
            elseif (preg_match('/fast|short|quick|तेज/u', $t)) $sort = 'duration';
            elseif (preg_match('/earliest|first flight|sabse pehle|सबसे पहले/u', $t)) $sort = 'departure';
            elseif (preg_match('/latest|last flight|aakhri|aakhiri|आखिरी|आख़िरी/u', $t)) $sort = 'latest';
            $clear = (bool)preg_match('/all (the )?flights|clear (all )?(the )?filters?|remove (all )?(the )?filters?|reset|sab(hi)? flights?|सारी फ़?्?लाइट|सभी फ़?्?लाइट|सारी फ्लाइट|सभी फ्लाइट|फ़िल्टर हटा|फिल्टर हटा|filter hata/u', $t);
            if ($w || $sort || $clear) {
                $act = ['type' => 'flight', 'sort' => $sort, 'wish' => implode(' ', $w), 'clear' => $clear];
                $en = 'Show ' . ($clear ? 'all ' : '') . trim(implode(' ', $w) . ' flights') . ($sort ? ', ' . ['price' => 'cheapest', 'duration' => 'fastest', 'departure' => 'earliest', 'latest' => 'latest'][$sort] . ' first' : '');
            }
        }
        if (!$act) return null;
        $hi = preg_match('/[\x{0900}-\x{097F}]/u', $heard) || strtolower($sttLang) === 'hindi';
        return ['english' => preg_match('/[^\x00-\x7F]/u', $heard) ? $en : $heard, 'lang' => $hi ? 'hi-IN' : 'en-IN', 'reply' => '', 'action' => $act, 'focus' => [], 'line' => ''];
    }

    /**
     * Jenny on the hotel pages: simple commands (open a stay, rooms, photos, book a room, back, scroll, confirm after the
     * read-back) are understood here by word matching, with no AI call. Searches and questions still go to the AI.
     */
    private static function quickHotel(string $heard, array $ctx, string $sttLang, array $history): ?array
    {
        $page = (string)($ctx['page'] ?? 'list');
        $listN = (int)($ctx['list_count'] ?? 0);
        if (!in_array($page, ['list', 'hotel', 'booking'], true) || strpos($heard, '?') !== false) return null;
        $t = ' ' . trim((string)preg_replace('/\s+/u', ' ', mb_strtolower((string)preg_replace('/[^\p{L}\p{M}\p{N} ]+/u', ' ', $heard)))) . ' ';
        if (count(preg_split('/\s+/u', trim($t)) ?: []) > 12) return null;
        $hi = preg_match('/[\x{0900}-\x{097F}]/u', $heard) || strtolower($sttLang) === 'hindi';
        $mk = function (array $act, string $en, string $reply = '') use ($heard, $hi) {
            return ['english' => preg_match('/[^\x00-\x7F]/u', $heard) ? $en : $heard, 'lang' => $hi ? 'hi-IN' : 'en-IN', 'reply' => $reply,
                'action' => $act, 'focus' => [], 'line' => '', 'quick' => true];
        };
        // scroll (list and hotel pages)
        if ($page !== 'booking') {
            if (preg_match('/^ (scroll |go )?(down|neeche|niche)( karo| please)? $|scroll down|नीचे (करो|जाओ|कीजिए)|^ नीचे $|aur dikhao|और दिखाओ/u', $t)) return $mk(['type' => 'scroll', 'dir' => 'down'], 'Scroll down');
            if (preg_match('/^ (scroll |go )?(up|upar|oopar)( karo| please)? $|scroll up|ऊपर (करो|जाओ|कीजिए)|^ ऊपर $/u', $t)) return $mk(['type' => 'scroll', 'dir' => 'up'], 'Scroll up');
            if (preg_match('/^ (go to |scroll to )?(the )?top $|sabse upar|सबसे ऊपर/u', $t)) return $mk(['type' => 'scroll', 'dir' => 'top'], 'Go to the top');
            if (preg_match('/^ (go to |scroll to )?(the )?bottom $|sabse neeche|सबसे नीचे/u', $t)) return $mk(['type' => 'scroll', 'dir' => 'bottom'], 'Go to the bottom');
        }
        // booking page: "yes" right after she read the booking back, or "confirm the booking" (the checks after this decide)
        if ($page === 'booking') {
            $lastAct = '';
            foreach (array_reverse($history) as $h) if (is_array($h) && ($h['role'] ?? '') === 'ai') { $lastAct = (string)($h['act'] ?? ''); break; }
            $yes = preg_match('/^ (yes|yeah|yep|ok|okay|haan|han|ha|ji|ji haan|sure|confirm|book it|go ahead|हाँ|हां|जी|जी हाँ|ठीक है|कन्फ़र्म|कन्फर्म)( please| kar do| karo| कर दो| करो| it)? $/u', $t);
            if (($yes && $lastAct === 'confirm_ask') || preg_match('/confirm (the |my )?booking|booking confirm|बुकिंग कन्फ़?र्म/u', $t)) return $mk(['type' => 'confirm'], 'Confirm the booking');
            return null;
        }
        // a question, a new search, another service: the AI answers
        if (preg_match('/\b(what|which|how|why|when|where|does|is|are|can|could|kya|kaun|kaunsa|kaunsi|kitna|kitne|kab|kyun|kahan|flight|flights|car|cars|bike|bikes|scooter|taxi|cab|package|tour|trip|visa|guide|star|pool|spa|beach|under|budget|breakfast|near|best|top rated|luxury|resort|villa|family|pets?|hotels in|stays? in|'
            . 'january|february|march|april|may|june|july|august|september|october|november|december|tomorrow|today|kal|tonight|nights?|adults?|people|log)\b|क्या|कौन|कितन|कब|क्यों|कहाँ|फ्लाइट|फ़्लाइट|स्टार|पूल|बीच|नाश्ता/u', $t)) {
            if (!($page === 'hotel' && preg_match('/\bbook\b|बुक/u', $t) && preg_match('/cheap|sasta|sasti|सस्त/u', $t))) return null;
        }
        $ord = ['first' => 1, '1st' => 1, 'pehla' => 1, 'pehli' => 1, 'pahla' => 1, 'pahli' => 1, 'पहला' => 1, 'पहली' => 1,
            'second' => 2, '2nd' => 2, 'doosra' => 2, 'dusra' => 2, 'doosri' => 2, 'dusri' => 2, 'दूसरा' => 2, 'दूसरी' => 2, 'दूसरे' => 2,
            'third' => 3, '3rd' => 3, 'teesra' => 3, 'tisra' => 3, 'teesri' => 3, 'तीसरा' => 3, 'तीसरी' => 3, 'तीसरे' => 3,
            'fourth' => 4, '4th' => 4, 'chautha' => 4, 'चौथा' => 4, 'चौथी' => 4, 'fifth' => 5, '5th' => 5, 'पांचवा' => 5, 'पांचवां' => 5, 'पांचवी' => 5];
        $n = 0;
        foreach ($ord as $w => $k) if (mb_strpos($t, ' ' . $w . ' ') !== false) { $n = $k; break; }
        if (!$n && preg_match('/(?:number|no|नंबर|room|hotel|कमरा|होटल) (\d)\b/u', $t, $m)) $n = (int)$m[1];
        $roomWord = (bool)preg_match('/\brooms?\b|कमरे|कमरा|कमरों|\bkamre\b|\bkamra\b/u', $t);
        $hotelOpen = $page === 'hotel' || !empty($ctx['hotel']);
        if ($hotelOpen) {
            if (preg_match('/^ (go )?back( please)? $|back to (the )?(list|hotels|results)|other hotels|\bwapas\b|\bwaapas\b|वापस|\bpeeche\b|\bpiche\b|list (dikhao|pe jao)|लिस्ट (दिखाओ|पर)/u', $t)) return $mk(['type' => 'back'], 'Back to the list');
            if (preg_match('/\bbook\b|बुक/u', $t) && preg_match('/cheap|sasta|sasti|सस्त/u', $t)) return $mk(['type' => 'book', 'n' => 0], 'Book the cheapest room');
            if (preg_match('/photo|picture|\bpics?\b|image|gallery|फ़ोटो|फोटो|तस्वीर/u', $t)) return $mk(['type' => 'photos'], 'Show the photos');
            if ($n && preg_match('/\bbook\b|बुक/u', $t)) return $mk(['type' => 'book', 'n' => $n], 'Book room ' . $n);
            if ($roomWord && !$n && preg_match('/\b(show|see|view|dikhao|batao|list|all)\b|दिखा|बताओ|^ (the )?rooms $|^ कमरे $/u', $t)) return $mk(['type' => 'rooms', 'n' => 0, 'name' => ''], 'Show the rooms');
            return null;
        }
        if ($page === 'list' && $listN > 0) {
            if ($n && $roomWord) return $mk(['type' => 'rooms', 'n' => $n, 'name' => ''], 'Show the rooms of stay ' . $n);
            if ($n && (preg_match('/\b(open|show|see|view|details|dikhao|kholo|khol do|wala|wali|go to|that one|this one)\b|खोल|दिखा|वाला|वाली/u', $t)
                || preg_match('/^ (the )?(\S+ )?(one|hotel|stay|number \d|\d) $|^ \S+ (hotel|होटल|वाला|वाली) $|^ \S+ $/u', $t))) {
                return $mk(['type' => 'open', 'n' => $n, 'name' => ''], 'Open stay ' . $n, 'Opening it now.');
            }
            // "open <hotel name>": a name from the list shown
            if (preg_match('/\b(open|show|kholo|dikhao)\b|खोल|दिखा/u', $t)) {
                // a word of the stay's name (5+ letters, not hotel / resort / beach...) that only one stay in the list has
                $hits = [];
                foreach ((array)($ctx['list'] ?? []) as $st) {
                    $nm = is_array($st) ? mb_strtolower(trim((string)($st['name'] ?? ''))) : '';
                    foreach (preg_split('/[^\p{L}\p{N}]+/u', $nm) ?: [] as $w) {
                        if (mb_strlen($w) >= 5 && !in_array($w, ['hotel', 'hotels', 'resort', 'resorts', 'beach', 'villa', 'villas', 'suites', 'stays', 'homestay', 'apartment', 'apartments', 'house', 'inn', 'palace', 'grand', 'royal', 'holiday', 'north', 'south', 'candolim', 'calangute', 'anjuna', 'panaji'], true)
                            && mb_strpos($t, ' ' . $w . ' ') !== false) { $hits[(int)($st['n'] ?? 0)] = $nm; break; }
                    }
                }
                if (count($hits) === 1) return $mk(['type' => 'open', 'n' => (int)array_key_first($hits), 'name' => ''], 'Open ' . reset($hits), 'Opening it now.');
            }
        }
        return null;
    }

    /** Spoken tours of the hotel pages from fixed sentences (English / Hindi): no AI call. Null = let the AI write it. */
    private static function hotelTour(string $kind, array $f, bool $hi): ?array
    {
        $rs = function ($v) use ($hi) { return number_format((int)$v) . ($hi ? ' रुपये' : ' rupees'); };
        // "300 m from Baga Beach" said in full
        $beach = function (string $b) use ($hi): string {
            if (!preg_match('/^([\d.,]+)\s*(m|km) from (.+)$/u', trim($b), $m)) return trim($b);
            $u = $m[2] === 'km' ? ($hi ? 'किलोमीटर' : 'kilometres') : ($hi ? 'मीटर' : 'metres');
            return $hi ? $m[3] . ' से ' . $m[1] . ' ' . $u : $m[1] . ' ' . $u . ' from ' . $m[3];
        };
        $ordEn = ['First', 'Second', 'Third', 'Fourth']; $ordHi = ['पहला', 'दूसरा', 'तीसरा', 'चौथा'];
        $lines = [];
        if ($kind === 'results') {
            $found = (int)($f['found'] ?? 0);
            $place = trim((string)($f['place'] ?? '')) ?: 'Goa';
            if ($found < 1) {
                $lines[] = ['text' => $hi ? $place . ' में इन तारीखों के लिए कोई होटल नहीं मिला। कोई दूसरी जगह बताइए, या फ़िल्टर बदलिए।'
                    : 'I found no stays in ' . $place . ' for these dates. Try another area, or change the filters.', 'n' => 0];
            } else {
                $lines[] = ['text' => $hi ? $place . ' में ' . $found . ' होटल मिले।' : 'I found ' . $found . ' stay' . ($found > 1 ? 's' : '') . ' in ' . $place . '.', 'n' => 0];
                foreach (array_slice(array_values(array_filter((array)($f['top'] ?? []), 'is_array')), 0, 3) as $i => $x) {
                    $st = (int)($x['stars'] ?? 0); $ra = (float)($x['rating'] ?? 0); $pr = (int)($x['price_per_night_inr'] ?? 0); $be = $beach((string)($x['beach'] ?? ''));
                    $parts = array_filter([trim((string)($x['name'] ?? '')),
                        $st > 0 ? ($hi ? $st . ' स्टार' : $st . '-star') : '', $ra > 0 ? ($hi ? 'रेटिंग ' . $ra : 'rated ' . $ra) : '',
                        $pr > 0 ? $rs($pr) . ($hi ? ' प्रति रात' : ' a night') : '', $be]);
                    $lines[] = ['text' => ($hi ? $ordHi[$i] : $ordEn[$i]) . ', ' . implode(', ', $parts) . ($hi ? '।' : '.'), 'n' => (int)($x['n'] ?? $i + 1)];
                }
                $lines[] = ['text' => $hi ? 'कौन सा खोलूँ? उसका नंबर बताइए, या बाकी के बारे में पूछिए।' : 'Which one shall I open? Say its number, or ask me about the others.', 'n' => 0];
            }
        } elseif ($kind === 'hotel') {
            $name = trim((string)($f['name'] ?? ''));
            if ($name === '') return null;
            $st = (int)($f['stars'] ?? 0); $ra = (float)($f['rating'] ?? 0); $rv = (int)($f['reviews'] ?? 0);
            $area = trim((string)($f['area'] ?? '')); $be = $beach((string)($f['beach'] ?? ''));
            $ov = $hi
                ? $name . ($st > 0 || $area !== '' ? ', ' . ($area !== '' ? $area . ' में ' : '') . ($st > 0 ? $st . ' स्टार ' : '') . 'होटल है' : '') . ($ra > 0 ? ', मेहमानों की रेटिंग ' . $ra . ($rv > 0 ? ' (' . $rv . ' रिव्यू)' : '') : '') . ($be !== '' ? ', ' . $be : '') . '।'
                : $name . ($st > 0 || $area !== '' ? ' is a ' . ($st > 0 ? $st . '-star ' : '') . 'stay' . ($area !== '' ? ' in ' . $area : '') : '') . ($ra > 0 ? ', with a guest rating of ' . $ra . ($rv > 0 ? ' from ' . $rv . ' reviews' : '') : '') . ($be !== '' ? ', ' . $be : '') . '.';
            $lines[] = ['text' => $ov, 'section' => 'overview'];
            $fac = array_values(array_filter(array_map('strval', (array)($f['facilities'] ?? []))));
            $want = ['pool', 'spa', 'restaurant', 'bar', 'wifi', 'parking', 'breakfast', 'fitness', 'gym', 'airport', 'beach', 'room service'];
            $pick = [];
            foreach ($want as $w) foreach ($fac as $x) if (count($pick) < 3 && stripos($x, $w) !== false && !in_array($x, $pick, true)) { $pick[] = $x; break; }
            foreach ($fac as $x) if (count($pick) < 3 && !in_array($x, $pick, true)) $pick[] = $x;
            if ($pick) {
                if (!$hi) $pick = array_map(function ($x) { return preg_replace_callback('/\b(?!WiFi\b)[A-Z][a-z]+\b/', function ($m) { return strtolower($m[0]); }, $x); }, $pick);
                $last = array_pop($pick);
                $list = $pick ? implode(', ', $pick) . ($hi ? ' और ' : ' and ') . $last : $last;
                $lines[] = ['text' => $hi ? 'यहाँ ' . $list . ' की सुविधा है।' : 'It has ' . $list . '.', 'section' => 'amenities'];
            }
            $rooms = array_values(array_filter((array)($f['rooms'] ?? []), 'is_array'));
            $prices = array_filter(array_map(function ($r) { return (int)($r['price_per_night_inr'] ?? 0); }, $rooms));
            if ($rooms && $prices) {
                $cheap = $rooms[array_search(min($prices), array_map(function ($r) { return (int)($r['price_per_night_inr'] ?? 0); }, $rooms), true)];
                $cnt = (int)($f['rooms_available'] ?? count($rooms)) ?: count($rooms);
                $lines[] = ['text' => $hi ? $cnt . ' तरह के कमरे हैं, सबसे सस्ता ' . trim((string)($cheap['name'] ?? '')) . ', ' . $rs(min($prices)) . ' प्रति रात।'
                    : 'There ' . ($cnt > 1 ? 'are ' . $cnt . ' room types' : 'is 1 room type') . '; the cheapest is ' . trim((string)($cheap['name'] ?? '')) . ' at ' . $rs(min($prices)) . ' a night.', 'section' => 'rooms'];
            }
            $lines[] = ['text' => $hi ? 'इस होटल के बारे में कुछ भी पूछिए, या मैं कमरे दिखाऊँ?' : 'You can ask me anything about this hotel, or shall I show you the rooms?', 'section' => ''];
        } else {
            $rooms = array_slice(array_values(array_filter((array)($f['rooms'] ?? []), 'is_array')), 0, 4);
            if (!$rooms) return null;
            foreach ($rooms as $i => $r) {
                $pr = (int)($r['price_per_night_inr'] ?? 0); $meal = trim((string)($r['meal'] ?? ''));
                $parts = array_filter([trim((string)($r['name'] ?? '')), $pr > 0 ? $rs($pr) . ($hi ? ' प्रति रात' : ' a night') : '', $meal,
                    !empty($r['free_cancellation']) ? ($hi ? 'फ्री कैंसलेशन' : 'free cancellation') : '', trim((string)($r['view'] ?? ''))]);
                $k = (int)($r['n'] ?? $i + 1);
                $lines[] = ['text' => ($hi ? 'कमरा ' . $k : 'Room ' . $k) . ', ' . implode(', ', $parts) . ($hi ? '।' : '.'), 'room' => $k];
            }
            $lines[] = ['text' => $hi ? 'कौन सा कमरा बुक करूँ? नंबर बताइए, जैसे पहला कमरा।' : 'Which room shall I book? Say its number, like the first room.', 'room' => 0];
        }
        $lines = array_map(function ($l) { return ['text' => $l['text'], 'n' => (int)($l['n'] ?? 0), 'room' => (int)($l['room'] ?? 0), 'section' => (string)($l['section'] ?? '')]; }, $lines);
        return ['success' => true, 'reply' => implode(' ', array_column($lines, 'text')), 'lines' => $lines, 'lang' => 'en-IN'];
    }

    /**
     * Jenny: a question about another service (cars, bikes, taxi, packages, tours, guide, visa, trip plan, bookings, rules),
     * said in English, goes straight to the website's assistant (Luzia) with no AI call here. $svc: the ongoing topic, so
     * follow-ups ("3 days", "15 January", "the second one", "yes") continue it. Hindi speech still goes to the AI (it gives
     * the English words Luzia needs).
     */
    private static function quickService(string $heard, string $svc): ?array
    {
        if (preg_match('/[^\x00-\x7F]/u', $heard)) return null;
        $t = ' ' . trim((string)preg_replace('/\s+/', ' ', strtolower((string)preg_replace('/[^A-Za-z0-9 ]+/', ' ', $heard)))) . ' ';
        // hotels and flights have their own actions
        if (preg_match('/\b(hotels?|stays?|resorts?|rooms?|villas?|homestays?|flights?|fly|airline|plane)\b/', $t)) return null;
        $topics = [
            'trip' => '/\b(plan|make|build|create)( \w+){0,4} (trip|holiday|vacation|itinerary)\b|\bitinerary\b|\bcraft my trip\b|\btrip plan\b/',
            'taxi' => '/\b(taxi|taxis|cab|cabs|chauffeur|with driver|airport (pickup|pick up|drop|transfer)|pickup from (the )?airport)\b/',
            'bike' => '/\b(bike|bikes|scooter|scooters|scooty|activa|motorcycle|motorbike|royal enfield|two wheeler)\b/',
            'car' => '/\b(car|cars|self drive|selfdrive|suv|jeep|thar|swift|innova|creta)\b/',
            'package' => '/\b(package|packages|honeymoon)\b/',
            'activity' => '/\b(tour|tours|activity|activities|sightseeing|cruise|water sports?|parasailing|scuba|snorkel\w*|dudhsagar|dolphin|trek\w*|kayak\w*|jet ski|casino|things to do)\b/',
            'guide' => '/\b(tour guide|guide|guides)\b/',
            'visa' => '/\bvisa\b/',
            'booking' => '/\b(my booking|my bookings|booking status|voucher|booking id|track (my )?booking)\b/',
            'policy' => '/\b(refund|cancellation policy|cancel policy|gst|deposit|payment options?|pay later)\b/',
        ];
        $topic = '';
        foreach ($topics as $k => $re) if (preg_match($re, $t)) { $topic = $k; break; }
        if ($topic === '' && $svc !== '') {
            // a follow-up of the ongoing topic, unless it is clearly something else (a question about the page...)
            if (count(preg_split('/\s+/', trim($t)) ?: []) > 16) return null;
            $topic = $svc;
        }
        if ($topic === '') return null;
        return ['english' => $heard, 'lang' => 'en-IN', 'reply' => '', 'action' => ['type' => 'service', 'topic' => $topic], 'focus' => [], 'line' => '', 'quick' => true];
    }

    /**
     * Jenny says the website assistant's answer from fixed sentences (no AI call): its first line, up to 3 items with prices
     * (and trip totals when given), and its question. English; Hindi only for item lists without a question. Null = use the AI.
     */
    private static function serviceSay(array $f, string $replyLang): ?string
    {
        $hi = $replyLang === 'Hindi';
        if ($replyLang !== '' && !$hi) return null;
        $raw = mb_substr((string)($f['text'] ?? ''), 0, 4000);
        $clean = function (string $x): string {
            $x = (string)preg_replace('/\[([^\]]+)\]\([^)]*\)/u', '$1', $x);
            $x = str_replace(['**', '__', '`', '*'], '', $x);
            $x = (string)preg_replace('/[\x{1F000}-\x{1FAFF}\x{2600}-\x{27BF}\x{FE0F}\x{200D}\x{2190}-\x{21FF}\x{2B00}-\x{2BFF}]/u', '  ', $x);
            $x = (string)preg_replace('/([a-z0-9])\s{2,}([A-Z])/u', '$1. $2', $x); // an emoji between two sentences
            $x = (string)preg_replace('/₹\s?([\d,]+)\s*\/\s*(day|night|person)/u', '$1 rupees per $2', $x);
            $x = (string)preg_replace('/₹\s?([\d,]+)/u', '$1 rupees', $x);
            $x = (string)preg_replace('/^[\s•\-–·>#]+/u', '', $x);
            return trim((string)preg_replace('/\s+/u', ' ', $x));
        };
        $lines = array_values(array_filter(array_map($clean, preg_split('/\n+/u', $raw) ?: []), function ($l) { return $l !== ''; }));
        $question = '';
        foreach (array_reverse($lines) as $l) {
            if (preg_match_all('/[^.!?]*\?/u', $l, $m) && $m[0]) { $question = trim((string)end($m[0])); break; }
        }
        $items = [];
        foreach (array_slice((array)($f['items'] ?? []), 0, 3) as $it) if (is_array($it) && trim((string)($it['title'] ?? '')) !== '') $items[] = $it;
        $opened = !empty($f['opened']);
        if ($hi && ($question !== '' || !$items)) return null; // Hindi words for a free answer need the AI
        // trip totals in the answer ("Total for 3 days: ... Swift ... = ₹5,206")
        $days = preg_match('/total for (\d+) days?/iu', $raw, $dm) ? (int)$dm[1] : 0;
        $totalOf = function (string $title) use ($raw, $days): int {
            if (!$days) return 0;
            foreach (preg_split('/\n+/u', $raw) ?: [] as $l) {
                if (mb_stripos($l, $title) !== false && preg_match('/=\s*\**\s*₹\s?([\d,]+)\**\s*$/u', trim($l), $m)) return (int)str_replace(',', '', $m[1]);
            }
            return 0;
        };
        $unitEn = ['/day' => ' a day', '/night' => ' a night', '/person' => ' per person'];
        $unitHi = ['/day' => ' प्रति दिन', '/night' => ' प्रति रात', '/person' => ' प्रति व्यक्ति'];
        $ordEn = ['First', 'Second', 'Third']; $ordHi = ['पहला', 'दूसरा', 'तीसरा'];
        $out = [];
        if ($items) {
            $head = $lines[0] ?? '';
            if (!$hi && $head !== '' && !preg_match('/[^\x00-\x7F–—₹]/u', $head) && count(preg_split('/\s+/u', $head) ?: []) <= 22 && !preg_match('/\?\s*$/u', $head) && !preg_match('/^(tap|click|prices are)/i', $head)) $out[] = rtrim($head, ' .:') . '.';
            elseif ($hi) $out[] = count($items) . ' विकल्प' . ' मिले।';
            foreach ($items as $i => $it) {
                $title = trim((string)$it['title']);
                $pr = (int)($it['price'] ?? 0);
                $u = (string)($it['unit'] ?? '');
                $tot = $totalOf($title);
                $price = $pr > 0 ? ($hi ? number_format($pr) . ' रुपये' . ($unitHi[$u] ?? '') : (trim((string)($it['price_prefix'] ?? '')) !== '' ? 'from ' : '') . number_format($pr) . ' rupees' . ($unitEn[$u] ?? '')) : '';
                if ($tot > 0) $price .= $hi ? ', ' . $days . ' दिन का कुल ' . number_format($tot) . ' रुपये' : ', ' . number_format($tot) . ' rupees in total for ' . $days . ' days';
                $out[] = ($hi ? $ordHi[$i] : $ordEn[$i]) . ', ' . $title . ($price !== '' ? ', ' . $price : '') . ($hi ? '।' : '.');
            }
            if ($opened) $out[] = $hi ? 'मैंने इन्हें स्क्रीन पर खोल दिया है।' : 'I have opened them on the screen for you.';
            if ($question !== '') $out[] = $question;
        } else {
            // a plain answer: its first 2 sentences (and its question)
            $text = implode(' ', $lines);
            $sent = preg_split('/(?<=[.!?])\s+/u', $text) ?: [];
            $pick = [];
            foreach ($sent as $x) { if (count($pick) >= 2 || count(preg_split('/\s+/u', implode(' ', array_merge($pick, [$x]))) ?: []) > 45) break; $pick[] = $x; }
            if (!$pick) return null;
            if ($question !== '' && !in_array($question, $pick, true) && mb_strpos(implode(' ', $pick), $question) === false) $pick[] = $question;
            $out = $pick;
            if ($opened) $out[] = 'I have opened the page for you.';
        }
        $say = trim(implode(' ', $out));
        return $say === '' ? null : ($hi ? $say : $say);
    }

    /** Spoken tour of the flight results from fixed sentences (English / Hindi): no AI call. */
    private static function flightTour(array $f, bool $hi): array
    {
        $clock = function (string $hm) use ($hi): string {
            if (!preg_match('/^(\d{1,2}):(\d{2})$/', $hm, $m)) return $hm;
            $h = (int)$m[1]; $t = (($h % 12) ?: 12) . ($m[2] === '00' ? '' : ':' . $m[2]);
            if ($hi) return ($h >= 4 && $h < 12 ? 'सुबह' : ($h >= 12 && $h < 16 ? 'दोपहर' : ($h >= 16 && $h < 20 ? 'शाम' : 'रात'))) . ' ' . $t . ' बजे';
            return $t . ' ' . ($h >= 4 && $h < 12 ? 'in the morning' : ($h >= 12 && $h < 17 ? 'in the afternoon' : ($h >= 17 && $h < 21 ? 'in the evening' : 'at night')));
        };
        $span = function (string $d) use ($hi): string {
            $h = preg_match('/(\d+)\s*h/', $d, $a) ? (int)$a[1] : 0;
            $mi = preg_match('/(\d+)\s*m/', $d, $b) ? (int)$b[1] : 0;
            if (!$h && !$mi) return '';
            if ($hi) return trim(($h ? $h . ($h === 1 ? ' घंटा ' : ' घंटे ') : '') . ($mi ? $mi . ' मिनट' : ''));
            return trim(($h ? $h . ($h === 1 ? ' hour ' : ' hours ') : '') . ($mi ? $mi . ' minutes' : ''));
        };
        $hiMonths = ['', 'जनवरी', 'फरवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
        $iso = (string)($f['date_iso'] ?? '');
        $ts = preg_match('/^\d{4}-\d{2}-\d{2}$/', $iso) ? strtotime($iso) : false;
        $date = $ts ? ($hi ? date('j', $ts) . ' ' . $hiMonths[(int)date('n', $ts)] : date('l, j F', $ts)) : (string)($f['date'] ?? '');
        $route = (string)($f['route'] ?? '');
        if ($hi) $route = str_replace(' to ', ' से ', $route);
        $applied = trim((string)($f['applied'] ?? ''));
        if ($hi && $applied !== '') {
            $applied = strtr($applied, ['Non stop' => 'नॉन स्टॉप', '1 stop' => '1 स्टॉप', '2+ stops' => '2 से ज़्यादा स्टॉप', 'Fastest first' => 'सबसे तेज़ पहले',
                'Cheapest first' => 'सबसे सस्ती पहले', 'Earliest first' => 'सबसे सुबह वाली पहले', 'Latest first' => 'सबसे देर वाली पहले', 'Non Stop First' => 'नॉन स्टॉप पहले',
                'Check-in baggage' => 'चेक-इन सामान के साथ', 'Refundable' => 'रिफंडेबल', 'Early morning departure' => 'सुबह जल्दी की', 'Morning departure' => 'सुबह की',
                'Afternoon departure' => 'दोपहर की', 'Evening / night departure' => 'शाम या रात की', 'all filters removed' => 'सारे फ़िल्टर हटाए गए', 'Up to ' => 'अधिकतम ']);
        }
        $found = (int)($f['found'] ?? 0);
        $lines = [];
        if ($found < 1) {
            $lines[] = ['text' => $hi ? $route . ' के लिए ' . $date . ' को कोई फ़्लाइट नहीं मिली। कोई दूसरी तारीख बताइए, या बोलिए सारी फ़्लाइट दिखाओ।'
                : 'I found no flights for ' . $route . ' on ' . $date . ($applied !== '' ? ' with ' . strtolower($applied) : '') . '. Try another date, or say show all flights.', 'n' => 0];
        } else {
            $head = $hi ? $route . ' के लिए ' . $date . ' को ' . $found . ' फ़्लाइट मिलीं' . ($applied !== '' ? ', ' . $applied : '') . '।'
                : 'I found ' . $found . ' flight' . ($found > 1 ? 's' : '') . ' for ' . $route . ' on ' . $date . ($applied !== '' ? ', ' . strtolower($applied) : '') . '.';
            if (trim((string)($f['not_understood'] ?? '')) !== '') $head .= $hi ? ' माफ़ कीजिए, "' . $f['not_understood'] . '" फ़िल्टर नहीं लगा पाई।' : ' Sorry, I could not set "' . $f['not_understood'] . '".';
            $lines[] = ['text' => $head, 'n' => 0];
            $ordEn = ['First', 'Second', 'Third']; $ordHi = ['पहली', 'दूसरी', 'तीसरी'];
            foreach (array_slice(array_values(array_filter((array)($f['top'] ?? []), 'is_array')), 0, 3) as $i => $x) {
                $stops = (string)($x['stops'] ?? '');
                if ($hi) $stops = $stops === 'non stop' ? 'नॉन स्टॉप' : (string)preg_replace('/(\d+) stops?/', '$1 स्टॉप', $stops);
                // a different airport from the one searched (Mopa, not Dabolim; Navi Mumbai, not Mumbai): she names both airports
                $ap = trim((string)($x['airports'] ?? ''));
                if ($ap !== '') $ap = $hi ? str_replace(' to ', ' से ', $ap) : 'from ' . $ap;
                $parts = array_filter([trim((string)($x['airline'] ?? '')), $ap, $clock((string)($x['departs'] ?? '')), $span((string)($x['flight_time'] ?? '')), $stops,
                    number_format((int)($x['price'] ?? 0)) . ($hi ? ' रुपये' : ' rupees') . (stripos((string)($x['price_for'] ?? ''), 'total') !== false ? ($hi ? ' कुल' : ' in total') : '')]);
                $lines[] = ['text' => ($hi ? $ordHi[$i] : $ordEn[$i]) . ', ' . implode(', ', $parts) . ($hi ? '।' : '.'), 'n' => (int)($x['n'] ?? $i + 1)];
            }
            $lines[] = ['text' => $hi ? 'क्या मैं सबसे तेज़ या नॉन स्टॉप फ़्लाइट दिखाऊँ? या बोलिए पहली फ़्लाइट बुक करो।'
                : 'Shall I change the sort or filters, like fastest or non stop only? Or say book the first flight.', 'n' => 0];
        }
        $lines = array_map(function ($l) { return ['text' => $l['text'], 'n' => $l['n'], 'room' => 0, 'section' => '']; }, $lines);
        return ['success' => true, 'reply' => implode(' ', array_column($lines, 'text')), 'lines' => $lines, 'lang' => 'en-IN'];
    }

    /**
     * Spoken tour of the fares window (one flight's fare options) from fixed sentences (English / Hindi): no AI call.
     * One line per fare (at most 4), each with "fare" = its number, so the window lights that fare up while it is said.
     */
    private static function fareTour(array $f, bool $hi): array
    {
        $rs = function ($v) use ($hi) { return number_format((int)$v) . ($hi ? ' रुपये' : ' rupees'); };
        $clock = '';
        if (preg_match('/^(\d{1,2}):(\d{2})$/', (string)($f['departs'] ?? ''), $m)) {
            $h = (int)$m[1]; $t = (($h % 12) ?: 12) . ($m[2] === '00' ? '' : ':' . $m[2]);
            $clock = $hi ? ($h >= 4 && $h < 12 ? 'सुबह' : ($h >= 12 && $h < 16 ? 'दोपहर' : ($h >= 16 && $h < 20 ? 'शाम' : 'रात'))) . ' ' . $t . ' बजे'
                : $t . ' ' . ($h >= 4 && $h < 12 ? 'in the morning' : ($h >= 12 && $h < 17 ? 'in the afternoon' : ($h >= 17 && $h < 21 ? 'in the evening' : 'at night')));
        }
        $fares = array_values(array_filter((array)($f['fares'] ?? []), 'is_array'));
        $air = trim((string)($f['airline'] ?? ''));
        $nFl = (int)($f['flight_n'] ?? 0);
        $total = stripos((string)($f['price_for'] ?? ''), 'total') !== false;
        $k = count($fares);
        $who = trim(($nFl > 0 ? ($hi ? 'फ़्लाइट ' . $nFl : 'flight ' . $nFl) : '') . ($air !== '' ? ', ' . $air : '') . ($clock !== '' ? ($hi ? ', ' : ' at ') . $clock : ''), ', ');
        $lines = [];
        if ($k < 1) {
            $lines[] = ['text' => $hi ? 'इस फ़्लाइट के फ़ेयर अभी नहीं मिले। कृपया दूसरी फ़्लाइट चुनिए।' : 'I could not get the fares of this flight. Please choose another flight.', 'fare' => 0];
        } else {
            $lines[] = ['text' => $hi ? ($who !== '' ? $who . ' के ' : 'इस फ़्लाइट के ') . $k . ' फ़ेयर हैं।'
                : 'Here are the fares' . ($who !== '' ? ' of ' . $who : '') . '. There ' . ($k === 1 ? 'is one fare.' : 'are ' . $k . ' fares.'), 'fare' => 0];
            $ordEn = ['First', 'Second', 'Third', 'Fourth']; $ordHi = ['पहला', 'दूसरा', 'तीसरा', 'चौथा'];
            foreach (array_slice($fares, 0, 4) as $i => $x) {
                $name = trim((string)($x['name'] ?? ''));
                $name = $name === '' || strtolower($name) === 'standard fare' ? ($hi ? 'स्टैंडर्ड' : 'Standard') : ucwords(strtolower($name));
                $cab = (int)($x['cabin_kg'] ?? 0); $chk = (int)($x['check_in_kg'] ?? 0);
                $bits = $hi ? array_filter([
                    $cab > 0 ? $cab . ' किलो केबिन बैग' : '',
                    $chk > 0 ? $chk . ' किलो चेक-इन बैग' : 'चेक-इन बैग नहीं',
                    !empty($x['refundable']) ? 'रिफंडेबल' : 'नॉन-रिफंडेबल',
                ]) : array_filter([
                    $cab > 0 ? $cab . ' kg cabin bag' : '',
                    $chk > 0 ? $chk . ' kg check-in bag' : 'no check-in bag',
                    !empty($x['refundable']) ? 'refundable' : 'non-refundable',
                ]);
                $lines[] = ['text' => $hi ? $ordHi[$i] . ', ' . $name . ' फ़ेयर, ' . $rs($x['price'] ?? 0) . ($total ? ' कुल' : '') . ': ' . implode(', ', $bits) . '।'
                    : $ordEn[$i] . ', ' . $name . ' fare, ' . $rs($x['price'] ?? 0) . ($total ? ' in total' : '') . ': ' . implode(', ', $bits) . '.', 'fare' => (int)($x['n'] ?? $i + 1)];
            }
            if ($k > 4) $lines[] = ['text' => $hi ? 'स्क्रीन पर ' . ($k - 4) . ' और फ़ेयर हैं।' : 'There ' . ($k - 4 === 1 ? 'is one more fare' : 'are ' . ($k - 4) . ' more fares') . ' on the screen.', 'fare' => 0];
            $lines[] = ['text' => !empty($f['booking_open'])
                ? ($hi ? 'कौन सा फ़ेयर बुक करूँ? बोलिए पहला फ़ेयर, या उसका नाम।' : 'Which fare shall I book? Say the first fare, or its name.')
                : ($hi ? self::HI_FIXED['Online booking for these flights is coming soon. To book now, please contact WOW GOA.'] : 'Online booking for these flights is coming soon. To book now, please contact WOW GOA.'), 'fare' => 0];
        }
        $lines = array_map(function ($l) { return ['text' => $l['text'], 'n' => 0, 'room' => 0, 'section' => '', 'fare' => $l['fare']]; }, $lines);
        return ['success' => true, 'reply' => implode(' ', array_column($lines, 'text')), 'lines' => $lines, 'lang' => 'en-IN'];
    }

    /** A fixed English line in the conversation's language: Hindi from HI_FIXED (no AI call), other languages translated. */
    private static function tr(string $en, string $replyLang): string
    {
        if ($replyLang === '' || $en === '') return $en;
        if ($replyLang === 'Hindi' && isset(self::HI_FIXED[$en])) return self::HI_FIXED[$en];
        return self::inLang($en, $replyLang);
    }

    /** Hotel stay dates and guests from the AI: dates as YYYY-MM-DD or '', adults / rooms 0 = keep what the page has. */
    private static function cleanStay(array $a): array
    {
        $day = function ($v) { $d = trim((string)(is_scalar($v) ? $v : '')); return preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) && strtotime($d) ? $d : ''; };
        return [
            'checkin' => $day($a['checkin'] ?? ''),
            'checkout' => $day($a['checkout'] ?? ''),
            'adults' => max(0, min(16, (int)($a['adults'] ?? 0))),
            'rooms' => max(0, min(8, (int)($a['rooms'] ?? 0))),
        ];
    }

    /**
     * Stay dates checked here, not left to the AI: a date said without a year is the next such date, check-out is after
     * check-in (none said: the same number of nights as now), at most 30 nights, within the next year.
     * Returns '' when the dates are fine (or none were said), else what Jenny says instead.
     */
    private static function fixStayDates(array &$a, string $todayIso, int $nightsNow): string
    {
        $ci = (string)($a['checkin'] ?? '');
        $co = (string)($a['checkout'] ?? '');
        if ($ci === '' && $co === '') return '';
        $next = function (string $d) use ($todayIso) {
            if ($d === '' || $d >= $todayIso) return $d;
            $n = date('Y-m-d', strtotime($d . ' +1 year'));
            return $n >= $todayIso ? $n : '';
        };
        $ci = $next($ci);
        $co = $next($co);
        if ($ci === '') { $a['checkin'] = ''; $a['checkout'] = ''; return 'Which date do you want to check in? For example, 20 January.'; }
        if ($co !== '' && $co <= $ci) {
            // "30 December to 2 January": the check-out is in the next year
            $later = date('Y-m-d', strtotime($co . ' +1 year'));
            $co = $later > $ci ? $later : '';
        }
        if ($co === '') $co = date('Y-m-d', strtotime($ci . ' +' . max(1, min(30, $nightsNow)) . ' days'));
        $a['checkin'] = $ci;
        $a['checkout'] = $co;
        if ((strtotime($co) - strtotime($ci)) / 86400 > 30) return 'Please choose 30 nights or fewer.';
        if ($ci > date('Y-m-d', strtotime($todayIso . ' +350 days'))) return 'Please choose dates within the next year.';
        return '';
    }

    /** "20 to 22 January" / "30 January to 2 February". */
    private static function stayRange(string $ci, string $co): string
    {
        $a = strtotime($ci); $b = strtotime($co);
        return date('Y-m', $a) === date('Y-m', $b) ? date('j', $a) . ' to ' . date('j F', $b) : date('j F', $a) . ' to ' . date('j F', $b);
    }

    /**
     * Speech-to-text made words out of noise: "Pfff. Pfff. Pfff.", "The first resort is a The first resort is a",
     * "Thanks for watching". A real answer repeated once ("yes yes", "bye bye") is not noise.
     */
    private static function isNoise(string $heard): bool
    {
        $t = trim((string)preg_replace('/\s+/u', ' ', mb_strtolower((string)preg_replace('/[^\p{L}\p{M}\p{N}\' ]+/u', ' ', $heard))));
        if ($t === '') return true;
        if (preg_match('/^((p+f+|p+h+|h+m+|u+h+|u+m+|a+h+|o+h+|s+h+|m+|t+s+k*|h+u+h+)( |$))+$/u', $t)) return true;
        if (preg_match('/\b(thanks? (you )?for watching|like and subscribe|subscribe to (my|the|our) channel|subtitles? by|amara org|transcribed by)\b/u', $t)) return true;
        // the same few words again and again, and nothing else
        $w = explode(' ', $t);
        $n = count($w);
        for ($len = 2; $len * 2 <= $n; $len++) {
            if (count(array_unique(array_slice($w, 0, $len))) < 2) continue; // "ok ok ok ok", "no no no no" are real answers
            $same = true;
            for ($i = $len; $i < $n; $i++) if ($w[$i] !== $w[$i % $len]) { $same = false; break; }
            if ($same) return true;
        }
        return false;
    }

    /** "bye", "end the call", "that's all, thank you", "call band karo": the customer is done (no AI call). */
    private static function quickEnd(string $heard, string $sttLang): ?array
    {
        $t = ' ' . trim((string)preg_replace('/\s+/u', ' ', mb_strtolower((string)preg_replace('/[^\p{L}\p{M}\p{N}\' ]+/u', ' ', $heard)))) . ' ';
        if (count(preg_split('/\s+/u', trim($t)) ?: []) > 8) return null;
        $end = '/^ (ok |okay |thanks |thank you |thank you so much |no |no thanks |nothing )*(bye|bye bye|goodbye|good bye|tata|alvida)( jenny| thanks| thank you)? $'
            . '|\b(end|cut|close|stop|disconnect|finish) (the |this |my )?call\b|\bhang up\b|^ (that\'s all|that is all|nothing else|no more questions)( thanks| thank you)? $'
            . '|call (band|cut|khatam) (karo|kar do|kijiye)|फ़?ोन (रखो|रख दो|काटो)|कॉल (बंद|काटो|खत्म)|^ (बाय|अलविदा|धन्यवाद बाय) $/u';
        if (!preg_match($end, $t)) return null;
        $hi = preg_match('/[\x{0900}-\x{097F}]/u', $heard) || strtolower($sttLang) === 'hindi';
        return ['english' => preg_match('/[^\x00-\x7F]/u', $heard) ? 'End the call' : $heard, 'lang' => $hi ? 'hi-IN' : 'en-IN',
            'reply' => self::GOODBYE, 'action' => ['type' => 'end'], 'focus' => [], 'line' => '', 'quick' => true];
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
            $out += self::cleanStay($a); // stay dates / guests, when the customer said them with the search
        } elseif ($type === 'open') {
            $out['n'] = max(0, min(50, (int)($a['n'] ?? 0)));
            $out['name'] = $s($a['name'] ?? '', 80);
        } elseif ($type === 'room_info' || $type === 'book') {
            $out['n'] = max(0, min(30, (int)($a['n'] ?? 0)));
        } elseif ($type === 'service') {
            $out['topic'] = in_array($a['topic'] ?? '', self::SERVICE_TOPICS, true) ? $a['topic'] : 'other';
        } elseif ($type === 'flight') {
            $city = function ($v) use ($s) { return trim((string)preg_replace('/[^\p{L} .\'-]/u', '', $s($v, 40))); };
            $code = function ($v, string $cityName) use ($s) {
                $c = strtoupper($s($v, 3));
                $k = strtolower($cityName);
                if (isset(self::CITY_AIRPORTS[$k]) && !($k === 'goa' && in_array($c, ['GOI', 'GOX'], true))) return self::CITY_AIRPORTS[$k];
                if ($c === 'GOA') return 'GOI';
                return preg_match('/^[A-Z]{3}$/', $c) ? $c : '';
            };
            $day = function ($v) use ($s) { $d = $s($v, 10); return preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) && strtotime($d) ? $d : ''; };
            $out['from_city'] = $city($a['from_city'] ?? '');
            $out['to_city'] = $city($a['to_city'] ?? '');
            $out['from'] = $code($a['from'] ?? '', $out['from_city']);
            $out['to'] = $code($a['to'] ?? '', $out['to_city']);
            $out['date'] = $day($a['date'] ?? '');
            $out['return_date'] = $day($a['return_date'] ?? '');
            $out['adults'] = max(1, min(6, (int)($a['adults'] ?? 1)));
            $out['children'] = max(0, min(5, (int)($a['children'] ?? 0)));
            $out['sort'] = in_array($a['sort'] ?? '', self::FLIGHT_SORTS, true) ? $a['sort'] : '';
            $w = $s($a['wish'] ?? '', 120);
            $out['wish'] = preg_match('/[^\x00-\x7F]/u', $w) ? '' : $w;
            $out['clear'] = !empty($a['clear']);
            $out['view'] = max(0, min(30, (int)($a['view'] ?? 0)));
            $out['fare'] = max(0, min(10, (int)($a['fare'] ?? 0)));
        } elseif ($type === 'rooms') {
            $out['n'] = max(0, min(50, (int)($a['n'] ?? 0)));   // on the list page: which stay to open first
            $out['name'] = $s($a['name'] ?? '', 80);
        } elseif ($type === 'scroll') {
            $out['dir'] = in_array($a['dir'] ?? '', ['up', 'down', 'top', 'bottom'], true) ? $a['dir'] : 'down';
        } elseif ($type === 'dates') {
            $out += self::cleanStay($a);
        } elseif ($type === 'guest') {
            $out['first_name'] = $s($a['first_name'] ?? '', 40);
            $out['last_name'] = $s($a['last_name'] ?? '', 40);
            $phone = preg_replace('/[^\d+]/', '', $s($a['phone'] ?? '', 20));
            $out['phone'] = strlen((string)$phone) >= 8 ? $phone : '';
            $email = $s($a['email'] ?? '', 80);
            $out['email'] = filter_var($email, FILTER_VALIDATE_EMAIL) ? $email : '';
        } elseif ($type === 'car') {
            // the cars list's filters, a car to open / book, rental dates
            $day = function ($v) use ($s) { $d = $s($v, 10); return preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1]) ? $d : ''; };
            $low = function ($k) use ($a, $s) { return strtolower($s($a[$k] ?? '', 20)); };
            $out['fuel'] = in_array($low('fuel'), self::CAR_FUELS, true) ? $low('fuel') : '';
            $out['gear'] = in_array($low('gear'), self::CAR_GEARS, true) ? $low('gear') : '';
            $out['body'] = in_array($low('body'), self::CAR_BODIES, true) ? $low('body') : '';
            $seats = (int)($a['seats'] ?? 0);
            $out['seats'] = $seats >= 2 && $seats <= 9 ? $seats : 0;
            $out['max_price'] = max(0, min(100000, (int)($a['max_price'] ?? 0)));
            $out['sort'] = in_array($low('sort'), self::CAR_SORTS, true) ? $low('sort') : '';
            $out['clear'] = !empty($a['clear']);
            $out['open'] = max(0, min(50, (int)($a['open'] ?? 0)));
            $out['name'] = $s($a['name'] ?? '', 60);
            $out['book'] = !empty($a['book']);
            $out['pickup'] = $day($a['pickup'] ?? '');
            $out['drop'] = $day($a['drop'] ?? '');
        } elseif ($type === 'car_form' || $type === 'car_ask') {
            // the car booking form: only the details that were understood, each checked like the form checks it
            $day = function ($v) use ($s) { $d = $s($v, 10); return preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1]) ? $d : ''; };
            $nm = trim((string)preg_replace('/\s+/', ' ', $s($a['name'] ?? '', 60)));
            if (preg_match('/^[A-Za-z][A-Za-z \'.-]{0,59}$/', $nm)) $out['name'] = $nm;
            if (($p = self::fcPhone($s($a['phone'] ?? '', 20))) !== '') $out['phone'] = $p;
            if (($e = self::fcEmail($s($a['email'] ?? '', 80))) !== '') $out['email'] = $e;
            $lic = strtoupper((string)preg_replace('/[^A-Za-z0-9]/', '', $s($a['license'] ?? '', 30)));
            if (self::licenseOk($lic)) $out['license'] = $lic;
            foreach (['dob', 'pickup_date', 'drop_date'] as $k) if (($d = $day($a[$k] ?? '')) !== '') $out[$k] = $d;
            foreach (['pickup_loc', 'drop_loc'] as $k) if (in_array($a[$k] ?? '', self::CAR_PLACES, true)) $out[$k] = $a[$k];
            foreach (['pickup_time', 'drop_time'] as $k) if (in_array($a[$k] ?? '', self::CAR_TIMES, true)) $out[$k] = $a[$k];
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
        if (isset($names[$code])) return (string)$names[$code];
        // Jenny's spoken languages use Whisper's codes (zh, he, kok...): named from LANGS
        $c = strtolower($code);
        return self::jennyLangKnown($c) ? self::jennyLangName($c) : '';
    }

    /** A fixed English line (read-back, "please tell me your email") said in the picked language. */
    private static function inLang(string $text, string $langName, bool $save = true): string
    {
        if (trim($text) === '' || $langName === '') return $text;
        // saved for next time (never a line with someone's email or long numbers: phone, passport)
        $save = $save && !preg_match('/@|\d{5,}/', $text);
        $key = 'in|' . $langName . '|' . $text;
        if ($save && ($c = self::trCache($key)) !== null) return $c;
        $out = self::chat('You are a translator. Translate the TEXT word for word into simple ' . $langName . ' for speaking aloud. '
            . 'Do NOT answer it, reply to it or add anything: only translate it. It is said by a woman: use the feminine form only where she talks about herself (मैं दिखाती हूँ); the customer is addressed politely with आप and the plain form (आप चाहेंगे). '
            . 'Keep hotel names, room names, dates and numbers as they are. Reply as JSON: {"text": "..."}', 'TEXT: ' . $text, 250, true);
        $t = trim((string)($out['text'] ?? ''));
        if ($t === '') return $text;
        if ($save) self::trCache($key, $t);
        return $t;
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
