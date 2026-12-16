<?php
// backend/deploy_receiver.php
ini_set('display_errors', '0');
error_reporting(0);
ini_set('memory_limit', '512M');
ini_set('max_execution_time', '300');

// Phase 0: the deploy secret is NOT stored in code. It is read from DEPLOY_SECRET in
// backend/.env on the server (not in Git, never shipped in the deploy bundle) and must
// match the GitHub Actions secret DEPLOY_SECRET. Missing or short secret = deploys refused.
require_once __DIR__ . '/config.php';
$SECRET_KEY = (string)($_ENV['DEPLOY_SECRET'] ?? (getenv('DEPLOY_SECRET') ?: ''));

// Header only: a secret in the URL ends up in server access logs.
$providedKey = (string)($_SERVER['HTTP_X_DEPLOY_SECRET'] ?? '');

if (strlen($SECRET_KEY) < 32) {
    error_log('WOWGOA: DEPLOY_SECRET is missing or shorter than 32 characters in backend/.env - deploys are refused.');
    http_response_code(403);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

if ($providedKey === '' || !hash_equals($SECRET_KEY, $providedKey)) {
    http_response_code(403);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $tempZip = tempnam(sys_get_temp_dir(), 'deploy_') . '.zip';
    
    // Support raw binary stream upload (bypasses upload_max_filesize limit)
    $input = fopen('php://input', 'rb');
    $output = fopen($tempZip, 'wb');
    if ($input && $output) {
        stream_copy_to_stream($input, $output);
        fclose($input);
        fclose($output);
    }

    if (!file_exists($tempZip) || filesize($tempZip) < 100) {
        if (isset($_FILES['package']) && $_FILES['package']['error'] === UPLOAD_ERR_OK) {
            move_uploaded_file($_FILES['package']['tmp_name'], $tempZip);
        }
    }

    if (!file_exists($tempZip) || filesize($tempZip) < 100) {
        http_response_code(400);
        echo json_encode(['error' => 'No valid package received or file is empty', 'size' => @filesize($tempZip)]);
        @unlink($tempZip);
        exit;
    }

    $zip = new ZipArchive();
    if ($zip->open($tempZip) === TRUE) {
        $targetDir = dirname(__DIR__); // Root public_html
        $fileCount = $zip->numFiles;
        $extracted = $zip->extractTo($targetDir);
        $zip->close();
        @unlink($tempZip);

        if ($extracted !== true) {
            // Report the failure so GitHub Actions shows a red X instead of a false "success".
            $free = @disk_free_space($targetDir);
            http_response_code(500);
            echo json_encode([
                'error' => 'Files could not be written to the server (disk full, file limit reached or a permission problem). The live site was NOT fully updated.',
                'free_disk_mb' => ($free !== false && $free !== null) ? (int) round($free / 1048576) : null
            ]);
            exit;
        }

        echo json_encode(['success' => true, 'message' => 'Deployment deployed and extracted successfully! (' . $fileCount . ' files)']);
        
        // Execute database migration if script exists
        $migrateScript = __DIR__ . '/migrate_taxi_dispatch_system.php';
        if (file_exists($migrateScript)) {
            try {
                include_once $migrateScript;
            } catch (\Throwable $t) {
                // Non-fatal if already migrated
            }
        }
    } else {
        http_response_code(500);
        echo json_encode(['error' => 'Failed to extract package']);
        @unlink($tempZip);
    }
    exit;
}

echo json_encode(['status' => 'Deploy endpoint is ready']);
