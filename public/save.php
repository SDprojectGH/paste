<?php
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

// Handle preflight requests
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit(0);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    echo json_encode(['success' => false, 'error' => 'Method not allowed. Only POST is supported.']);
    exit;
}

// Read JSON input
$input = json_decode(file_get_contents('php://input'), true);
$action = isset($input['action']) ? $input['action'] : null;

$file = __DIR__ . '/data.json';

// Open file for reading and writing, creating it if it doesn't exist
$fp = fopen($file, 'c+');
if (!$fp) {
    echo json_encode(['success' => false, 'error' => 'Failed to open data storage.']);
    exit;
}

// Helper to safely read current JSON data
function read_current_data($fp, $file) {
    $size = filesize($file);
    if ($size > 0) {
        rewind($fp);
        $content = fread($fp, $size);
        $data = json_decode($content, true);
        if (json_last_error() === JSON_ERROR_NONE && isset($data['latest']) && isset($data['history'])) {
            return $data;
        }
    }
    return [
        'latest' => [
            'text' => 'Welcome to Liquid Glass. Paste your text here to instantly sync it across all your devices.',
            'time' => date('c')
        ],
        'history' => []
    ];
}

if (flock($fp, LOCK_EX)) {
    $data = read_current_data($fp, $file);

    // Handle Clear History Action
    if ($action === 'clear_history') {
        $data['history'] = [];

        ftruncate($fp, 0);
        rewind($fp);
        fwrite($fp, json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
        fflush($fp);
        flock($fp, LOCK_UN);
        fclose($fp);

        echo json_encode(['success' => true, 'message' => 'History cleared successfully.', 'latest' => $data['latest'], 'history' => []], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // Handle Delete Individual History Item
    if ($action === 'delete_item') {
        $target_time = isset($input['time']) ? $input['time'] : null;
        if (!$target_time) {
            flock($fp, LOCK_UN);
            fclose($fp);
            echo json_encode(['success' => false, 'error' => 'Target item timestamp is missing.']);
            exit;
        }

        $data['history'] = array_values(array_filter($data['history'], function($item) use ($target_time) {
            return $item['time'] !== $target_time;
        }));

        ftruncate($fp, 0);
        rewind($fp);
        fwrite($fp, json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
        fflush($fp);
        flock($fp, LOCK_UN);
        fclose($fp);

        echo json_encode([
            'success' => true,
            'message' => 'Item deleted from history.',
            'latest' => $data['latest'],
            'history' => $data['history']
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // Default Paste Action: Save Text
    $text = isset($input['text']) ? $input['text'] : (isset($_POST['text']) ? $_POST['text'] : null);

    if ($text === null) {
        flock($fp, LOCK_UN);
        fclose($fp);
        echo json_encode(['success' => false, 'error' => 'No text content provided.']);
        exit;
    }

    $text = trim($text);
    if ($text === '') {
        flock($fp, LOCK_UN);
        fclose($fp);
        echo json_encode(['success' => false, 'error' => 'Text content cannot be empty.']);
        exit;
    }

    // Prevent duplicate saves (if text is identical to current latest)
    if ($data['latest']['text'] === $text) {
        flock($fp, LOCK_UN);
        fclose($fp);
        echo json_encode([
            'success' => true,
            'message' => 'Text is identical to the current clipboard. No update needed.',
            'latest' => $data['latest'],
            'history' => $data['history']
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // Archive the current latest to history
    if (!empty($data['latest']['text'])) {
        $push_to_history = true;
        if (!empty($data['history']) && $data['history'][0]['text'] === $data['latest']['text']) {
            $push_to_history = false;
        }

        if ($push_to_history) {
            array_unshift($data['history'], $data['latest']);
            if (count($data['history']) > 30) {
                array_pop($data['history']);
            }
        }
    }

    // Set new latest text
    $data['latest'] = [
        'text' => $text,
        'time' => date('c')
    ];

    // Write updated structure back
    ftruncate($fp, 0);
    rewind($fp);
    fwrite($fp, json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
    fflush($fp);

    flock($fp, LOCK_UN);
    fclose($fp);

    echo json_encode([
        'success' => true,
        'latest' => $data['latest'],
        'history' => $data['history']
    ], JSON_UNESCAPED_UNICODE);
} else {
    fclose($fp);
    echo json_encode(['success' => false, 'error' => 'Could not acquire lock on data storage. Please try again.']);
}
?>
