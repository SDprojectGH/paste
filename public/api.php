<?php
// Unified Clipboard API (POST-only writes, GET read-only)
// - GET  /api.php  -> fetch current clipboard & history (add ?format=text for plain text)
// - POST /api.php  -> replace clipboard text (supports large/multiline JSON from iOS Shortcuts,
//                     raw JSON objects/arrays, plain text, form-urlencoded, multipart, or ?text=...)
//                     or manage history (action: clear_history | delete_item)

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Accept');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('X-Content-Type-Options: nosniff');

const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_HISTORY_ITEMS = 30;
const DEFAULT_TEXT = 'Welcome to Liquid Glass. Paste your text here to instantly sync it across all your devices.';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

if ($method === 'OPTIONS') {
    http_response_code(200);
    exit(0);
}

$format = strtolower((string)($_GET['format'] ?? ''));
$rawFlag = $_GET['raw'] ?? null;
$acceptHeader = strtolower((string)($_SERVER['HTTP_ACCEPT'] ?? ''));
$wantsPlainText =
    $format === 'text' ||
    $format === 'txt' ||
    $format === 'plain' ||
    $rawFlag === '1' ||
    $rawFlag === 'true' ||
    (strpos($acceptHeader, 'text/plain') !== false && strpos($acceptHeader, 'application/json') === false);

function send_json($payload, $status = 200) {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function send_text($text, $status = 200) {
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    echo $text;
    exit;
}

function get_default_data() {
    return [
        'latest' => [
            'text' => DEFAULT_TEXT,
            'time' => date('c')
        ],
        'history' => []
    ];
}

function is_valid_data($data) {
    return is_array($data)
        && isset($data['latest'])
        && is_array($data['latest'])
        && isset($data['latest']['text'])
        && is_string($data['latest']['text'])
        && isset($data['history'])
        && is_array($data['history']);
}

function read_data_from_handle($fp, $file) {
    clearstatcache(true, $file);
    $size = filesize($file);
    if ($size !== false && $size > 0) {
        rewind($fp);
        $content = fread($fp, $size);
        if ($content !== false) {
            $data = json_decode($content, true);
            if (json_last_error() === JSON_ERROR_NONE && is_valid_data($data)) {
                return $data;
            }
        }
    }
    return get_default_data();
}

function write_data_to_handle($fp, $data) {
    $encoded = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($encoded === false) {
        return false;
    }
    if (!ftruncate($fp, 0)) {
        return false;
    }
    rewind($fp);
    $written = fwrite($fp, $encoded);
    fflush($fp);
    return $written !== false && $written === strlen($encoded);
}

// Strip UTF-8 BOM if present
function strip_utf8_bom($str) {
    if (substr($str, 0, 3) === "\xEF\xBB\xBF") {
        return substr($str, 3);
    }
    return $str;
}

// Safely escape raw control characters (\n, \r, \t, etc.) inside JSON string literals
// so long/multiline JSON built manually in iOS Shortcuts parses reliably.
function escape_control_chars_in_json_strings($raw) {
    $len = strlen($raw);
    $out = '';
    $inString = false;
    $escaped = false;

    for ($i = 0; $i < $len; $i++) {
        $ch = $raw[$i];
        $ord = ord($ch);

        if ($inString) {
            if ($escaped) {
                $out .= $ch;
                $escaped = false;
                continue;
            }
            if ($ch === '\\') {
                $out .= $ch;
                $escaped = true;
                continue;
            }
            if ($ch === '"') {
                $out .= $ch;
                $inString = false;
                continue;
            }
            if ($ord === 0x0A) { // \n
                $out .= '\\n';
                continue;
            }
            if ($ord === 0x0D) { // \r
                $out .= '\\r';
                continue;
            }
            if ($ord === 0x09) { // \t
                $out .= '\\t';
                continue;
            }
            if ($ord < 0x20) {
                $out .= sprintf('\\u%04x', $ord);
                continue;
            }
            $out .= $ch;
        } else {
            if ($ch === '"') {
                $inString = true;
            }
            $out .= $ch;
        }
    }

    return $out;
}

// Parse JSON strictly first, then retry after escaping unescaped control chars inside strings
function decode_json_relaxed($raw) {
    $clean = strip_utf8_bom($raw);
    $decoded = json_decode($clean, true);
    if (json_last_error() === JSON_ERROR_NONE) {
        return [true, $decoded];
    }
    $repaired = escape_control_chars_in_json_strings($clean);
    $decoded = json_decode($repaired, true);
    if (json_last_error() === JSON_ERROR_NONE) {
        return [true, $decoded];
    }
    return [false, null];
}

function is_json_container_start($raw) {
    $trimmed = ltrim(strip_utf8_bom($raw));
    if ($trimmed === '') {
        return false;
    }
    $first = $trimmed[0];
    return $first === '{' || $first === '[';
}

function is_assoc_array($arr) {
    if (!is_array($arr) || empty($arr)) {
        return false;
    }
    return array_keys($arr) !== range(0, count($arr) - 1);
}

// Extract action/text/time from a decoded JSON payload
function extract_from_json($decoded) {
    if (is_array($decoded)) {
        // Empty JSON object or array
        if (empty($decoded)) {
            return [null, null, null];
        }

        if (is_assoc_array($decoded)) {
            $hasAction = array_key_exists('action', $decoded);
            $hasText = array_key_exists('text', $decoded);
            $action = $hasAction ? $decoded['action'] : null;
            $targetTime = array_key_exists('time', $decoded) ? $decoded['time'] : null;

            if ($hasText || $hasAction) {
                $rawText = $hasText ? $decoded['text'] : null;
                // Allow nested JSON object/array inside "text" (e.g. from iOS Shortcuts Dictionary)
                if (is_array($rawText)) {
                    $rawText = json_encode($rawText, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
                }
                return [$action, $rawText, $targetTime];
            }

            // Valid arbitrary JSON object (no "text" or "action" keys): store pretty-printed JSON
            $pretty = json_encode($decoded, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
            return [null, $pretty, null];
        }

        // Valid JSON array: store pretty-printed JSON
        $pretty = json_encode($decoded, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        return [null, $pretty, null];
    }

    if (is_string($decoded)) {
        return [null, $decoded, null];
    }

    return [null, null, null];
}

function normalize_newlines($text) {
    return str_replace(["\r\n", "\r"], "\n", $text);
}

function handle_mutation($file, $action, $text, $targetTime, $wantsPlainText) {
    if ($action !== null && !is_string($action)) {
        send_json(['success' => false, 'error' => 'Invalid action parameter.'], 400);
    }

    $fp = @fopen($file, 'c+');
    if (!$fp) {
        send_json(['success' => false, 'error' => 'Failed to open data.json for writing. Check folder permissions.'], 500);
    }

    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        send_json(['success' => false, 'error' => 'Could not acquire lock on data storage. Please try again.'], 500);
    }

    $data = read_data_from_handle($fp, $file);

    // Clear history
    if ($action === 'clear_history') {
        $data['history'] = [];
        if (!write_data_to_handle($fp, $data)) {
            flock($fp, LOCK_UN);
            fclose($fp);
            send_json(['success' => false, 'error' => 'Failed to update data storage.'], 500);
        }
        flock($fp, LOCK_UN);
        fclose($fp);

        send_json([
            'success' => true,
            'message' => 'History cleared successfully.',
            'latest' => $data['latest'],
            'history' => []
        ], 200);
    }

    // Delete single history item
    if ($action === 'delete_item') {
        if (!is_string($targetTime) || trim($targetTime) === '') {
            flock($fp, LOCK_UN);
            fclose($fp);
            send_json(['success' => false, 'error' => 'Target item timestamp is missing.'], 400);
        }

        $data['history'] = array_values(array_filter($data['history'], function ($item) use ($targetTime) {
            return isset($item['time']) && $item['time'] !== $targetTime;
        }));

        if (!write_data_to_handle($fp, $data)) {
            flock($fp, LOCK_UN);
            fclose($fp);
            send_json(['success' => false, 'error' => 'Failed to update data storage.'], 500);
        }
        flock($fp, LOCK_UN);
        fclose($fp);

        send_json([
            'success' => true,
            'message' => 'Item deleted from history.',
            'latest' => $data['latest'],
            'history' => $data['history']
        ], 200);
    }

    if ($action !== null && $action !== 'save') {
        flock($fp, LOCK_UN);
        fclose($fp);
        send_json(['success' => false, 'error' => 'Unsupported action.'], 400);
    }

    // Default paste/replace action: validate text
    if ($text === null) {
        flock($fp, LOCK_UN);
        fclose($fp);
        send_json(['success' => false, 'error' => 'No text content provided.'], 400);
    }

    if (!is_string($text)) {
        flock($fp, LOCK_UN);
        fclose($fp);
        send_json(['success' => false, 'error' => 'Text content must be a string.'], 400);
    }

    if (strlen($text) > MAX_BODY_BYTES) {
        flock($fp, LOCK_UN);
        fclose($fp);
        send_json(['success' => false, 'error' => 'Payload too large (max 10MB).'], 413);
    }

    $text = trim(normalize_newlines($text));
    if ($text === '') {
        flock($fp, LOCK_UN);
        fclose($fp);
        send_json(['success' => false, 'error' => 'Text content cannot be empty.'], 400);
    }

    // Duplicate check
    if ($data['latest']['text'] === $text) {
        flock($fp, LOCK_UN);
        fclose($fp);

        if ($wantsPlainText) {
            send_text($data['latest']['text'], 200);
        }
        send_json([
            'success' => true,
            'message' => 'Text is identical to the current clipboard. No update needed.',
            'latest' => $data['latest'],
            'history' => $data['history']
        ], 200);
    }

    // Push previous latest into history
    if (!empty($data['latest']['text'])) {
        $pushToHistory = empty($data['history']) || ($data['history'][0]['text'] ?? null) !== $data['latest']['text'];
        if ($pushToHistory) {
            array_unshift($data['history'], $data['latest']);
            if (count($data['history']) > MAX_HISTORY_ITEMS) {
                $data['history'] = array_slice($data['history'], 0, MAX_HISTORY_ITEMS);
            }
        }
    }

    $data['latest'] = [
        'text' => $text,
        'time' => date('c')
    ];

    if (!write_data_to_handle($fp, $data)) {
        flock($fp, LOCK_UN);
        fclose($fp);
        send_json(['success' => false, 'error' => 'Failed to write to data.json.'], 500);
    }

    flock($fp, LOCK_UN);
    fclose($fp);

    if ($wantsPlainText) {
        send_text($data['latest']['text'], 200);
    }

    send_json([
        'success' => true,
        'latest' => $data['latest'],
        'history' => $data['history']
    ], 200);
}

$file = __DIR__ . '/data.json';

// GET is strictly read-only; reject attempts to send text via GET
if ($method === 'GET' && array_key_exists('text', $_GET)) {
    send_json(['success' => false, 'error' => 'Method not allowed. Use POST to send or replace text.'], 405);
}

if ($method === 'GET' || $method === 'HEAD') {
    $data = get_default_data();

    if (file_exists($file)) {
        $fp = @fopen($file, 'r');
        if ($fp) {
            if (flock($fp, LOCK_SH)) {
                $data = read_data_from_handle($fp, $file);
                flock($fp, LOCK_UN);
            }
            fclose($fp);
        }
    }

    if ($wantsPlainText) {
        send_text($data['latest']['text'], 200);
    }

    send_json([
        'success' => true,
        'latest' => $data['latest'],
        'history' => $data['history']
    ], 200);
}

// POST: Save text or manage history
if ($method === 'POST') {
    $contentLength = isset($_SERVER['CONTENT_LENGTH']) ? (int)$_SERVER['CONTENT_LENGTH'] : 0;
    if ($contentLength > MAX_BODY_BYTES) {
        send_json(['success' => false, 'error' => 'Payload too large (max 10MB).'], 413);
    }

    $rawBody = file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1);
    if ($rawBody === false) {
        send_json(['success' => false, 'error' => 'Failed to read request body.'], 400);
    }
    if (strlen($rawBody) > MAX_BODY_BYTES) {
        send_json(['success' => false, 'error' => 'Payload too large (max 10MB).'], 413);
    }

    $contentType = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
    $action = null;
    $text = null;
    $targetTime = null;

    if (strpos($contentType, 'application/json') !== false) {
        list($ok, $decoded) = decode_json_relaxed($rawBody);
        if (!$ok || !is_array($decoded)) {
            send_json(['success' => false, 'error' => 'Invalid JSON payload.'], 400);
        }
        list($action, $text, $targetTime) = extract_from_json($decoded);
    } elseif (strpos($contentType, 'text/plain') !== false) {
        $text = strip_utf8_bom($rawBody);
    } elseif (
        strpos($contentType, 'application/x-www-form-urlencoded') !== false ||
        strpos($contentType, 'multipart/form-data') !== false
    ) {
        if (array_key_exists('text', $_POST) || array_key_exists('action', $_POST)) {
            $action = $_POST['action'] ?? null;
            $text = array_key_exists('text', $_POST) ? $_POST['text'] : null;
            $targetTime = $_POST['time'] ?? null;
        } else {
            $parsed = [];
            parse_str($rawBody, $parsed);
            if (array_key_exists('text', $parsed) || array_key_exists('action', $parsed)) {
                $action = $parsed['action'] ?? null;
                $text = array_key_exists('text', $parsed) ? $parsed['text'] : null;
                $targetTime = $parsed['time'] ?? null;
            } elseif (is_json_container_start($rawBody)) {
                list($ok, $decoded) = decode_json_relaxed($rawBody);
                if ($ok && is_array($decoded)) {
                    list($action, $text, $targetTime) = extract_from_json($decoded);
                } elseif ($rawBody !== '') {
                    $text = strip_utf8_bom($rawBody);
                }
            } elseif ($rawBody !== '') {
                $text = strip_utf8_bom($rawBody);
            }
        }
    } else {
        // Fallback when Content-Type is omitted or application/octet-stream (common in iOS Shortcuts File body)
        if (is_json_container_start($rawBody)) {
            list($ok, $decoded) = decode_json_relaxed($rawBody);
            if ($ok && is_array($decoded)) {
                list($action, $text, $targetTime) = extract_from_json($decoded);
            } elseif ($rawBody !== '') {
                $text = strip_utf8_bom($rawBody);
            }
        } elseif (!empty($_POST) && (array_key_exists('text', $_POST) || array_key_exists('action', $_POST))) {
            $action = $_POST['action'] ?? null;
            $text = array_key_exists('text', $_POST) ? $_POST['text'] : null;
            $targetTime = $_POST['time'] ?? null;
        } elseif ($rawBody !== '') {
            $text = strip_utf8_bom($rawBody);
        }
    }

    // Fallback to ?text= query parameter if no body text/action was provided
    if ($action === null && $text === null && array_key_exists('text', $_GET)) {
        $text = $_GET['text'];
    }

    handle_mutation($file, $action, $text, $targetTime, $wantsPlainText);
}

send_json(['success' => false, 'error' => 'Method not allowed. Use GET to fetch or POST to send text.'], 405);
?>
