<?php
/**
 * jenny.php — Jenny, the WOW GOA video assistant: her answer library, video clips, new-question queue and
 * the upload tokens used by the Kaggle notebook. Called from api.php for every jenny_* action.
 *
 * How it works: every answer is a fixed line of text per language. A line gets a video clip only after
 * the team has checked its text. Jenny plays only clips whose text is checked and unchanged since the clip
 * was made, so her lips always match what is written. Prices, names and dates are never spoken; the
 * website shows them on cards.
 *
 *   Public:       jenny_manifest {lang}               ready clips for one language
 *                 jenny_turn {audio+mime | text, lang, page, history}   Jenny's answer in the visitor's language
 *                 jenny_question_add {question, lang, page}   a question Jenny had no answer for (rate limited)
 *   Super Admin:  jenny_admin_list, jenny_admin_line_save, jenny_admin_line_hide, jenny_admin_check,
 *                 jenny_admin_import_csv, jenny_admin_export_csv, jenny_admin_langs_save,
 *                 jenny_admin_question_set, jenny_admin_clip_reset, jenny_admin_clip_upload,
 *                 jenny_admin_jobs, jenny_admin_token_create, jenny_admin_token_revoke
 *   Kaggle token: jenny_ping, jenny_jobs {lang?, limit?}, jenny_clip_upload (multipart: line_id, lang, version, clip)
 *
 * A token is shown once when it is made; only its SHA-256 is stored. Revoke it here at any time.
 * Clips are saved as backend/uploads/jenny/<lang>/<line>_v<version>_<random>.mp4 (a deploy never
 * touches backend/uploads, so clips stay on the live server).
 */

require_once __DIR__ . '/HotelVoiceAI.php';

const JN_DEFAULT_LANGS = [
    ['code' => 'en', 'name' => 'English', 'voice' => 'af_heart'],
    ['code' => 'hi', 'name' => 'Hindi', 'voice' => 'hf_alpha'],
];
const JN_SUPER_ROLES = ['superadmin', 'super_admin'];
const JN_CLIP_MAX_BYTES = 15 * 1024 * 1024;

function jnNow(): string { return date('Y-m-d H:i:s'); } // UTC (config.php)

function jnOut(array $res, int $code = 200): void
{
    if ($code !== 200) http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($res, JSON_UNESCAPED_UNICODE);
    exit;
}
function jnFail(string $msg, int $code = 400): void { jnOut(['success' => false, 'error' => $msg], $code); }

function jnEnsureTables(PDO $pdo): void
{
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS jenny_lines (
        id VARCHAR(40) PRIMARY KEY,
        topic VARCHAR(60) NOT NULL DEFAULT '',
        ask TEXT,
        note TEXT,
        sort_no INT NOT NULL DEFAULT 0,
        active INT NOT NULL DEFAULT 1,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS jenny_texts (
        line_id VARCHAR(40) NOT NULL,
        lang VARCHAR(10) NOT NULL,
        body TEXT NOT NULL,
        version INT NOT NULL DEFAULT 1,
        checked INT NOT NULL DEFAULT 0,
        checked_by VARCHAR(100),
        clip_file VARCHAR(200),
        clip_version INT NOT NULL DEFAULT 0,
        clip_at VARCHAR(19),
        updated_at VARCHAR(19) NOT NULL,
        PRIMARY KEY (line_id, lang))$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS jenny_questions (
        id VARCHAR(40) PRIMARY KEY,
        question VARCHAR(400) NOT NULL,
        norm VARCHAR(400) NOT NULL,
        lang VARCHAR(10) NOT NULL DEFAULT 'en',
        page VARCHAR(200),
        times INT NOT NULL DEFAULT 1,
        status VARCHAR(12) NOT NULL DEFAULT 'new',
        line_id VARCHAR(40),
        ip_hash VARCHAR(64),
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS jenny_tokens (
        id VARCHAR(40) PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        token_hash VARCHAR(64) NOT NULL,
        hint VARCHAR(12) NOT NULL,
        created_by VARCHAR(100) NOT NULL,
        created_at VARCHAR(19) NOT NULL,
        last_used_at VARCHAR(19),
        revoked_at VARCHAR(19))$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS jenny_settings (
        k VARCHAR(40) PRIMARY KEY,
        v TEXT NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS jenny_cache (
        line_id VARCHAR(40) NOT NULL,
        lang VARCHAR(10) NOT NULL,
        src_version INT NOT NULL,
        body TEXT NOT NULL,
        created_at VARCHAR(19) NOT NULL,
        PRIMARY KEY (line_id, lang))$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS jenny_audit (
        id VARCHAR(40) PRIMARY KEY,
        actor VARCHAR(100) NOT NULL,
        action VARCHAR(60) NOT NULL,
        detail TEXT,
        created_at VARCHAR(19) NOT NULL)$tail");
}

function jnAudit(PDO $pdo, string $actor, string $action, array $detail): void
{
    try {
        $pdo->prepare('INSERT INTO jenny_audit (id, actor, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
            ->execute(['ja-' . bin2hex(random_bytes(8)), $actor, $action, json_encode($detail, JSON_UNESCAPED_UNICODE), jnNow()]);
    } catch (Throwable $e) { error_log('[jenny] audit failed'); }
}

function jnSetting(PDO $pdo, string $k, string $default = ''): string
{
    $st = $pdo->prepare('SELECT v FROM jenny_settings WHERE k = ?');
    $st->execute([$k]);
    $v = $st->fetchColumn();
    return $v === false ? $default : (string)$v;
}
function jnSetSetting(PDO $pdo, string $k, string $v): void
{
    $st = $pdo->prepare('UPDATE jenny_settings SET v = ? WHERE k = ?');
    $st->execute([$v, $k]);
    if ($st->rowCount() === 0 && jnSetting($pdo, $k, "\0none") === "\0none") {
        $pdo->prepare('INSERT INTO jenny_settings (k, v) VALUES (?, ?)')->execute([$k, $v]);
    }
}

/** Languages Jenny speaks: [{code, name, voice}], first one is the fallback. */
function jnLangs(PDO $pdo): array
{
    $list = json_decode(jnSetting($pdo, 'languages', ''), true);
    return is_array($list) && $list ? $list : JN_DEFAULT_LANGS;
}
function jnLangCodes(PDO $pdo): array { return array_column(jnLangs($pdo), 'code'); }

function jnCleanId($v): string
{
    $v = strtolower(trim((string)$v));
    return preg_match('/^[a-z0-9_]{1,40}$/', $v) ? $v : '';
}
function jnCleanLang($v): string
{
    $v = strtolower(trim((string)$v));
    return preg_match('/^[a-z]{2,3}$/', $v) ? $v : '';
}
function jnText($v, int $max): string
{
    $v = trim(preg_replace('/\s+/u', ' ', (string)$v));
    return mb_substr($v, 0, $max);
}

function jnRequireSuper(PDO $pdo): array
{
    $a = authenticateRequest($pdo, false);
    if (!is_array($a) || empty($a['id'])) jnFail('Please sign in.', 401);
    if (!in_array(wgActorRole($a), JN_SUPER_ROLES, true)) jnFail('Only the Super Admin can open Jenny Studio.', 403);
    return $a;
}

/** The Kaggle notebook's token, from the X-Jenny-Token header (or a "token" field). Returns the token row. */
function jnRequireToken(PDO $pdo, array $p): array
{
    $raw = (string)($_SERVER['HTTP_X_JENNY_TOKEN'] ?? ($p['token'] ?? ''));
    if (!preg_match('/^jny_[a-f0-9]{40}$/', $raw)) jnFail('Jenny token missing or wrong.', 401);
    $st = $pdo->prepare('SELECT * FROM jenny_tokens WHERE token_hash = ? AND revoked_at IS NULL');
    $st->execute([hash('sha256', $raw)]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    if (!$row) jnFail('Jenny token missing or wrong.', 401);
    $pdo->prepare('UPDATE jenny_tokens SET last_used_at = ? WHERE id = ?')->execute([jnNow(), $row['id']]);
    return $row;
}

function jnClipUrl(?string $file): string { return $file ? 'uploads/jenny/' . $file : ''; }

function jnClipState(array $t): string
{
    if (!(int)$t['checked']) return 'to_check';
    if ($t['clip_file'] && (int)$t['clip_version'] === (int)$t['version']) return 'ready';
    return 'waiting';
}

/** Save one language's text. A changed text gets a new version, needs checking again, and its old clip stops playing. */
function jnSaveText(PDO $pdo, string $lineId, string $lang, string $body, ?bool $checked, string $actor): void
{
    $st = $pdo->prepare('SELECT * FROM jenny_texts WHERE line_id = ? AND lang = ?');
    $st->execute([$lineId, $lang]);
    $old = $st->fetch(PDO::FETCH_ASSOC);
    $now = jnNow();
    if ($body === '') {
        if ($old) $pdo->prepare('DELETE FROM jenny_texts WHERE line_id = ? AND lang = ?')->execute([$lineId, $lang]);
        if ($old && $old['clip_file']) jnDeleteClip($old['clip_file']);
        return;
    }
    if (!$old) {
        $pdo->prepare('INSERT INTO jenny_texts (line_id, lang, body, version, checked, checked_by, clip_version, updated_at) VALUES (?, ?, ?, 1, ?, ?, 0, ?)')
            ->execute([$lineId, $lang, $body, $checked ? 1 : 0, $checked ? $actor : null, $now]);
        return;
    }
    $changed = $old['body'] !== $body;
    $version = (int)$old['version'] + ($changed ? 1 : 0);
    $isChecked = $checked === null ? ($changed ? 0 : (int)$old['checked']) : ($checked ? 1 : 0);
    $pdo->prepare('UPDATE jenny_texts SET body = ?, version = ?, checked = ?, checked_by = ?, updated_at = ? WHERE line_id = ? AND lang = ?')
        ->execute([$body, $version, $isChecked, $isChecked ? ($checked === null ? $old['checked_by'] : $actor) : null, $now, $lineId, $lang]);
}

function jnDeleteClip(string $file): void
{
    $path = __DIR__ . '/uploads/jenny/' . $file;
    if (preg_match('#^[a-z]{2,3}/[a-z0-9_]+_v\d+_[a-f0-9]{8}\.mp4$#', $file) && is_file($path)) @unlink($path);
}

/** Checked lines with no clip for their current text: what the notebook must make next. */
function jnJobs(PDO $pdo, array $p): array
{
    $voices = array_column(jnLangs($pdo), 'voice', 'code');
    $want = jnCleanLang($p['lang'] ?? '');
    $limit = max(1, min(500, (int)($p['limit'] ?? 200)));
    $sql = 'SELECT t.line_id, t.lang, t.body, t.version FROM jenny_texts t JOIN jenny_lines l ON l.id = t.line_id
        WHERE l.active = 1 AND t.checked = 1 AND (t.clip_file IS NULL OR t.clip_version <> t.version)';
    $args = [];
    if ($want) { $sql .= ' AND t.lang = ?'; $args[] = $want; }
    $sql .= ' ORDER BY l.sort_no, l.id, t.lang LIMIT ' . $limit;
    $st = $pdo->prepare($sql);
    $st->execute($args);
    $jobs = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
        if (!isset($voices[$r['lang']])) continue;
        $jobs[] = ['line_id' => $r['line_id'], 'lang' => $r['lang'], 'text' => $r['body'], 'version' => (int)$r['version'], 'voice' => $voices[$r['lang']],
            'file' => $r['line_id'] . '__' . $r['lang'] . '__v' . $r['version'] . '.mp4'];
    }
    return $jobs;
}

/** Store one uploaded MP4 for a line + language at a given text version. */
function jnStoreClip(PDO $pdo, array $p, string $actor): array
{
    $lineId = jnCleanId($p['line_id'] ?? '');
    $lang = jnCleanLang($p['lang'] ?? '');
    $version = (int)($p['version'] ?? 0);
    if (!$lineId || !$lang || $version < 1) jnFail('line_id, lang and version are needed.');
    $f = $_FILES['clip'] ?? null;
    if (!$f || !is_array($f) || ($f['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) {
        jnFail('No clip file arrived (field name "clip"). The server may limit upload size.');
    }
    if ($f['size'] < 1000 || $f['size'] > JN_CLIP_MAX_BYTES) jnFail('A clip must be an MP4 between 1 KB and 15 MB.');
    $head = (string)file_get_contents($f['tmp_name'], false, null, 0, 12);
    if (substr($head, 4, 4) !== 'ftyp') jnFail('That file is not an MP4 video.');

    $st = $pdo->prepare('SELECT t.* FROM jenny_texts t JOIN jenny_lines l ON l.id = t.line_id WHERE t.line_id = ? AND t.lang = ? AND l.active = 1');
    $st->execute([$lineId, $lang]);
    $t = $st->fetch(PDO::FETCH_ASSOC);
    if (!$t) jnFail('No such line in that language.', 404);
    if (!(int)$t['checked']) jnFail('This text is not checked by the team yet, so it cannot get a clip.', 409);
    if ((int)$t['version'] !== $version) jnFail('The text changed after this clip was made (now version ' . $t['version'] . '). Make it again.', 409);

    $dir = __DIR__ . '/uploads/jenny/' . $lang;
    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) jnFail('Could not create the clip folder on the server.', 500);
    $file = $lang . '/' . $lineId . '_v' . $version . '_' . bin2hex(random_bytes(4)) . '.mp4';
    if (!@move_uploaded_file($f['tmp_name'], __DIR__ . '/uploads/jenny/' . $file)) jnFail('Could not save the clip.', 500);
    if ($t['clip_file']) jnDeleteClip($t['clip_file']);
    $pdo->prepare('UPDATE jenny_texts SET clip_file = ?, clip_version = ?, clip_at = ? WHERE line_id = ? AND lang = ?')
        ->execute([$file, $version, jnNow(), $lineId, $lang]);
    jnAudit($pdo, $actor, 'clip_upload', ['line' => $lineId, 'lang' => $lang, 'version' => $version, 'bytes' => (int)$f['size']]);
    return ['line_id' => $lineId, 'lang' => $lang, 'version' => $version, 'url' => jnClipUrl($file)];
}

/** Read CSV text (columns: id, topic, what customers ask, answer_<lang>..., team_checked, team note). */
function jnImportCsv(PDO $pdo, string $csv, string $actor): array
{
    $csv = preg_replace('/^\xEF\xBB\xBF/', '', $csv);
    $fh = fopen('php://temp', 'r+');
    fwrite($fh, $csv);
    rewind($fh);
    $head = fgetcsv($fh, 0, ',', '"', '');
    if (!$head) jnFail('The file is empty.');
    $col = [];
    foreach ($head as $i => $h) {
        $h = strtolower(trim((string)$h));
        if ($h === 'id') $col['id'] = $i;
        elseif ($h === 'topic') $col['topic'] = $i;
        elseif (strpos($h, 'what customers ask') === 0 || $h === 'ask') $col['ask'] = $i;
        elseif (strpos($h, 'team_checked') === 0) $col['checked'] = $i;
        elseif (strpos($h, 'team note') === 0 || $h === 'note') $col['note'] = $i;
        elseif (preg_match('/^answer_([a-z]{2,3})$/', $h, $m)) $col['lang_' . $m[1]] = $i;
    }
    if (!isset($col['id'])) jnFail('The first row must have an "id" column.');
    $langs = jnLangCodes($pdo);
    $added = 0; $updated = 0; $skipped = 0; $sort = 0;
    $pdo->beginTransaction();
    try {
        while (($r = fgetcsv($fh, 0, ',', '"', '')) !== false) {
            $sort++;
            $id = jnCleanId($r[$col['id']] ?? '');
            if (!$id) { $skipped++; continue; }
            $topic = jnText($r[$col['topic'] ?? -1] ?? '', 60);
            $ask = jnText($r[$col['ask'] ?? -1] ?? '', 1000);
            $note = jnText($r[$col['note'] ?? -1] ?? '', 1000);
            $checked = in_array(strtolower(trim((string)($r[$col['checked'] ?? -1] ?? ''))), ['yes', 'y', '1', 'true'], true);
            $st = $pdo->prepare('SELECT id FROM jenny_lines WHERE id = ?');
            $st->execute([$id]);
            if ($st->fetchColumn()) {
                $pdo->prepare('UPDATE jenny_lines SET topic = ?, ask = ?, note = ?, sort_no = ?, active = 1, updated_at = ? WHERE id = ?')
                    ->execute([$topic, $ask, $note, $sort, jnNow(), $id]);
                $updated++;
            } else {
                $pdo->prepare('INSERT INTO jenny_lines (id, topic, ask, note, sort_no, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
                    ->execute([$id, $topic, $ask, $note, $sort, jnNow(), jnNow()]);
                $added++;
            }
            foreach ($langs as $lg) {
                if (!isset($col['lang_' . $lg])) continue;
                $body = jnText($r[$col['lang_' . $lg]] ?? '', 600);
                if ($body !== '') jnSaveText($pdo, $id, $lg, $body, $checked ? true : null, $actor);
            }
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('[jenny] csv import failed: ' . $e->getMessage());
        jnFail('Import failed; nothing was changed.', 500);
    }
    fclose($fh);
    jnAudit($pdo, $actor, 'import_csv', ['added' => $added, 'updated' => $updated, 'skipped' => $skipped]);
    return ['added' => $added, 'updated' => $updated, 'skipped' => $skipped];
}

/** Add a question to the team's queue. Phone numbers and emails are hidden. Returns false when this visitor sent too many. */
function jnQueueQuestion(PDO $pdo, string $q, string $lang, string $page): bool
{
    $q = preg_replace('/\+?\d[\d\s-]{7,}\d/', '[number]', $q);
    $q = preg_replace('/[^\s@]+@[^\s@]+\.[a-z]{2,}/i', '[email]', $q);
    $ip = hash('sha256', 'jenny|' . ($_SERVER['REMOTE_ADDR'] ?? ''));
    $st = $pdo->prepare('SELECT COUNT(*) FROM jenny_questions WHERE ip_hash = ? AND updated_at >= ?');
    $st->execute([$ip, gmdate('Y-m-d H:i:s', time() - 3600)]);
    if ((int)$st->fetchColumn() >= 30) return false;
    $norm = mb_strtolower(trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', $q)));
    $st = $pdo->prepare('SELECT id FROM jenny_questions WHERE norm = ? AND lang = ?');
    $st->execute([$norm, $lang]);
    $id = $st->fetchColumn();
    if ($id) {
        $pdo->prepare('UPDATE jenny_questions SET times = times + 1, ip_hash = ?, updated_at = ? WHERE id = ?')->execute([$ip, jnNow(), $id]);
    } else {
        $pdo->prepare('INSERT INTO jenny_questions (id, question, norm, lang, page, times, status, ip_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)')
            ->execute(['jq-' . bin2hex(random_bytes(8)), $q, $norm, $lang, $page, 'new', $ip, jnNow(), jnNow()]);
    }
    return true;
}

/** Lines a visitor's question can match (system lines, whose examples are in brackets, are played by the page itself). */
function jnAskable(PDO $pdo): array
{
    $rows = $pdo->query('SELECT id, topic, ask FROM jenny_lines WHERE active = 1 ORDER BY sort_no, id')->fetchAll(PDO::FETCH_ASSOC);
    return array_values(array_filter($rows, fn($r) => trim((string)$r['ask']) !== '' && strpos(trim((string)$r['ask']), '(') !== 0));
}

/** No AI available: match by shared words with the example questions (English or the same script). */
function jnLocalMatch(array $askable, string $q): string
{
    $words = fn($t) => array_filter(preg_split('/[^\p{L}\p{N}]+/u', mb_strtolower($t)), fn($w) => mb_strlen($w) > 1);
    $qw = array_unique($words($q));
    if (!$qw) return '';
    $best = ''; $bestScore = 0.0;
    foreach ($askable as $r) {
        foreach (explode(';', (string)$r['ask']) as $ex) {
            $ew = array_unique($words($ex));
            if (!$ew) continue;
            $score = count(array_intersect($qw, $ew)) / count($ew);
            if ($score > $bestScore) { $bestScore = $score; $best = $r['id']; }
        }
    }
    return $bestScore >= 0.6 ? $best : '';
}

/** A line's text in one language: the team's own text, else a saved translation, else a new AI translation of the English. */
function jnLineText(PDO $pdo, string $lineId, string $lang, bool $aiOk): array
{
    $st = $pdo->prepare('SELECT * FROM jenny_texts WHERE line_id = ? AND lang = ?');
    $st->execute([$lineId, $lang]);
    if ($t = $st->fetch(PDO::FETCH_ASSOC)) return ['text' => $t['body'], 'lang' => $lang, 'row' => $t];
    $base = jnLangs($pdo)[0]['code'];
    $st->execute([$lineId, $base]);
    $src = $st->fetch(PDO::FETCH_ASSOC);
    if (!$src) return ['text' => '', 'lang' => $base, 'row' => null];
    $c = $pdo->prepare('SELECT body FROM jenny_cache WHERE line_id = ? AND lang = ? AND src_version = ?');
    $c->execute([$lineId, $lang, (int)$src['version']]);
    if (($body = $c->fetchColumn()) !== false) return ['text' => (string)$body, 'lang' => $lang, 'row' => null];
    if ($aiOk) {
        $out = HotelVoiceAI::jennyChat(
            'You are a translator. Translate the WHOLE text below into ' . HotelVoiceAI::jennyLangName($lang) . ', every sentence, as natural spoken words. '
            . 'Do not answer it, shorten it or add anything. Keep "WOW GOA", names and numbers as they are. '
            . 'The speaker is a woman named Jenny: use feminine forms where the language has them, and always the polite "you" (Sie, vous, вы, aap). Indian travel words: "bike" = motorbike or scooter, "self-drive" = a rented vehicle you drive yourself, "cab" = taxi with a driver. '
            . 'Answer JSON only: {"text": "the translation"}',
            "TEXT TO TRANSLATE:\n" . (string)$src['body'], 300);
        $tr = trim((string)($out['text'] ?? ''));
        if ($tr !== '') {
            $pdo->prepare('DELETE FROM jenny_cache WHERE line_id = ? AND lang = ?')->execute([$lineId, $lang]);
            $pdo->prepare('INSERT INTO jenny_cache (line_id, lang, src_version, body, created_at) VALUES (?, ?, ?, ?, ?)')
                ->execute([$lineId, $lang, (int)$src['version'], mb_substr($tr, 0, 800), jnNow()]);
            return ['text' => $tr, 'lang' => $lang, 'row' => null];
        }
    }
    return ['text' => $src['body'], 'lang' => $base, 'row' => $src];
}

/** The clip for a line: in the visitor's language when ready, else in the first language (English). */
function jnLineClip(PDO $pdo, string $lineId, string $lang): array
{
    $st = $pdo->prepare('SELECT * FROM jenny_texts WHERE line_id = ? AND lang = ?');
    foreach (array_unique([$lang, jnLangs($pdo)[0]['code']]) as $lg) {
        $st->execute([$lineId, $lg]);
        $t = $st->fetch(PDO::FETCH_ASSOC);
        if ($t && jnClipState($t) === 'ready') return ['clip' => jnClipUrl($t['clip_file']), 'clip_lang' => $lg, 'clip_text' => $t['body']];
    }
    return ['clip' => '', 'clip_lang' => '', 'clip_text' => ''];
}

/**
 * One turn. Speech (any language) -> text by Groq Whisper; the AI picks the prepared answer that fits (it never writes
 * its own facts); the answer is shown in the visitor's language and the clip plays (visitor's language, else English).
 * No fitting answer: Jenny offers a call back and the question goes to the team's queue.
 * Every failure still returns an answer the page can show (fallback lines), so the call never breaks the page.
 */
function jnTurn(PDO $pdo, array $p): array
{
    $uiLang = jnCleanLang($p['lang'] ?? '') ?: jnLangs($pdo)[0]['code'];
    $page = jnText($p['page'] ?? '', 200);
    $audio = (string)($p['audio'] ?? '');
    $bad = HotelVoiceAI::jennyReady();
    $aiOk = $bad === null;
    $heard = ''; $lang = '';
    if ($audio !== '') {
        if (!$aiOk) return ['success' => false, 'error' => 'I cannot listen right now. Please type your question below.', 'type_instead' => true];
        $stt = HotelVoiceAI::jennyListen($audio, (string)($p['mime'] ?? ''));
        if (empty($stt['success'])) return ['success' => false, 'error' => (string)($stt['error'] ?? 'Please try again.'), 'type_instead' => true];
        $heard = jnText($stt['text'], 500);
        $lang = HotelVoiceAI::jennyLangCode((string)$stt['lang']);
    } else {
        $heard = jnText(strip_tags((string)($p['text'] ?? '')), 500);
    }
    $lineId = ''; $english = '';
    if (mb_strlen($heard) < 2) {
        $lineId = 'fb_01';
    } else {
        $askable = jnAskable($pdo);
        if ($aiOk) {
            $list = implode("\n", array_map(fn($r) => $r['id'] . ': ' . $r['topic'] . ' | ' . $r['ask'], $askable));
            $hist = [];
            foreach (array_slice((array)($p['history'] ?? []), -4) as $h) {
                if (is_array($h) && trim((string)($h['text'] ?? '')) !== '') $hist[] = (($h['role'] ?? '') === 'ai' ? 'Jenny' : 'Customer') . ': ' . mb_substr(trim((string)$h['text']), 0, 200);
            }
            $out = HotelVoiceAI::jennyChat(
                "You route messages for Jenny, the WOW GOA travel assistant (Goa, India). The customer may write or speak ANY language.\n"
                . "Pick the ONE prepared answer below that truly answers the customer's message. If none truly fits, use \"none\". Never guess facts.\n"
                . "Answer JSON only: {\"lang\": \"ISO 639-1 code of the customer's language\", \"english\": \"the message in English\", \"line_id\": \"an id from the list, or none\"}\n\n"
                . "PREPARED ANSWERS (id: topic | example questions):\n" . $list,
                ($hist ? "EARLIER:\n" . implode("\n", $hist) . "\n" : '') . 'CUSTOMER: ' . $heard, 200);
            if (is_array($out)) {
                $english = jnText($out['english'] ?? '', 300);
                if ($lang === '') $lang = jnCleanLang($out['lang'] ?? '');
                $pick = jnCleanId($out['line_id'] ?? '');
                if ($pick && in_array($pick, array_column($askable, 'id'), true)) $lineId = $pick;
            } else {
                $lineId = jnLocalMatch($askable, $heard);
            }
        } else {
            $lineId = jnLocalMatch($askable, $heard);
        }
    }
    if ($lang === '') $lang = $uiLang;
    $queued = false;
    if ($lineId === '') {
        $queued = mb_strlen($heard) >= 3 ? jnQueueQuestion($pdo, $heard, $lang, $page) : false;
        $lineId = 'fb_03';
    }
    $txt = jnLineText($pdo, $lineId, $lang, $aiOk);
    if ($txt['text'] === '') $txt = ['text' => "Sorry, I'm not sure about that one. Please message our team on WhatsApp, and they will help you.", 'lang' => 'en'];
    return ['success' => true, 'heard' => $heard, 'english' => $english, 'lang' => $lang, 'line_id' => $lineId,
        'text' => $txt['text'], 'text_lang' => $txt['lang'], 'queued' => $queued, 'ai' => $aiOk] + jnLineClip($pdo, $lineId, $lang);
}

function jenHandleAdmin(PDO $pdo, string $action, array $p): void
{
    $actor = jnRequireSuper($pdo);
    $who = (string)$actor['id'];

    if ($action === 'jenny_admin_list') {
        $langs = jnLangs($pdo);
        $lines = $pdo->query('SELECT * FROM jenny_lines WHERE active = 1 ORDER BY sort_no, id')->fetchAll(PDO::FETCH_ASSOC);
        $texts = [];
        foreach ($pdo->query('SELECT * FROM jenny_texts')->fetchAll(PDO::FETCH_ASSOC) as $t) {
            $texts[$t['line_id']][$t['lang']] = [
                'body' => $t['body'], 'version' => (int)$t['version'], 'checked' => (int)$t['checked'] === 1,
                'state' => jnClipState($t), 'clip' => jnClipUrl($t['clip_file']), 'clip_version' => (int)$t['clip_version'],
            ];
        }
        $counts = [];
        foreach ($langs as $lg) $counts[$lg['code']] = ['to_check' => 0, 'waiting' => 0, 'ready' => 0, 'missing' => 0];
        foreach ($lines as &$l) {
            $l['texts'] = $texts[$l['id']] ?? (object)[];
            foreach ($langs as $lg) {
                $c = $lg['code'];
                $counts[$c][isset($texts[$l['id']][$c]) ? $texts[$l['id']][$c]['state'] : 'missing']++;
            }
        }
        unset($l);
        $questions = $pdo->query("SELECT id, question, lang, page, times, status, line_id, created_at, updated_at FROM jenny_questions ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, updated_at DESC LIMIT 300")->fetchAll(PDO::FETCH_ASSOC);
        $tokens = $pdo->query('SELECT id, name, hint, created_at, last_used_at, revoked_at FROM jenny_tokens ORDER BY created_at DESC')->fetchAll(PDO::FETCH_ASSOC);
        jnOut(['success' => true, 'langs' => $langs, 'lines' => $lines, 'counts' => $counts, 'questions' => $questions, 'tokens' => $tokens]);
    }

    if ($action === 'jenny_admin_line_save') {
        $id = jnCleanId($p['id'] ?? '');
        if (!$id) jnFail('Line id: small letters, numbers and _ only (for example ho_12).');
        $topic = jnText($p['topic'] ?? '', 60);
        $ask = jnText($p['ask'] ?? '', 1000);
        $note = jnText($p['note'] ?? '', 1000);
        $texts = is_array($p['texts'] ?? null) ? $p['texts'] : [];
        $checks = is_array($p['checked'] ?? null) ? $p['checked'] : [];
        $st = $pdo->prepare('SELECT id FROM jenny_lines WHERE id = ?');
        $st->execute([$id]);
        if ($st->fetchColumn()) {
            if (!empty($p['is_new'])) jnFail('The id ' . $id . ' is already used. Pick another.', 409);
            $pdo->prepare('UPDATE jenny_lines SET topic = ?, ask = ?, note = ?, active = 1, updated_at = ? WHERE id = ?')->execute([$topic, $ask, $note, jnNow(), $id]);
        } else {
            $max = (int)$pdo->query('SELECT COALESCE(MAX(sort_no), 0) FROM jenny_lines')->fetchColumn();
            $pdo->prepare('INSERT INTO jenny_lines (id, topic, ask, note, sort_no, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
                ->execute([$id, $topic, $ask, $note, $max + 1, jnNow(), jnNow()]);
        }
        foreach (jnLangCodes($pdo) as $lg) {
            if (!array_key_exists($lg, $texts)) continue;
            $ck = array_key_exists($lg, $checks) ? (bool)$checks[$lg] : null;
            jnSaveText($pdo, $id, $lg, jnText($texts[$lg], 600), $ck, $who);
        }
        $qid = (string)($p['from_question'] ?? '');
        if ($qid !== '') $pdo->prepare("UPDATE jenny_questions SET status = 'added', line_id = ?, updated_at = ? WHERE id = ?")->execute([$id, jnNow(), $qid]);
        jnAudit($pdo, $who, 'line_save', ['id' => $id]);
        jnOut(['success' => true, 'id' => $id]);
    }

    if ($action === 'jenny_admin_line_hide') {
        $id = jnCleanId($p['id'] ?? '');
        $pdo->prepare('UPDATE jenny_lines SET active = 0, updated_at = ? WHERE id = ?')->execute([jnNow(), $id]);
        jnAudit($pdo, $who, 'line_hide', ['id' => $id]);
        jnOut(['success' => true]);
    }

    if ($action === 'jenny_admin_check') {
        $id = jnCleanId($p['line_id'] ?? '');
        $lang = jnCleanLang($p['lang'] ?? '');
        $ok = !empty($p['checked']);
        $pdo->prepare('UPDATE jenny_texts SET checked = ?, checked_by = ?, updated_at = ? WHERE line_id = ? AND lang = ?')
            ->execute([$ok ? 1 : 0, $ok ? $who : null, jnNow(), $id, $lang]);
        jnOut(['success' => true]);
    }

    if ($action === 'jenny_admin_import_csv') {
        $csv = (string)($p['csv'] ?? '');
        if (strlen($csv) > 2 * 1024 * 1024) jnFail('The file is too big (2 MB at most).');
        jnOut(['success' => true] + jnImportCsv($pdo, $csv, $who));
    }

    if ($action === 'jenny_admin_export_csv') {
        $langs = jnLangCodes($pdo);
        $out = fopen('php://temp', 'r+');
        fputcsv($out, array_merge(['id', 'topic', 'what customers ask (examples)'], array_map(fn($l) => 'answer_' . $l, $langs), ['team_checked (yes/no)', 'team note']), ',', '"', '');
        $texts = [];
        foreach ($pdo->query('SELECT line_id, lang, body, checked FROM jenny_texts')->fetchAll(PDO::FETCH_ASSOC) as $t) $texts[$t['line_id']][$t['lang']] = $t;
        foreach ($pdo->query('SELECT * FROM jenny_lines WHERE active = 1 ORDER BY sort_no, id')->fetchAll(PDO::FETCH_ASSOC) as $l) {
            $row = [$l['id'], $l['topic'], $l['ask']];
            $all = true;
            foreach ($langs as $lg) {
                $row[] = $texts[$l['id']][$lg]['body'] ?? '';
                if (empty($texts[$l['id']][$lg]['checked'])) $all = false;
            }
            $row[] = $all ? 'yes' : 'no';
            $row[] = $l['note'];
            fputcsv($out, $row, ',', '"', '');
        }
        rewind($out);
        jnOut(['success' => true, 'csv' => "\xEF\xBB\xBF" . stream_get_contents($out)]);
    }

    if ($action === 'jenny_admin_langs_save') {
        $list = [];
        foreach ((array)($p['langs'] ?? []) as $lg) {
            $code = jnCleanLang($lg['code'] ?? '');
            if (!$code || isset($list[$code])) continue;
            $list[$code] = ['code' => $code, 'name' => jnText($lg['name'] ?? $code, 40), 'voice' => preg_replace('/[^a-zA-Z0-9_.-]/', '', (string)($lg['voice'] ?? ''))];
        }
        if (!$list) jnFail('Keep at least one language.');
        jnSetSetting($pdo, 'languages', json_encode(array_values($list), JSON_UNESCAPED_UNICODE));
        jnAudit($pdo, $who, 'langs_save', ['langs' => array_keys($list)]);
        jnOut(['success' => true, 'langs' => array_values($list)]);
    }

    if ($action === 'jenny_admin_question_set') {
        $status = (string)($p['status'] ?? '');
        if (!in_array($status, ['new', 'ignored', 'added'], true)) jnFail('Unknown status.');
        $lineId = jnCleanId($p['line_id'] ?? '') ?: null;
        $pdo->prepare('UPDATE jenny_questions SET status = ?, line_id = ?, updated_at = ? WHERE id = ?')
            ->execute([$status, $lineId, jnNow(), (string)($p['id'] ?? '')]);
        jnOut(['success' => true]);
    }

    if ($action === 'jenny_admin_clip_reset') {
        $id = jnCleanId($p['line_id'] ?? '');
        $lang = jnCleanLang($p['lang'] ?? '');
        $st = $pdo->prepare('SELECT clip_file FROM jenny_texts WHERE line_id = ? AND lang = ?');
        $st->execute([$id, $lang]);
        $file = $st->fetchColumn();
        if ($file) jnDeleteClip((string)$file);
        $pdo->prepare('UPDATE jenny_texts SET clip_file = NULL, clip_version = 0, clip_at = NULL WHERE line_id = ? AND lang = ?')->execute([$id, $lang]);
        jnAudit($pdo, $who, 'clip_reset', ['line' => $id, 'lang' => $lang]);
        jnOut(['success' => true]);
    }

    if ($action === 'jenny_admin_jobs') {
        jnOut(['success' => true, 'jobs' => jnJobs($pdo, $p)]);
    }

    if ($action === 'jenny_admin_clip_upload') {
        jnOut(['success' => true] + jnStoreClip($pdo, $p, $who));
    }

    if ($action === 'jenny_admin_token_create') {
        $name = jnText($p['name'] ?? '', 80) ?: 'Kaggle notebook';
        $raw = 'jny_' . bin2hex(random_bytes(20));
        $id = 'jt-' . bin2hex(random_bytes(6));
        $pdo->prepare('INSERT INTO jenny_tokens (id, name, token_hash, hint, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([$id, $name, hash('sha256', $raw), substr($raw, 0, 8), $who, jnNow()]);
        jnAudit($pdo, $who, 'token_create', ['id' => $id, 'name' => $name]);
        jnOut(['success' => true, 'id' => $id, 'token' => $raw]);
    }

    if ($action === 'jenny_admin_token_revoke') {
        $pdo->prepare('UPDATE jenny_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')->execute([jnNow(), (string)($p['id'] ?? '')]);
        jnAudit($pdo, $who, 'token_revoke', ['id' => (string)($p['id'] ?? '')]);
        jnOut(['success' => true]);
    }

    jnFail('Unknown Jenny action.', 404);
}

function wgJennyHandle(PDO $pdo, string $action, array $p): void
{
    try {
        jnEnsureTables($pdo);
    } catch (Throwable $e) {
        error_log('[jenny] tables: ' . $e->getMessage());
        jnFail('Jenny is resting right now.', 503);
    }

    // Public: the clips Jenny can play in one language (only checked text whose clip matches it).
    if ($action === 'jenny_manifest') {
        $langs = jnLangs($pdo);
        $lang = jnCleanLang($p['lang'] ?? '') ?: $langs[0]['code'];
        if (!in_array($lang, array_column($langs, 'code'), true)) $lang = $langs[0]['code'];
        $st = $pdo->prepare('SELECT l.id, l.topic, l.ask, t.body, t.version, t.clip_file FROM jenny_lines l JOIN jenny_texts t ON t.line_id = l.id
            WHERE l.active = 1 AND t.lang = ? AND t.checked = 1 AND t.clip_file IS NOT NULL AND t.clip_version = t.version ORDER BY l.sort_no, l.id');
        $st->execute([$lang]);
        $lines = array_map(fn($r) => ['id' => $r['id'], 'topic' => $r['topic'], 'ask' => $r['ask'], 'text' => $r['body'], 'v' => (int)$r['version'], 'clip' => jnClipUrl($r['clip_file'])], $st->fetchAll(PDO::FETCH_ASSOC));
        header('Cache-Control: public, max-age=120');
        jnOut(['success' => true, 'lang' => $lang, 'langs' => array_map(fn($l) => ['code' => $l['code'], 'name' => $l['name']], $langs), 'lines' => $lines]);
    }

    // Public: a short-lived Simli pass for the live lip-sync face (the Simli key never leaves the server).
    // Off until SIMLI_API_KEY is set. Face: SIMLI_FACE_ID (default: Simli's stock face "Anna"); later Jenny's own face.
    // Limits protect the minutes: SIMLI_DAILY_SESSIONS calls a day (default 40), 10 minutes per call, 3 minutes idle.
    if ($action === 'jenny_simli_token') {
        $key = trim((string)(getenv('SIMLI_API_KEY') ?: ($_ENV['SIMLI_API_KEY'] ?? '')));
        if ($key === '' || !function_exists('curl_init')) jnOut(['success' => false, 'error' => 'Live face is not set up.', 'off' => true]);
        $face = preg_replace('/[^a-f0-9-]/i', '', (string)(getenv('SIMLI_FACE_ID') ?: ($_ENV['SIMLI_FACE_ID'] ?? ''))) ?: '14c60d62-6ebf-424d-b626-1f4f91c33b04';
        $limit = max(1, (int)(getenv('SIMLI_DAILY_SESSIONS') ?: ($_ENV['SIMLI_DAILY_SESSIONS'] ?? 40)));
        if (LiteApiService::dailyBudget(LiteApiService::cachePath('simli_sessions'), $limit, 1) < 1) jnOut(['success' => false, 'error' => 'Live face limit for today reached.']);
        $ch = curl_init('https://api.simli.ai/compose/token');
        $opts = [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode(['faceId' => $face, 'apiVersion' => 'v2', 'handleSilence' => true, 'maxSessionLength' => 600, 'maxIdleTime' => 180, 'audioInputFormat' => 'pcm16']),
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'x-simli-api-key: ' . $key],
            CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 6, CURLOPT_TIMEOUT => 15,
        ];
        if (PHP_OS_FAMILY === 'Windows' && defined('CURLSSLOPT_NATIVE_CA')) $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        curl_setopt_array($ch, $opts);
        $res = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        unset($ch);
        $j = is_string($res) ? json_decode($res, true) : null;
        $tok = is_array($j) ? (string)($j['session_token'] ?? '') : '';
        if ($code !== 200 || $tok === '' || $tok === 'FAIL TOKEN') {
            error_log('[Jenny Simli] HTTP ' . $code . ' ' . substr((string)$res, 0, 300));
            jnOut(['success' => false, 'error' => 'The live face could not start just now.', 'http' => $code]);
        }
        jnOut(['success' => true, 'session_token' => $tok]);
    }

    // Public: Jenny's human-like English voice for one sentence (WAV). Other languages use the visitor's browser voice.
    if ($action === 'jenny_tts') {
        $r = HotelVoiceAI::jennySpeech((string)($p['text'] ?? ''));
        if (empty($r['success'])) jnOut(['success' => false, 'error' => (string)($r['error'] ?? 'No voice.')]);
        header('Content-Type: audio/wav');
        header('Cache-Control: private, max-age=86400');
        echo $r['audio'];
        exit;
    }

    // Public: a question Jenny could not answer goes to the team's queue (same question = one row, counted).
    if ($action === 'jenny_question_add') {
        $q = jnText($p['question'] ?? '', 400);
        if (mb_strlen($q) < 3) jnFail('Question too short.');
        jnOut(['success' => true, 'queued' => jnQueueQuestion($pdo, $q, jnCleanLang($p['lang'] ?? '') ?: 'en', jnText($p['page'] ?? '', 200))]);
    }

    // Public: one spoken or typed turn -> the answer in the visitor's language (+ the clip to play).
    if ($action === 'jenny_turn') {
        jnOut(jnTurn($pdo, $p));
    }

    // Kaggle notebook (token): check the token works.
    if ($action === 'jenny_ping') {
        $tok = jnRequireToken($pdo, $p);
        jnOut(['success' => true, 'token' => $tok['name'], 'langs' => jnLangs($pdo)]);
    }

    // Kaggle notebook (token): lines that are checked but have no clip for their current text.
    if ($action === 'jenny_jobs') {
        jnRequireToken($pdo, $p);
        jnOut(['success' => true, 'jobs' => jnJobs($pdo, $p)]);
    }

    // Kaggle notebook (token): upload one finished clip.
    if ($action === 'jenny_clip_upload') {
        $tok = jnRequireToken($pdo, $p);
        jnOut(['success' => true] + jnStoreClip($pdo, $p, 'token:' . $tok['id']));
    }

    if (strpos($action, 'jenny_admin_') === 0) jenHandleAdmin($pdo, $action, $p);

    jnFail('Unknown Jenny action.', 404);
}
