<?php
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

// Handle preflight requests
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit(0);
}

$file = __DIR__ . '/data.json';

// Default fallback data structure
$default_data = [
    'latest' => [
        'text' => 'Welcome to Liquid Glass. Paste your text here to instantly sync it across all your devices.',
        'time' => date('c')
    ],
    'history' => []
];

// If file doesn't exist, return default data
if (!file_exists($file)) {
    echo json_encode($default_data, JSON_UNESCAPED_UNICODE);
    exit;
}

$fp = fopen($file, 'r');
if (!$fp) {
    echo json_encode($default_data, JSON_UNESCAPED_UNICODE);
    exit;
}

// Acquire shared lock (LOCK_SH) for safe concurrent reading
if (flock($fp, LOCK_SH)) {
    $size = filesize($file);
    $data = null;
    if ($size > 0) {
        // Read file contents
        $content = fread($fp, $size);
        $data = json_decode($content, true);
    }

    flock($fp, LOCK_UN);
    fclose($fp);

    // Validate decoded structure, return fallback if invalid
    if ($data && isset($data['latest']) && isset($data['history'])) {
        echo json_encode($data, JSON_UNESCAPED_UNICODE);
    } else {
        echo json_encode($default_data, JSON_UNESCAPED_UNICODE);
    }
} else {
    fclose($fp);
    echo json_encode($default_data, JSON_UNESCAPED_UNICODE);
}
?>
