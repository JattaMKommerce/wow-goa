<?php
/**
 * VoucherPdf.php
 * Self-contained A4 PDF builder for booking vouchers (no Composer / external libraries).
 * Uses the PDF built-in Helvetica fonts (WinAnsi), so nothing needs to be embedded.
 *
 *   $bytes = VoucherPdf::buildBookingVoucher([...]);   // returns raw PDF bytes
 */
class VoucherPdf {
    const PAGE_W = 595.28;
    const PAGE_H = 841.89;

    // Glyph widths (1/1000 em) for WinAnsi codes 32..255 — Helvetica / Helvetica-Bold metrics.
    const W_REG = '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,750,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,537,333,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,549,611,556,556,556,556,500,556,500';
    const W_BOLD = '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,750,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,556,333,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,549,611,611,611,611,611,556,611,556';

    private $pages = [];
    private $cur = -1;
    private $wReg;
    private $wBold;
    private $title = 'Document';
    private $images = []; // name => [w, h, colorspace, decode, bytes]

    public function __construct(string $title = 'Document') {
        $this->wReg = array_map('intval', explode(',', self::W_REG));
        $this->wBold = array_map('intval', explode(',', self::W_BOLD));
        $this->title = $title;
        $this->addPage();
    }

    public function addPage(): void {
        $this->pages[] = '';
        $this->cur = count($this->pages) - 1;
    }

    public function pageCount(): int {
        return count($this->pages);
    }

    public function setPage(int $i): void {
        if (isset($this->pages[$i])) $this->cur = $i;
    }

    // ── images (JPEG only: embedded as-is with DCTDecode, no GD needed) ─────────

    /** Registers JPEG bytes; returns the image name to draw, or null if the bytes aren't a usable JPEG. */
    public function addJpeg(string $bytes): ?string {
        $info = @getimagesizefromstring($bytes);
        if (!$info || ($info[2] ?? 0) !== IMAGETYPE_JPEG || $info[0] < 1 || $info[1] < 1) return null;
        $ch = (int)($info['channels'] ?? 3);
        $cs = $ch === 1 ? 'DeviceGray' : ($ch === 4 ? 'DeviceCMYK' : 'DeviceRGB');
        $name = 'Im' . (count($this->images) + 1);
        // Adobe CMYK JPEGs are stored inverted
        $this->images[$name] = [$info[0], $info[1], $cs, $ch === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '', $bytes];
        return $name;
    }

    /** Draws an image filling the box (cropped, centred, like CSS object-fit: cover), with optional rounded corners. */
    public function image(string $name, float $x, float $y, float $w, float $h, float $r = 0): void {
        if (!isset($this->images[$name])) return;
        [$iw, $ih] = $this->images[$name];
        $scale = max($w / $iw, $h / $ih);
        $dw = $iw * $scale; $dh = $ih * $scale;
        $dx = $x - ($dw - $w) / 2; $dy = $y - ($dh - $h) / 2;
        $this->out('q ' . $this->pathRect($x, $y, $w, $h, $r) . ' W n');
        $this->out(sprintf('q %.2F 0 0 %.2F %.2F %.2F cm /%s Do Q', $dw, $dh, $dx, self::PAGE_H - $dy - $dh, $name));
        $this->out('Q');
    }

    /** Filled five-point star centred at ($cx, $cy). */
    public function star(float $cx, float $cy, float $r, string $color): void {
        $pts = [];
        for ($i = 0; $i < 10; $i++) {
            $rad = ($i % 2 === 0) ? $r : $r * 0.45;
            $a = -M_PI / 2 + $i * M_PI / 5;
            $pts[] = sprintf('%.2F %.2F', $cx + $rad * cos($a), self::PAGE_H - ($cy + $rad * sin($a)));
        }
        $this->out(self::rgb($color) . ' rg ' . $pts[0] . ' m ' . implode(' l ', array_slice($pts, 1)) . ' l h f');
    }

    /** Several styled runs on one line: [[text, bold, color], ...]. $align L or R (x = right edge). */
    public function runs(float $x, float $y, array $runs, float $size, string $align = 'L'): float {
        $enc = []; $total = 0;
        foreach ($runs as $run) {
            $e = self::enc((string)$run[0]);
            $w = $this->widthEnc($e, $size, !empty($run[1]));
            $enc[] = [$e, !empty($run[1]), $run[2] ?? '#000000', $w];
            $total += $w;
        }
        if ($align === 'R') $x -= $total;
        foreach ($enc as [$e, $b, $c, $w]) {
            $this->textEnc($x, $y, $e, $size, $b, $c);
            $x += $w;
        }
        return $total;
    }

    // ── text helpers ──────────────────────────────────────────────────────────

    /** UTF-8 → WinAnsi (Windows-1252). Characters the built-in fonts can't show are dropped. */
    public static function enc(string $s): string {
        $s = str_replace(['₹', "\u{2713}", "\u{2714}", "\u{00A0}"], ['Rs. ', '', '', ' '], $s);
        $s = preg_replace('/[\x{1F000}-\x{1FFFF}\x{2600}-\x{27BF}\x{FE0F}\x{200D}]/u', '', $s) ?? $s;
        $out = false;
        if (function_exists('iconv')) {
            $out = @iconv('UTF-8', 'Windows-1252//TRANSLIT//IGNORE', $s);
        }
        if ($out === false && function_exists('mb_convert_encoding')) {
            $out = @mb_convert_encoding($s, 'Windows-1252', 'UTF-8');
        }
        if ($out === false) {
            $out = preg_replace('/[^\x20-\x7E]/', '?', $s);
        }
        return preg_replace('/[\x00-\x1F]/', ' ', (string)$out);
    }

    private function widthEnc(string $enc, float $size, bool $bold): float {
        $tbl = $bold ? $this->wBold : $this->wReg;
        $w = 0;
        $len = strlen($enc);
        for ($i = 0; $i < $len; $i++) {
            $c = ord($enc[$i]);
            $w += ($c >= 32) ? ($tbl[$c - 32] ?: 500) : 0;
        }
        return $w * $size / 1000;
    }

    public function width(string $utf8, float $size, bool $bold = false): float {
        return $this->widthEnc(self::enc($utf8), $size, $bold);
    }

    /** Word-wrap to $maxW points; very long words (emails, URLs) are broken by character. */
    public function wrap(string $utf8, float $size, bool $bold, float $maxW): array {
        $enc = self::enc($utf8);
        $lines = [];
        foreach (explode("\n", str_replace("\r", '', $enc)) as $para) {
            $words = preg_split('/ +/', trim($para));
            $line = '';
            foreach ($words as $word) {
                if ($word === '') continue;
                // break an over-long word into chunks that fit
                while ($this->widthEnc($word, $size, $bold) > $maxW) {
                    $cut = 1;
                    while ($cut < strlen($word) && $this->widthEnc(substr($word, 0, $cut + 1), $size, $bold) <= $maxW) $cut++;
                    if ($line !== '') { $lines[] = $line; $line = ''; }
                    $lines[] = substr($word, 0, $cut);
                    $word = substr($word, $cut);
                }
                $try = $line === '' ? $word : $line . ' ' . $word;
                if ($this->widthEnc($try, $size, $bold) <= $maxW) {
                    $line = $try;
                } else {
                    if ($line !== '') $lines[] = $line;
                    $line = $word;
                }
            }
            $lines[] = $line;
        }
        return $lines ?: [''];
    }

    // ── drawing primitives (coordinates from the TOP-LEFT, in points) ─────────

    private static function rgb(string $hex): string {
        $hex = ltrim($hex, '#');
        $r = hexdec(substr($hex, 0, 2)) / 255;
        $g = hexdec(substr($hex, 2, 2)) / 255;
        $b = hexdec(substr($hex, 4, 2)) / 255;
        return sprintf('%.3F %.3F %.3F', $r, $g, $b);
    }

    private function out(string $op): void {
        $this->pages[$this->cur] .= $op . "\n";
    }

    private static function esc(string $enc): string {
        return str_replace(['\\', '(', ')'], ['\\\\', '\\(', '\\)'], $enc);
    }

    /** Draw already-encoded text with its baseline at $y. $align: L, R (x = right edge) or C (x = centre). */
    private function textEnc(float $x, float $y, string $enc, float $size, bool $bold, string $color, string $align = 'L'): void {
        if ($enc === '') return;
        $w = $this->widthEnc($enc, $size, $bold);
        if ($align === 'R') $x -= $w;
        elseif ($align === 'C') $x -= $w / 2;
        $this->out(sprintf('BT /%s %.2F Tf %s rg %.2F %.2F Td (%s) Tj ET',
            $bold ? 'F2' : 'F1', $size, self::rgb($color), $x, self::PAGE_H - $y, self::esc($enc)));
    }

    public function text(float $x, float $y, string $utf8, float $size, bool $bold = false, string $color = '#000000', string $align = 'L'): void {
        $this->textEnc($x, $y, self::enc($utf8), $size, $bold, $color, $align);
    }

    /** Wrapped text block; returns the height used. */
    public function textBlock(float $x, float $y, string $utf8, float $size, bool $bold, string $color, float $maxW, float $leading, string $align = 'L'): float {
        $lines = $this->wrap($utf8, $size, $bold, $maxW);
        foreach ($lines as $i => $ln) {
            $this->textEnc($x, $y + $i * $leading, $ln, $size, $bold, $color, $align);
        }
        return count($lines) * $leading;
    }

    public function rect(float $x, float $y, float $w, float $h, ?string $fill, ?string $stroke = null, float $lw = 0.8, float $r = 0): void {
        $ops = [];
        if ($fill) $ops[] = self::rgb($fill) . ' rg';
        if ($stroke) $ops[] = self::rgb($stroke) . ' RG ' . sprintf('%.2F w', $lw);
        $ops[] = $this->pathRect($x, $y, $w, $h, $r);
        $ops[] = $fill && $stroke ? 'B' : ($fill ? 'f' : 'S');
        $this->out(implode(' ', $ops));
    }

    /** Path operators for a (rounded) rectangle; the caller adds fill / stroke / clip. */
    private function pathRect(float $x, float $y, float $w, float $h, float $r = 0): string {
        $ops = [];
        $X = $x; $Y = self::PAGE_H - $y - $h;
        if ($r <= 0) {
            $ops[] = sprintf('%.2F %.2F %.2F %.2F re', $X, $Y, $w, $h);
        } else {
            $r = min($r, $w / 2, $h / 2);
            $k = 0.5523 * $r;
            $ops[] = sprintf('%.2F %.2F m', $X + $r, $Y);
            $ops[] = sprintf('%.2F %.2F l', $X + $w - $r, $Y);
            $ops[] = sprintf('%.2F %.2F %.2F %.2F %.2F %.2F c', $X + $w - $r + $k, $Y, $X + $w, $Y + $r - $k, $X + $w, $Y + $r);
            $ops[] = sprintf('%.2F %.2F l', $X + $w, $Y + $h - $r);
            $ops[] = sprintf('%.2F %.2F %.2F %.2F %.2F %.2F c', $X + $w, $Y + $h - $r + $k, $X + $w - $r + $k, $Y + $h, $X + $w - $r, $Y + $h);
            $ops[] = sprintf('%.2F %.2F l', $X + $r, $Y + $h);
            $ops[] = sprintf('%.2F %.2F %.2F %.2F %.2F %.2F c', $X + $r - $k, $Y + $h, $X, $Y + $h - $r + $k, $X, $Y + $h - $r);
            $ops[] = sprintf('%.2F %.2F l', $X, $Y + $r);
            $ops[] = sprintf('%.2F %.2F %.2F %.2F %.2F %.2F c', $X, $Y + $r - $k, $X + $r - $k, $Y, $X + $r, $Y);
            $ops[] = 'h';
        }
        return implode(' ', $ops);
    }

    public function line(float $x1, float $y1, float $x2, float $y2, string $color, float $lw = 0.6): void {
        $this->out(sprintf('%s RG %.2F w %.2F %.2F m %.2F %.2F l S',
            self::rgb($color), $lw, $x1, self::PAGE_H - $y1, $x2, self::PAGE_H - $y2));
    }

    // ── output ────────────────────────────────────────────────────────────────

    public function output(): string {
        $objs = [];
        $objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
        $objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
        $objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
        $objs[5] = sprintf('<< /Title (%s) /Producer (WOW GOA) /CreationDate (D:%s) >>',
            self::esc(self::enc($this->title)), gmdate('YmdHis') . 'Z');
        $kids = [];
        $n = 6;
        $xobj = '';
        foreach ($this->images as $name => [$iw, $ih, $cs, $decode, $bytes]) {
            $id = $n++;
            $objs[$id] = sprintf("<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /%s /BitsPerComponent 8%s /Filter /DCTDecode /Length %d >>\nstream\n",
                $iw, $ih, $cs, $decode, strlen($bytes)) . $bytes . "\nendstream";
            $xobj .= "/$name $id 0 R ";
        }
        $res = '/Font << /F1 3 0 R /F2 4 0 R >>' . ($xobj !== '' ? ' /XObject << ' . $xobj . '>>' : '');
        foreach ($this->pages as $content) {
            $pageId = $n++;
            $contId = $n++;
            $kids[] = "$pageId 0 R";
            $objs[$pageId] = sprintf('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2F %.2F] /Resources << %s >> /Contents %d 0 R >>',
                self::PAGE_W, self::PAGE_H, $res, $contId);
            if (function_exists('gzcompress')) {
                $data = gzcompress($content);
                $objs[$contId] = '<< /Length ' . strlen($data) . " /Filter /FlateDecode >>\nstream\n" . $data . "\nendstream";
            } else {
                $objs[$contId] = '<< /Length ' . strlen($content) . " >>\nstream\n" . $content . "\nendstream";
            }
        }
        $objs[2] = '<< /Type /Pages /Kids [' . implode(' ', $kids) . '] /Count ' . count($kids) . ' >>';
        ksort($objs);

        $pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
        $offsets = [];
        foreach ($objs as $id => $body) {
            $offsets[$id] = strlen($pdf);
            $pdf .= "$id 0 obj\n$body\nendobj\n";
        }
        $xref = strlen($pdf);
        $size = max(array_keys($objs)) + 1;
        $pdf .= "xref\n0 $size\n0000000000 65535 f \n";
        for ($i = 1; $i < $size; $i++) {
            $pdf .= sprintf("%010d 00000 n \n", $offsets[$i] ?? 0);
        }
        $pdf .= "trailer\n<< /Size $size /Root 1 0 R /Info 5 0 R >>\nstartxref\n$xref\n%%EOF\n";
        return $pdf;
    }


    // ── booking voucher layout ────────────────────────────────────────────────

    /** Amount with Indian digit grouping (12,34,567), no currency. Decimals only when there are paise. */
    public static function num($v): string {
        $v = round((float)$v, 2);
        $neg = $v < 0; $v = abs($v);
        $int = (string)(int)floor($v);
        $dec = round($v - floor($v), 2);
        $last3 = substr($int, -3);
        $rest = substr($int, 0, -3);
        $out = $rest !== '' ? preg_replace('/\B(?=(\d{2})+(?!\d))/', ',', $rest) . ',' . $last3 : $last3;
        if ($dec > 0.004) $out .= substr(number_format($dec, 2, '.', ''), 1);
        return ($neg ? '-' : '') . $out;
    }

    public static function inr($v): string {
        return 'INR ' . self::num($v);
    }

    private function logo(float $x, float $y, float $size, string $align = 'L'): void {
        $this->runs($x, $y, [['wow', true, '#F26B21'], ['goa', true, '#1E3A8A']], $size, $align);
    }

    private function poly(array $pts, string $color): void {
        $p = [];
        foreach ($pts as [$px, $py]) $p[] = sprintf('%.2F %.2F', $px, self::PAGE_H - $py);
        $this->out(self::rgb($color) . ' rg ' . $p[0] . ' m ' . implode(' l ', array_slice($p, 1)) . ' l h f');
    }

    private function icon(string $kind, float $x, float $y, string $c): void {
        if ($kind === 'pin') {
            $this->rect($x - 3.6, $y - 6, 7.2, 7.2, $c, null, 0, 3.6);
            $this->poly([[$x - 3.1, $y - 1.4], [$x + 3.1, $y - 1.4], [$x, $y + 3.6]], $c);
            $this->rect($x - 1.3, $y - 3.7, 2.6, 2.6, '#FFFFFF', null, 0, 1.3);
        } elseif ($kind === 'phone') {
            $this->rect($x - 2.8, $y - 5, 5.6, 9, null, $c, 1.1, 1.4);
            $this->line($x - 1, $y + 2.4, $x + 1, $y + 2.4, $c, 0.9);
        } elseif ($kind === 'mail') {
            $this->rect($x - 4, $y - 3.4, 8, 6, null, $c, 1, 0.8);
            $this->line($x - 4, $y - 3.4, $x, $y, $c, 0.9);
            $this->line($x + 4, $y - 3.4, $x, $y, $c, 0.9);
        }
    }

    /**
     * A4 booking voucher (page 1: what you booked; page 2: payment, cancellation and policies).
     * All text is plain UTF-8 (NOT html-escaped). Every key is optional.
     *
     *   booking_id, ref_label, ref_value, booked_on
     *   status            'confirmed' | 'pending' | 'cancelled'   (page-2 banner), status_note
     *   info_title, info_lines[]                                 (boxed notice under the header)
     *   title, stars (0-5), subtitle, address, contact_phone, contact_email, image_jpeg (raw JPEG bytes)
     *   rows[]            ['label' => .., 'cols' => [[small label, value, note], ..]]  or
     *                     ['label' => .., 'title' => .., 'lines' => [..], 'bullets' => [..]]
     *   paid              ['label' => 'Paid Amount', 'text' => 'INR 8,116 Paid', 'pill' => 'Paid', 'tone' => green|amber|red]
     *   notes[]           ("Please note" bullets)
     *   price_rows[]      [label, amount, 'normal'|'discount'], total, paid_rows[] [label, amount], due [label, amount]
     *   cancellation[]    policies_title, policies[] [heading, bullets[]]
     *   helpline, portal_url, issued_at
     */
    public static function buildBookingVoucher(array $d): string {
        $s = function ($k, $def = '') use ($d) {
            $v = $d[$k] ?? '';
            $v = is_scalar($v) ? trim((string)$v) : '';
            return $v === '' ? $def : $v;
        };
        $list = function ($k) use ($d) {
            return (isset($d[$k]) && is_array($d[$k])) ? array_values($d[$k]) : [];
        };
        $C = [
            'ink' => '#111827', 'body' => '#4B5563', 'muted' => '#6B7280', 'faint' => '#9CA3AF',
            'line' => '#E5E7EB', 'soft' => '#EEF2FF', 'blue' => '#1D4ED8', 'star' => '#F5B301',
            'green' => '#15803D', 'greenBg' => '#DCFCE7', 'amber' => '#B45309', 'amberBg' => '#FEF3C7',
            'red' => '#B91C1C', 'redBg' => '#FEE2E2',
        ];

        $pdf = new self('Booking Voucher ' . $s('booking_id'));
        $L = 48; $R = self::PAGE_W - 48; $W = $R - $L; $pad = 18;
        $colX = $L + 178; $colW = $R - $pad - $colX;   // right-hand column of the detail rows
        $limit = self::PAGE_H - 84;                    // keep clear of the footer strip
        $st = ['y' => 0, 'card' => null];

        // Wrapped text as draw ops; $y is the TOP of the first line. Returns the y below the last line.
        $para = function (array &$ops, float $x, float $y, string $txt, float $size, bool $bold, string $color, float $maxW, float $lead) use ($pdf) {
            if (trim($txt) === '') return $y;
            foreach ($pdf->wrap($txt, $size, $bold, $maxW) as $ln) {
                $ops[] = ['textEnc', $x, $y + $size * 0.8, $ln, $size, $bold, $color];
                $y += $lead;
            }
            return $y;
        };
        $bullets = function (array &$ops, float $x, float $y, array $items, float $size, string $color, float $maxW, float $lead, string $dot) use ($para) {
            foreach ($items as $it) {
                $it = trim((string)$it);
                if ($it === '') continue;
                $ops[] = ['rect', $x, $y + $size * 0.36, 3.2, 3.2, $dot, null, 0, 1.6];
                $y = $para($ops, $x + 10, $y, $it, $size, false, $color, $maxW - 10, $lead) + 3;
            }
            return $y;
        };
        // Draw ops with every y offset by $top.
        $exec = function (array $ops, float $top) use ($pdf) {
            foreach ($ops as $op) {
                $m = array_shift($op);
                if ($m === 'textEnc') $pdf->textEnc($op[0], $op[1] + $top, $op[2], $op[3], $op[4], $op[5], $op[6] ?? 'L');
                elseif ($m === 'text') $pdf->text($op[0], $op[1] + $top, $op[2], $op[3], $op[4], $op[5], $op[6] ?? 'L');
                elseif ($m === 'rect') $pdf->rect($op[0], $op[1] + $top, $op[2], $op[3], $op[4], $op[5] ?? null, $op[6] ?? 0.8, $op[7] ?? 0);
                elseif ($m === 'line') $pdf->line($op[0], $op[1] + $top, $op[2], $op[3] + $top, $op[4], $op[5] ?? 0.6);
                elseif ($m === 'star') $pdf->star($op[0], $op[1] + $top, $op[2], $op[3]);
                elseif ($m === 'image') $pdf->image($op[0], $op[1], $op[2] + $top, $op[3], $op[4], $op[5] ?? 0);
                elseif ($m === 'icon') $pdf->icon($op[0], $op[1], $op[2] + $top, $op[3]);
            }
        };

        $header = function () use ($pdf, $s, $L, $R, $C, &$st) {
            $pdf->logo($L, 64, 27);
            $pdf->text($L + 1, 79, "Rentals  \u{00B7}  Stays  \u{00B7}  Experiences", 7.5, false, $C['faint']);
            $y = 50;
            $pdf->runs($R, $y, [['Booking ID ', false, $C['muted']], [$s('booking_id', '-'), true, $C['ink']]], 9.5, 'R');
            if ($s('ref_value') !== '') {
                $y += 15;
                $pdf->runs($R, $y, [[$s('ref_label', 'Reference') . ' : ', false, $C['muted']], [$s('ref_value'), true, $C['ink']]], 9.5, 'R');
            }
            if ($s('booked_on') !== '') {
                $y += 15;
                $pdf->text($R, $y, 'Booked on ' . $s('booked_on'), 8.5, false, $C['faint'], 'R');
            }
            $st['y'] = max(100, $y + 20);
        };
        $cardOpen = function () use (&$st) { $st['card'] = $st['y']; };
        $cardClose = function () use ($pdf, $L, $W, $C, &$st) {
            if ($st['card'] === null) return;
            $pdf->rect($L, $st['card'], $W, $st['y'] - $st['card'], null, $C['line'], 0.9, 10);
            $st['card'] = null;
        };
        // Place a block of $h points at the cursor, moving to a new page first if it doesn't fit.
        $place = function (array $ops, float $h) use ($pdf, $exec, $header, $cardOpen, $cardClose, $limit, &$st) {
            if ($st['y'] + $h > $limit && $st['y'] > 140) {
                $inCard = $st['card'] !== null;
                if ($inCard) $cardClose();
                $pdf->addPage();
                $header();
                if ($inCard) { $cardOpen(); $st['y'] += 14; }
            }
            $exec($ops, $st['y']);
            $st['y'] += $h;
        };
        $tones = [
            'green' => [$C['greenBg'], $C['green']],
            'amber' => [$C['amberBg'], $C['amber']],
            'red' => [$C['redBg'], $C['red']],
        ];

        // ═════ Page 1: the booking ═════
        $header();

        $info = $list('info_lines');
        if ($info) {
            $ops = [];
            $y = $para($ops, $L + 14, 13, $s('info_title', 'BOOKING INFORMATION'), 10.5, true, $C['ink'], $W - 28, 14) + 5;
            foreach ($info as $i => $ln) $y = $para($ops, $L + 14, $y, ($i + 1) . ') ' . $ln, 8.8, false, $C['body'], $W - 28, 12.5) + 3;
            $y += 9;
            array_unshift($ops, ['rect', $L, 0, $W, $y, null, $C['line'], 0.9, 10]);
            $place($ops, $y);
            $st['y'] += 12;
        }

        $cardOpen();
        // Hero: name, stars, address / contact, photo on the right
        $img = (!empty($d['image_jpeg']) && is_string($d['image_jpeg'])) ? $pdf->addJpeg($d['image_jpeg']) : null;
        $imgW = 140; $imgH = 102;
        $tw = $W - 2 * $pad - ($img ? $imgW + 18 : 0);
        $ops = [];
        $y = $para($ops, $L + $pad, $pad, $s('title', 'Your booking'), 16.5, true, $C['blue'], $tw, 21);
        $stars = max(0, min(5, (int)($d['stars'] ?? 0)));
        if ($stars > 0) {
            for ($i = 0; $i < $stars; $i++) $ops[] = ['star', $L + $pad + 6 + $i * 14, $y + 8, 6.2, $C['star']];
            $y += 18;
        }
        if ($s('subtitle') !== '') $y = $para($ops, $L + $pad, $y + 2, $s('subtitle'), 9.5, true, $C['muted'], $tw, 13) + 2;
        $y += 6;
        foreach ([['pin', $s('address')], ['phone', $s('contact_phone')], ['mail', $s('contact_email')]] as [$ic, $val]) {
            if ($val === '') continue;
            $ops[] = ['icon', $ic, $L + $pad + 4, $y + 6, $C['faint']];
            $y = $para($ops, $L + $pad + 17, $y, $val, 9.5, false, $ic === 'mail' ? $C['blue'] : $C['body'], $tw - 17, 13) + 6;
        }
        if ($img) $ops[] = ['image', $img, $R - $pad - $imgW, $pad, $imgW, $imgH, 6];
        $place($ops, max($y + 6, $img ? $pad + $imgH + $pad : 0));

        // Detail rows: label on the left, content on the right
        foreach ($list('rows') as $row) {
            if (!is_array($row)) continue;
            $ops = [['line', $L, 0, $R, 0, $C['line'], 0.8]];
            $top = 17;
            $ly = $para($ops, $L + $pad, $top, (string)($row['label'] ?? ''), 10.5, true, $C['ink'], $colX - $L - $pad - 14, 14);
            $y = $top;
            $cols = (isset($row['cols']) && is_array($row['cols'])) ? array_values($row['cols']) : [];
            if ($cols) {
                $cw = $colW / count($cols);
                $maxY = $y;
                foreach ($cols as $i => $c) {
                    $c = array_values((array)$c) + ['', '', ''];
                    $cx = $colX + $i * $cw;
                    $cy = $para($ops, $cx, $y, (string)$c[0], 8.5, false, $C['muted'], $cw - 12, 12);
                    if ((string)$c[0] !== '') $cy += 3;
                    $cy = $para($ops, $cx, $cy, (string)$c[1], 12.5, false, $C['ink'], $cw - 12, 16);
                    $cy = $para($ops, $cx, $cy + 1, (string)$c[2], 9, false, $C['body'], $cw - 12, 12);
                    $maxY = max($maxY, $cy);
                }
                $y = $maxY;
            }
            $y = $para($ops, $colX, $y, (string)($row['title'] ?? ''), 11.5, false, $C['ink'], $colW, 15);
            foreach ((array)($row['lines'] ?? []) as $ln) $y = $para($ops, $colX, $y + 1, (string)$ln, 9.5, false, $C['body'], $colW, 13);
            if (!empty($row['bullets'])) $y = $bullets($ops, $colX, $y + 3, (array)$row['bullets'], 9.5, $C['body'], $colW, 13, $C['muted']);
            $place($ops, max($y, $ly) + 17);
        }

        // Paid amount + status pill
        $paid = (isset($d['paid']) && is_array($d['paid'])) ? $d['paid'] : [];
        if ($paid) {
            $ops = [['line', $L, 0, $R, 0, $C['line'], 0.8]];
            $ly = $para($ops, $L + $pad, 18, (string)($paid['label'] ?? 'Paid Amount'), 10.5, true, $C['ink'], $colX - $L - $pad - 14, 14);
            $amt = (string)($paid['text'] ?? '');
            $aw = $pdf->width($amt, 13.5, true);
            $ops[] = ['text', $colX, 30, $amt, 13.5, true, $C['ink']];
            $h = 36;
            $pill = trim((string)($paid['pill'] ?? ''));
            if ($pill !== '') {
                [$bg, $fg] = $tones[$paid['tone'] ?? 'green'] ?? $tones['green'];
                $pw = $pdf->width($pill, 9, false) + 18;
                $px = $colX + $aw + 12; $py = 16;
                if ($px + $pw > $R - $pad) { $px = $colX; $py = 40; }
                $ops[] = ['rect', $px, $py, $pw, 19, $bg, null, 0, 4];
                $ops[] = ['text', $px + 9, $py + 12.8, $pill, 9, false, $fg];
                $h = max($h, $py + 19);
            }
            $place($ops, max($h, $ly) + 17);
        }
        $cardClose();

        $notes = $list('notes');
        if ($notes) {
            $st['y'] += 18;
            $ops = [['text', $L + 2, 10, 'Please note', 10.5, true, $C['ink']]];
            $y = $bullets($ops, $L + 4, 20, $notes, 9, $C['muted'], $W - 8, 12.5, $C['faint']);
            $place($ops, $y);
        }

        // ═════ Page 2: payment, cancellation, policies ═════
        $pdf->addPage();
        $header();
        $status = $s('status', 'confirmed');
        // Light tint + coloured edge: big dark fills show tile seams in some PDF viewers (Microsoft Edge)
        [$bg, $edge, $fg, $l1, $l2] = $status === 'cancelled'
            ? ['#FEF2F2', '#DC2626', '#991B1B', 'Booking update', 'This booking has been cancelled']
            : ($status === 'pending'
                ? ['#FFFBEB', '#D97706', '#92400E', 'Thank you for booking with us!', 'Your booking request is received']
                : ['#ECFDF3', '#16A34A', '#166534', 'Thank you for booking with us!', 'Your booking is confirmed']);
        $ops = [];
        $ops[] = ['text', $L + 26, 28, $l1, 10, false, $C['body']];
        $ops[] = ['text', $L + 26, 52, $l2, 19, true, $fg];
        $bh = 72;
        if ($s('status_note') !== '') $bh = $para($ops, $L + 26, 62, $s('status_note'), 9, false, $C['body'], $W - 52, 12) + 12;
        array_unshift($ops, ['rect', $L + 10, 14, 4, $bh - 28, $edge, null, 0, 2]);
        array_unshift($ops, ['rect', $L, 0, $W, $bh, $bg, $edge, 0.8, 10]);
        $place($ops, $bh);
        $st['y'] += 14;

        $cardOpen();
        $place([['text', $L + $pad, $pad + 11, 'Payment and Cancellation', 13.5, true, $C['ink']]], $pad + 26);
        $px = $L + 178; $pr = $R - $pad;
        $ops = [];
        $ly = $para($ops, $L + $pad, 2, 'Price Breakup', 10.5, true, $C['ink'], 150, 14);
        $ly = $para($ops, $L + $pad, $ly, '(in INR)', 9, false, $C['muted'], 150, 12);
        $y = 2;
        foreach ($list('price_rows') as $prow) {
            $prow = array_values((array)$prow) + ['', 0, 'normal'];
            $disc = $prow[2] === 'discount';
            $col = $disc ? $C['green'] : $C['body'];
            $y2 = $para($ops, $px, $y, (string)$prow[0], 9.5, false, $col, $pr - $px - 90, 13);
            $ops[] = ['text', $pr, $y + 7.6, ($disc ? '- ' : '') . self::num($prow[1]), 9.5, false, $col, 'R'];
            $y = $y2 + 8;
        }
        $ops[] = ['line', $px, $y, $pr, $y, '#CBD5E1', 0.8];
        $y += 12;
        $ops[] = ['text', $px, $y + 10, 'Total Price (in INR)', 11.5, true, $C['ink']];
        $ops[] = ['text', $pr, $y + 10, self::num($d['total'] ?? 0), 11.5, true, $C['ink'], 'R'];
        $y += 22;
        foreach ($list('paid_rows') as $r) {
            $r = array_values((array)$r) + ['', 0];
            $y2 = $para($ops, $px, $y, (string)$r[0], 8.5, true, $C['muted'], $pr - $px - 90, 12);
            $ops[] = ['text', $pr, $y + 6.8, self::num($r[1]), 8.5, true, $C['muted'], 'R'];
            $y = $y2 + 4;
        }
        $due = $list('due');
        if ($due) {
            $y2 = $para($ops, $px, $y + 2, (string)$due[0], 9.5, true, $C['red'], $pr - $px - 90, 13);
            $ops[] = ['text', $pr, $y + 2 + 7.6, self::num($due[1] ?? 0), 9.5, true, $C['red'], 'R'];
            $y = $y2 + 4;
        }
        $place($ops, max($y, $ly) + 16);

        $canc = $list('cancellation');
        if ($canc) {
            $ops = [['line', $L, 0, $R, 0, $C['line'], 0.8]];
            $ly = $para($ops, $L + $pad, 17, 'Cancellation', 10.5, true, $C['ink'], 150, 14);
            $ly = $para($ops, $L + $pad, $ly, 'Policy', 10.5, true, $C['ink'], 150, 14);
            $y = $bullets($ops, $px, 17, $canc, 9.5, $C['body'], $pr - $px, 13, $C['muted']);
            $place($ops, max($y, $ly) + 14);
        }
        $cardClose();

        $pol = $list('policies');
        if ($pol) {
            $st['y'] += 16;
            $cardOpen();
            $place([['text', $L + $pad, $pad + 11, $s('policies_title', 'Policies'), 13.5, true, $C['ink']]], $pad + 24);
            foreach ($pol as $i => $p) {
                $p = array_values((array)$p) + ['', []];
                $ops = [];
                $y = $para($ops, $L + $pad, 2, ($i + 1) . ') ' . $p[0], 9.5, true, $C['ink'], $W - 2 * $pad, 13);
                $y = $bullets($ops, $L + $pad + 10, $y + 2, (array)$p[1], 9, $C['muted'], $W - 2 * $pad - 10, 12, $C['faint']);
                $place($ops, $y + 5);
            }
            $st['y'] += 8;
            $cardClose();
        }

        // Footer strip + fine print on every page
        $n = $pdf->pageCount();
        for ($i = 0; $i < $n; $i++) {
            $pdf->setPage($i);
            $fy = self::PAGE_H - 72;
            $pdf->rect($L, $fy, $W, 36, $C['soft'], null, 0, 8);
            if ($s('portal_url') !== '') $pdf->text($L + 14, $fy + 22, 'Manage your booking: ' . $s('portal_url'), 8.5, false, $C['blue']);
            if ($s('helpline') !== '') $pdf->text($R - 86, $fy + 22, 'Helpline ' . $s('helpline'), 8.5, false, $C['body'], 'R');
            $pdf->logo($R - 14, $fy + 23.5, 15, 'R');
            $fine = ($s('issued_at') !== '' ? 'Issued on ' . $s('issued_at') . "  \u{00B7}  " : '')
                . "Computer-generated voucher, no signature required  \u{00B7}  Page " . ($i + 1) . ' of ' . $n;
            $pdf->text(self::PAGE_W / 2, self::PAGE_H - 22, $fine, 7.5, false, $C['faint'], 'C');
        }

        return $pdf->output();
    }
}
