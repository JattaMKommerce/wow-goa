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
        $ops[] = $fill && $stroke ? 'B' : ($fill ? 'f' : 'S');
        $this->out(implode(' ', $ops));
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
        foreach ($this->pages as $content) {
            $pageId = $n++;
            $contId = $n++;
            $kids[] = "$pageId 0 R";
            $objs[$pageId] = sprintf('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2F %.2F] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents %d 0 R >>',
                self::PAGE_W, self::PAGE_H, $contId);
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

    /**
     * $d keys (plain UTF-8 text, NOT html-escaped):
     *   booking_id, customer_name, email, phone, item_name, section_header,
     *   primary_label, primary_value, pickup_label, pickup_value, loc_label, pickup_loc,
     *   drop_label, drop_value, drop_loc, total, pay_mode, pay_status,
     *   guidelines (string[]), helpline, support_email, portal_url, issued_at
     */
    public static function buildBookingVoucher(array $d): string {
        $g = function ($k, $def = '') use ($d) {
            $v = isset($d[$k]) ? trim((string)$d[$k]) : '';
            return $v === '' ? $def : $v;
        };
        $navy = '#0D1B2E'; $orange = '#FF6333'; $slate = '#64748B'; $ink = '#0F172A';
        $line = '#E2E8F0'; $soft = '#F8FAFC'; $green = '#16A34A'; $body = '#475569';

        $pdf = new self('Booking Voucher #' . $g('booking_id'));
        $L = 40; $R = self::PAGE_W - 40; $W = $R - $L;

        // Header band
        $pdf->rect(0, 0, self::PAGE_W, 112, $navy);
        $pdf->rect(0, 112, self::PAGE_W, 4, $orange);
        $pdf->text($L, 50, 'WOW GOA', 28, true, '#FFFFFF');
        $pdf->text($L, 68, 'RENTALS & EXPERIENCES', 9, true, '#CBD5E1');
        $pdf->text($L, 86, 'Official Travel Reservation Voucher', 10, false, '#94A3B8');
        $pdf->text($R, 40, 'BOOKING ID', 8, true, '#94A3B8', 'R');
        $pdf->text($R, 62, '#' . $g('booking_id'), 17, true, '#FFFFFF', 'R');
        $badge = 'CONFIRMED';
        $bw = $pdf->width($badge, 9, true) + 22;
        $pdf->rect($R - $bw, 72, $bw, 18, $orange, null, 0, 9);
        $pdf->text($R - $bw / 2, 84.5, $badge, 9, true, '#FFFFFF', 'C');

        // Greeting
        $y = 148;
        $y += $pdf->textBlock($L, $y, 'Dear ' . $g('customer_name', 'Valued Customer') . ',', 12, true, $ink, $W, 16) - 16;
        $y += 18;
        $y += $pdf->textBlock($L, $y, 'Thank you for booking with WOW GOA! Your reservation is confirmed. Please keep this voucher handy (printed or on your phone) and show it at handover / check-in.', 10, false, $body, $W, 14);
        $y += 10;

        // Main service box: label on the left, value on the right
        $rows = [
            [$g('primary_label'), $g('primary_value', '-'), '#EA580C'],
            [$g('pickup_label'), $g('pickup_value', '-'), $ink],
            [$g('loc_label'), $g('pickup_loc', '-'), $ink],
            [$g('drop_label'), $g('drop_value', '-'), $ink],
            ['Return / Drop Location', $g('drop_loc', '-'), $ink],
        ];
        $pad = 14; $valW = $W * 0.58;
        $itemLines = $pdf->wrap($g('item_name', 'Booking'), 15, true, $W - 2 * $pad);
        $rowH = [];
        foreach ($rows as $i => $r) $rowH[$i] = max(1, count($pdf->wrap($r[1], 10, true, $valW))) * 13 + 11;
        $boxH = $pad + 14 + count($itemLines) * 19 + 10 + array_sum($rowH) + $pad - 6;
        $pdf->rect($L, $y, $W, $boxH, $soft, $line, 0.8, 8);
        $cy = $y + $pad + 7;
        $pdf->text($L + $pad, $cy, strtoupper($g('section_header')), 8.5, true, $slate);
        $cy += 8;
        foreach ($itemLines as $ln) { $cy += 19; $pdf->textEnc($L + $pad, $cy, $ln, 15, true, $navy); }
        $cy += 10;
        foreach ($rows as $i => $r) {
            $pdf->line($L + $pad, $cy, $R - $pad, $cy, $line);
            $pdf->text($L + $pad, $cy + 16, $r[0], 10, false, $slate);
            $pdf->textBlock($R - $pad, $cy + 16, $r[1], 10, true, $r[2], $valW, 13, 'R');
            $cy += $rowH[$i];
        }
        $y += $boxH + 14;

        // Two half boxes: guest details | payment summary (label above value)
        $half = ($W - 14) / 2;
        $left = [
            ['Guest Name', $g('customer_name', '-'), $ink],
            ['Email', $g('email', '-'), $ink],
            ['Phone', $g('phone', '-'), $ink],
        ];
        $right = [
            ['Total Amount', 'Rs. ' . $g('total', '0.00'), $green],
            ['Payment Mode', $g('pay_mode', '-'), $ink],
            ['Payment Status', $g('pay_status', '-'), $green],
        ];
        $measure = function (array $items) use ($pdf, $half, $pad) {
            $h = $pad + 18;
            foreach ($items as $it) $h += 12 + count($pdf->wrap($it[1], 10.5, true, $half - 2 * $pad)) * 13 + 7;
            return $h + $pad - 7;
        };
        $hh = max($measure($left), $measure($right));
        foreach ([[$L, 'Guest Details', $left], [$L + $half + 14, 'Payment & Billing Summary', $right]] as [$bx, $btitle, $items]) {
            $pdf->rect($bx, $y, $half, $hh, $soft, $line, 0.8, 8);
            $cy = $y + $pad + 7;
            $pdf->text($bx + $pad, $cy, strtoupper($btitle), 8.5, true, $slate);
            $cy += 11;
            foreach ($items as $it) {
                $cy += 12;
                $pdf->text($bx + $pad, $cy, $it[0], 8.5, false, $slate);
                $cy += 13;
                $used = $pdf->textBlock($bx + $pad, $cy, $it[1], 10.5, true, $it[2], $half - 2 * $pad, 13);
                $cy += $used - 13 + 7;
            }
        }
        $y += $hh + 14;

        // Guidelines box with an orange accent bar
        $bullets = array_values(array_filter(array_map('trim', (array)($d['guidelines'] ?? []))));
        $bLines = [];
        foreach ($bullets as $b) $bLines[] = $pdf->wrap($b, 9.5, false, $W - 2 * $pad - 14);
        $gh = $pad + 18;
        foreach ($bLines as $bl) $gh += count($bl) * 13 + 4;
        $gh += $pad - 4;
        if ($y + $gh > self::PAGE_H - 90) { $pdf->addPage(); $y = 50; }
        $pdf->rect($L, $y, $W, $gh, '#FFF7ED', '#FED7AA', 0.8, 8);
        $pdf->rect($L, $y, 4, $gh, $orange);
        $cy = $y + $pad + 7;
        $pdf->text($L + $pad, $cy, 'IMPORTANT GUIDELINES', 8.5, true, '#EA580C');
        $cy += 6;
        foreach ($bLines as $bl) {
            $cy += 13;
            $pdf->text($L + $pad, $cy, "\u{2022}", 9.5, true, $orange);
            foreach ($bl as $k => $ln) {
                if ($k > 0) $cy += 13;
                $pdf->textEnc($L + $pad + 12, $cy, $ln, 9.5, false, $body);
            }
            $cy += 4;
        }
        $y += $gh + 18;

        // Contact strip
        if ($y > self::PAGE_H - 80) { $pdf->addPage(); $y = 50; }
        $pdf->text($L, $y, 'Need help? Helpline: ' . $g('helpline', '-') . '   |   Email: ' . $g('support_email', 'support@wowgoa.in'), 9.5, true, $ink);
        $y += 14;
        if ($g('portal_url') !== '') {
            $pdf->text($L, $y, 'Track your booking anytime: ' . $g('portal_url'), 9.5, false, $body);
        }

        // Footer (bottom of the last page)
        $fy = self::PAGE_H - 46;
        $pdf->line($L, $fy, $R, $fy, $line, 0.8);
        $pdf->text(self::PAGE_W / 2, $fy + 16, 'Issued on ' . $g('issued_at') . '  |  This is a computer-generated voucher and does not need a signature.', 8, false, '#94A3B8', 'C');
        $pdf->text(self::PAGE_W / 2, $fy + 28, "\u{00A9} " . date('Y') . ' WOW GOA  ' . "\u{2022}" . '  Goa Airport (Dabolim & Mopa)  ' . "\u{2022}" . '  Panaji  ' . "\u{2022}" . '  Calangute', 8, false, '#94A3B8', 'C');

        return $pdf->output();
    }
}
