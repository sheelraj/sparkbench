<?php
/* SparkBop anonymous counts: the half that runs on the web host.

   The app sends one short phrase at a time, such as "visit" or "finish:blink" (see "anonymous counts" in
   js/app.js). This file adds one to that phrase's total for the day and keeps nothing else: no IP address,
   no cookie, no id, no time of day.

     POST count.php            the phrase as the body     adds one
     GET  count.php?key=...                                the totals page (&days=7, &days=all, &format=json)
     php  count.php key        on the host's command line  prints the key for the totals page, making one if needed

   Totals live in count-data/, one file a month. Every file in there starts with a line of PHP that answers
   "not found", so its contents cannot be read by typing its address. */

const SB_TIMEZONE = 'America/Chicago'; // a day in the totals starts at midnight here
const SB_MAX_PHRASES_A_DAY = 500;      // far more than the app can send; it only stops a prankster filling the disk
const SB_GUARD = "<?php http_response_code(404); exit; ?>\n";
const SB_PHRASE = '/^(visit|first|free|win:\d{1,2}|(start|finish|answer):[a-z0-9_]{1,20}|stop:[a-z0-9_]{1,20}:\d{1,2})$/D';

date_default_timezone_set(SB_TIMEZONE);

function sb_dir()
{
    $dir = __DIR__ . '/count-data';
    if (!is_dir($dir)) {
        @mkdir($dir, 0755);
    }
    return $dir;
}

/* What follows the guard line in one of our files: totals as an array, or a key as text. */
function sb_body($text)
{
    return strncmp($text, SB_GUARD, strlen(SB_GUARD)) === 0 ? substr($text, strlen(SB_GUARD)) : '';
}

function sb_add($what)
{
    $file = sb_dir() . '/' . date('Y-m') . '.php';
    $fh = @fopen($file, 'c+');
    if (!$fh) {
        return false;
    }
    flock($fh, LOCK_EX); // two visitors at the same moment take turns
    $text = (string) stream_get_contents($fh);
    $data = json_decode(sb_body($text), true);
    if (!is_array($data)) {
        if ($text !== '') { // a file we cannot read: keep it to one side and do not write over it
            @file_put_contents($file . '.' . time() . '.bad.php', SB_GUARD . $text);
        }
        $data = [];
    }
    $day = date('Y-m-d');
    if (!isset($data[$day]) || !is_array($data[$day])) {
        $data[$day] = [];
    }
    if (isset($data[$day][$what]) || count($data[$day]) < SB_MAX_PHRASES_A_DAY) {
        $data[$day][$what] = (int) ($data[$day][$what] ?? 0) + 1;
        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, SB_GUARD . json_encode($data));
        fflush($fh);
    }
    flock($fh, LOCK_UN);
    fclose($fh);
    return true;
}

function sb_key($make)
{
    $file = sb_dir() . '/key.php';
    $key = is_file($file) ? trim(sb_body((string) file_get_contents($file))) : '';
    if ($key === '' && $make) {
        $key = bin2hex(random_bytes(16));
        file_put_contents($file, SB_GUARD . $key, LOCK_EX);
    }
    return $key;
}

/* Every day's totals from $days ago until today (0 = everything), oldest first: day => [phrase => how many]. */
function sb_days($days)
{
    $from = $days ? date('Y-m-d', strtotime('-' . ($days - 1) . ' days')) : '';
    $all = [];
    foreach (glob(sb_dir() . '/[0-9][0-9][0-9][0-9]-[0-9][0-9].php') ?: [] as $file) {
        $data = json_decode(sb_body((string) file_get_contents($file)), true);
        foreach (is_array($data) ? $data : [] as $day => $counts) {
            if (is_array($counts) && (string) $day >= $from) {
                $all[(string) $day] = array_map('intval', $counts);
            }
        }
    }
    ksort($all);
    return $all;
}

function sb_h($text)
{
    return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
}

function sb_page($days, $key)
{
    $byDay = sb_days($days);
    $sum = [];
    foreach ($byDay as $counts) {
        foreach ($counts as $what => $n) {
            $sum[$what] = ($sum[$what] ?? 0) + $n;
        }
    }
    // gather what belongs to each mission, and the minutes to a first finished mission
    $missions = [];
    $minutes = [];
    foreach ($sum as $what => $n) {
        $bits = explode(':', (string) $what);
        if ($bits[0] === 'win') {
            $minutes[(int) $bits[1]] = $n;
        } elseif (isset($bits[1])) {
            $id = $bits[1];
            if (!isset($missions[$id])) {
                $missions[$id] = ['start' => 0, 'finish' => 0, 'answer' => 0, 'stop' => []];
            }
            if ($bits[0] === 'stop') {
                $missions[$id]['stop'][(int) $bits[2]] = $n;
            } else {
                $missions[$id][$bits[0]] = $n;
            }
        }
    }
    uasort($missions, function ($a, $b) {
        return $b['start'] <=> $a['start'];
    });
    $started = array_sum(array_column($missions, 'start'));
    $finished = array_sum(array_column($missions, 'finish'));
    $visits = $sum['visit'] ?? 0;
    ksort($minutes);
    $learners = array_sum($minutes);
    $median = null;
    $seen = 0;
    foreach ($minutes as $minute => $n) {
        $seen += $n;
        if ($median === null && $seen * 2 >= $learners) {
            $median = $minute;
        }
    }

    if (($_GET['format'] ?? '') === 'json') {
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['days' => $byDay, 'sum' => $sum]);
        return;
    }

    header('Content-Type: text/html; charset=utf-8');
    $link = function ($label, $value) use ($days, $key) {
        $on = (string) ($days ?: 'all') === (string) $value;
        return $on ? '<b>' . $label . '</b>' : '<a href="?key=' . sb_h(rawurlencode($key)) . '&amp;days=' . $value . '">' . $label . '</a>';
    };
    $pct = function ($part, $whole) {
        return $whole ? round(100 * $part / $whole) . '%' : '';
    };
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow">',
        '<meta name="viewport" content="width=device-width,initial-scale=1"><title>SparkBop counts</title><style>',
        'body{font:15px/1.45 system-ui,sans-serif;margin:24px auto;max-width:860px;padding:0 16px;color:#14202b}',
        'h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}p{margin:4px 0;color:#51606e}',
        'table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:5px 10px;border-bottom:1px solid #dde3e8}',
        'th:first-child,td:first-child{text-align:left}th{font-weight:600;color:#51606e;font-size:13px}',
        '.big{display:flex;flex-wrap:wrap;gap:10px}.big div{flex:1 1 130px;background:#f2f5f7;border-radius:10px;padding:10px 12px}',
        '.big b{display:block;font-size:24px}a{color:#0b6bcb}</style></head><body>';
    echo '<h1>SparkBop counts</h1><p>', $link('Last 7 days', 7), ' · ', $link('Last 30 days', 30), ' · ', $link('All time', 'all'),
        '</p><p>These are totals. Nothing here says who anyone is. A day starts at midnight, ', sb_h(SB_TIMEZONE), ' time.</p>';

    echo '<h2>At a glance</h2><div class="big">';
    foreach ([
        ['Visits', $visits],
        ['First-time visits', $sum['first'] ?? 0],
        ['Missions started', $started],
        ['Missions finished', $finished],
        ['Finished per visit', $visits ? number_format($finished / $visits, 2) : '0'],
        ['Opened Free build', $sum['free'] ?? 0],
    ] as $box) {
        echo '<div><b>', sb_h($box[1]), '</b>', sb_h($box[0]), '</div>';
    }
    echo '</div>';

    echo '<h2>Missions</h2>';
    if ($missions) {
        echo '<table><tr><th>Mission</th><th>Started</th><th>Finished</th><th>Finish rate</th><th>Used the answer</th><th>Left most often at</th></tr>';
        foreach ($missions as $id => $m) {
            arsort($m['stop']);
            $step = key($m['stop']);
            echo '<tr><td>', sb_h($id), '</td><td>', $m['start'], '</td><td>', $m['finish'], '</td><td>', $pct($m['finish'], $m['start']),
                '</td><td>', $m['answer'], '</td><td>', $step === null ? '' : 'step ' . ($step + 1) . ' (' . $m['stop'][$step] . ' of ' . array_sum($m['stop']) . ')',
                '</td></tr>';
        }
        echo '</table><p>A mission counts as started once its first step is ticked. Step 1 is plugging in the power.</p>';
    } else {
        echo '<p>No mission has been started in this period.</p>';
    }

    echo '<h2>Minutes to a first finished mission</h2>';
    if ($learners) {
        echo '<p>Median: <b>', $median >= 30 ? '30 or more' : $median, '</b> minutes, from ', $learners, ' first-time ', $learners === 1 ? 'learner' : 'learners',
            ' who finished a mission on their first visit.</p>';
    } else {
        echo '<p>No first-time learner has finished a mission in this period.</p>';
    }

    echo '<h2>Day by day</h2>';
    if ($byDay) {
        echo '<table><tr><th>Day</th><th>Visits</th><th>First-time</th><th>Started</th><th>Finished</th></tr>';
        foreach (array_reverse($byDay, true) as $day => $counts) {
            $s = 0;
            $f = 0;
            foreach ($counts as $what => $n) {
                if (strncmp($what, 'start:', 6) === 0) {
                    $s += $n;
                } elseif (strncmp($what, 'finish:', 7) === 0) {
                    $f += $n;
                }
            }
            echo '<tr><td>', sb_h($day), '</td><td>', $counts['visit'] ?? 0, '</td><td>', $counts['first'] ?? 0, '</td><td>', $s, '</td><td>', $f, '</td></tr>';
        }
        echo '</table>';
    } else {
        echo '<p>Nothing has been counted in this period.</p>';
    }
    echo '</body></html>';
}

/* ---- on the host's command line ---- */
if (PHP_SAPI === 'cli') {
    if (($argv[1] ?? '') !== 'key') {
        fwrite(STDERR, "Usage: php count.php key\n");
        exit(1);
    }
    echo sb_key(true), "\n";
    exit(0);
}

/* ---- on the web ---- */
header('Cache-Control: no-store, max-age=0');
header('X-Robots-Tag: noindex, nofollow');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    header('Content-Type: text/plain; charset=utf-8');
    $sent = (string) file_get_contents('php://input', false, null, 0, 65);
    $what = strlen($sent) > 64 ? '' : trim($sent); // the longest real phrase is half that; anything longer is not ours
    if ($what === 'ping') { // the deploy script asks this to check the counter works; it adds nothing
        $ok = is_writable(sb_dir());
        http_response_code($ok ? 200 : 500);
        echo $ok ? 'ok' : 'cannot write to count-data';
        exit;
    }
    $site = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
    if ($site !== '' && $site !== 'same-origin') { // a browser on some other website
        http_response_code(403);
        exit;
    }
    if (!preg_match(SB_PHRASE, $what)) {
        http_response_code(400);
        exit;
    }
    http_response_code(sb_add($what) ? 204 : 500);
    exit;
}

$key = sb_key(false);
$given = (string) ($_GET['key'] ?? '');
if ($key === '' || !hash_equals($key, $given)) { // no key, or the wrong one: say nothing about what is here
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not found';
    exit;
}
$days = $_GET['days'] ?? '30';
sb_page($days === 'all' ? 0 : ($days === '7' ? 7 : 30), $key);
