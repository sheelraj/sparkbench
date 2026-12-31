# Sparkbench

A browser app where kids wire up a microcontroller board, program it with drag-and-drop blocks or typed MicroPython, and watch it run. It has two boards: an UNO-style board and an ESP32-S3 with an OLED screen. Nothing to install and no build step: it is plain HTML, CSS and JavaScript.

## What is in it

- **Workbench** – a realistically drawn board on a cutting mat, laid out like an UNO R4 WiFi (USB-C, LED matrix, Wi-Fi module). No logos or brand names are used. Click a leg on a part, then a pin on the board, to run a wire. Click a wire to remove it. Parts can be dragged around. Wires can also run from one part's leg to another's: parts can share a ground or power wire, and a button placed in line with a part works as a switch.
- **Power** – every mission, and the free bench, starts with the board unplugged; powering it is the first step of each mission. Click the computer to plug in the USB-C cable, or the 9V battery to plug into the power jack (or both). The ON light comes on, and Run only works when the board has power. Pulling the last plug stops the program.
- **Expand** – the bench and the block editor each have an Expand button that fills the window; Shrink or Esc goes back. In Free build, the expanded bench shows a parts bar down the left side; drag a part from it onto the mat.
- **Tidy up** – one button moves each part next to the pins it uses, turns it around if that untangles its legs, and switches GND wires to the nearest GND pin, so wires cross as little as possible. Wires that must reach the far edge of the board run around its side.
- **Two boards** – an UNO-style board (R4 WiFi layout) and an ESP32-S3 dev board (DevKitC-1 v1.1 layout) with its real GPIO numbers, two USB-C ports and a built-in RGB light. A Board dropdown in the top bar chooses which one is on the bench. Each board has its own missions and its own Free build bench. Pins the ESP32 keeps for itself are greyed out, and wiring to one is explained.
- **More parts (both boards)** – RGB LED (mix colours with three pins), temperature and humidity sensor (DHT22, with sliders for both readings), motor with driver (spin forward or backward at any speed), joystick (two analog readings and a push button; drag the stick), relay (a switch the board flips, which joins its COM and NO legs) and a 4-digit number display (TM1637). New blocks: spin motor, stop motor, show a number, clear the display, and the values “joystick on”, “temperature” and “humidity”.
- **OLED screen (ESP32)** – a 0.96 inch, 128 x 64, I2C screen (the SSD1306 kind). Blocks write words and values, draw bars, boxes, lines and dots, clear the screen and update it. As on the real thing, nothing appears until the screen is updated. The bench holds up to two screens: the second has its own address (0x3D) and can be chained leg to leg from the first, and each Screen block then asks which screen to draw on.
- **8 parts** – LED (four colours), button, buzzer, knob, light sensor, servo, distance sensor, motion sensor. Sensors have sliders or press-and-hold controls so kids can test their code.
- **Blocks** – loops, if/else, wait, lights, brightness, sound, servo, print and variables. Drag them from the list, or click one to add it at the end. Drag a block out of the program to delete it.
- **Blocks or Python** – tabs on the program area. In Python mode kids type MicroPython in an editor and the blocks rebuild themselves to match. It understands the same vocabulary the blocks have; a line with no matching block, or a mistake such as a missing colon, gets a plain-words message naming the line. “Tidy code” rewrites the code neatly from the blocks.
- **Live MicroPython** – the code for the blocks updates as they change. While the program runs, the current block and its line of code light up together.
- **Bench check** – pressing Run first checks the wiring and explains, in plain words, what is wrong (for example an LED that is in backwards).
- **19 guided missions** – eleven on the UNO-style board (Blink, First wire, Traffic light, Doorbell, Dimmer knob, Night light, Parking sensor, Robot gate, Colour mixer, Thermometer, Cooling fan) and eight on the ESP32-S3 (Meet the ESP32, Pins by number, Hello screen, Counter, Knob meter, Day or night, the advanced Two screens, one chain, and Stick signals). Each step ticks itself off when the wiring, the code, or the behaviour is right. An unticked coding step says what is still missing.
- **Free build** – an open bench with a parts drawer.
- **Undo and Redo** – two buttons in the top bar take back the last change and put it back: a part, a wire, a move, a block, a number typed in a block, typed Python, Tidy, “Show me the answer”, “Start over” and a cleared bench. Each mission, and Free build on each board, keeps its own steps until the page is closed. Ctrl+Z and Ctrl+Y (Cmd on a Mac) do the same.
- **Save & share** – one button, three choices. *Save to a file* downloads the bench and program as a small `.json` file. *Open a file* brings one back. *Copy a link* copies an address that holds the whole project, to send to a friend. A project that is opened always lands in Free build, so a mission in progress is never touched, and the app asks first if it would replace Free build work. See “Projects, files and links” below.
- **Take a tour** – the round **?** button in the top bar walks through each area of the page, one spotlight at a time.
- **Part info** – every part has its own **i** button. It explains what the part does, what each leg is for, and whether it deals in analog or digital signals.
- **Meet the board** – the **Board** button on the bench labels each part of the board; click a number to read about it.

Progress and the free-build bench are saved in the browser (localStorage), per device. To move work to another device, or to hand it to someone, use Save & share.

## Projects, files and links

A project is one bench and its program: the board, the parts and where they sit, the wires, the blocks, any Python that was typed by hand, and which power source is plugged in. It does not hold knob or sensor positions or mission progress, and it holds nothing about the person who made it beyond the words they typed into the program.

**A file** is that project as text (JSON). **A link** is the same text put after the `#` in the address, for example `https://sparkbop.com/#p=eyJzcGFya2Jv...`. Browsers never send that part of an address to a web server, so nothing is uploaded or stored anywhere: the link itself is the project, and anyone who has the link has the project. A mission-sized project makes a link of a few hundred letters. A very large one gets the message “too big for a link” and should be sent as a file.

**Opening one.** Nothing in a file or link is used as it stands. Every part, wire, block and value is checked against what this version knows and built afresh from the pieces that pass; anything else is left out, and the page says so. That is what makes it safe to open a link from a stranger, and it also means a project from a newer SparkBop opens with whatever this one understands. After a link has been opened it is taken out of the address, so reloading the page does not open it again over later work.

The code for all of this is `js/project.js`.

## Try it on your computer

Open `index.html` in a browser. That is all.

## Put it live with GitHub Pages

1. Create a new repository on GitHub (public is simplest).
2. Upload everything in this folder to the repository, keeping the `css` and `js` folders. On the repository page: **Add file → Upload files**, drag the files in, commit.
3. Go to **Settings → Pages**. Under **Build and deployment**, set **Source** to *Deploy from a branch*, choose branch `main` and folder `/ (root)`, then save.
4. After a minute or so the site is live at `https://<your-username>.github.io/<repository-name>/`.

Every later commit to `main` updates the live site.

## Put it live with Cloudflare

Cloudflare can serve the site and keep the anonymous counts, on its free plan. It reads two small files here:

- `wrangler.jsonc` says what to publish: the site's files as they are (there is still no build step), and one small Worker that answers at `/count.php`.
- `.assetsignore` is the list of what counts as the site: `index.html`, `css/` and `js/`. Nothing else in this folder is published. If the site ever needs another top-level file or folder, add it to that list.

To set it up once, in the Cloudflare dashboard: **Workers & Pages → Create application → GitHub**, choose this repository, name the project `sparkbop`, keep the deploy command as `npx wrangler deploy`, and deploy. Then, in the project's **Settings → Builds**, set the branch to `live` and the build command to `node tests/test.js && node tests/worker.test.js`, and turn off builds for other branches.

### Releasing

Work goes into `main`. The public site is the `live` branch, and nothing reaches it by accident:

1. A commit lands on `main`. GitHub runs every test, and GitHub Pages publishes `main` as the preview copy to try out.
2. To release, add an entry to `RELEASES.md` saying what changed for someone using the site, and once GitHub's checks have passed move `live` up to `main`: `git push origin main:live`.
3. Cloudflare sees `live` change, runs the logic tests and the Cloudflare tests once more as its build step, and publishes only if they pass. A minute or two later it is on the project's `workers.dev` address and on any domain attached to it.

To take a release back, move `live` to the commit named in the earlier entry of `RELEASES.md`, or roll back to the earlier version in the Cloudflare dashboard.

The public addresses, `sparkbop.com` and `www.sparkbop.com`, are named in `wrangler.jsonc`. Their domain has to be in the same Cloudflare account, with its nameservers pointing at Cloudflare; Cloudflare then makes the DNS records and the certificates itself. To use another domain, change those two lines.

Two things belong to the Cloudflare account and not to this folder: the database that holds the totals (its id is in `wrangler.jsonc`; an id is an address, not a password), and the key for the totals page (see Counts below).

To try the Cloudflare version on your own computer, `npx wrangler dev` serves the site and the counter with a scratch database.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page layout |
| `css/style.css` | All styling |
| `js/parts.js` | The board registry and the UNO-style board's pins, part sizes and legs, Tidy up |
| `js/art.js` | The drawings: the UNO-style board, every part and the power sources, as SVG |
| `js/esp32.js` | The ESP32-S3 board: pins, which ones are usable, how its code is written, and its drawing |
| `js/oled.js` | The OLED screen: the simulated display, the part and its drawing |
| `js/parts2.js` | More parts: RGB LED, temperature and humidity sensor, motor, joystick, relay, number display |
| `js/font.js` | The screen's 5x7 font (made by `tools/make_font.py` from `tools/font5x7.txt`) |
| `js/blocks.js` | Block definitions and the MicroPython generator |
| `js/sim.js` | Pin states, how parts react, wiring checks, the block runner |
| `js/missions.js` | The guided missions |
| `js/py.js` | Reads typed MicroPython back into blocks, with beginner-friendly error messages |
| `js/project.js` | Projects: writing a bench and program out for a file or a link, reading one back in safely, and the steps behind Undo and Redo |
| `tests/` | Automated tests and the coverage tool (see Tests below) |
| `count.php` | The anonymous counter and its totals page, for a host that runs PHP (see Counts below) |
| `tools/deploy.sh`, `deploy.config` | Uploads a branch to the web host |
| `RELEASES.md` | What is on sparkbop.com: one entry for each release, newest first |
| `wrangler.jsonc`, `.assetsignore` | What Cloudflare publishes: the site's files, and the Worker below (see Put it live with Cloudflare) |
| `cloudflare/worker.mjs`, `cloudflare/counts.mjs` | The anonymous counter and its totals page again, as a Cloudflare Worker (see Counts below) |
| `js/app.js` | The interface: bench, block editor, code view, panels |

### Adding a board

Add an entry to `SB.BOARDS` (see the notes at the top of `js/parts.js`, and `js/esp32.js` for a full example): its box on the mat, its pins, the pins blocks may use, default pins, how a pin is written in code, where the power plugs go, a `draw` function and a `tour`. Missions name their board with `board: 'id'`.

### Adding a mission

Add an object to `SB.MISSIONS` in `js/missions.js`: the parts and where they sit, the correct wiring, a list of steps (each with a `check` function), an `observe` function that watches the running circuit, and a `solution`. Always add it at the **end** of the list, whatever its board: a learner's save remembers a mission by its place in that list, and the app sorts missions by board when it shows them.

### Adding a block

Add an entry to `SB.BLOCKS` in `js/blocks.js`, a `case` for it in `SB.generate` (the MicroPython it makes) and a `case` in `Runner.exec` in `js/sim.js` (what it does in the simulator). To let typed Python turn into the new block, teach `statement` in `js/py.js` to recognise its line. `tests`-style check: generating code from the block and parsing it back should give the same block.

### Adding a part

Add an entry to `SB.PARTS` in `js/parts.js` (size, legs), draw it in `js/art.js`, teach `SB.view` and `SB.benchIssues` in `js/sim.js` about it, and add it to the `DRAWER` list in `js/app.js`.

## Tests

Two suites check the app. Run both before you deploy.

| Command | What it checks | Needs |
|---|---|---|
| `node tests/test.js` | The logic, with no browser: boards, parts, blocks, the MicroPython generator and reader, the simulator, the bench check, every mission, and projects (written out, read back, and tampered with) | Node only |
| `node tests/ui.test.js` | The page itself in a real browser: clicking, dragging, wiring, typing Python, running, sound, saving and reloading, Undo and Redo, and saving, opening and sharing projects. Runs in Chromium (Chrome and Edge); add `--browser=firefox` or `--browser=webkit` (Safari's engine) for the other two | Playwright (see below) |
| `node tests/coverage.js` | How much of `js/` the first suite runs. Add `--detail` to list code that never ran, `--min=100` to fail below 100% | Node only |
| `node tests/count.test.js` | `count.php`: what it accepts, what it refuses, that totals cannot be read without the key, and the sums on the totals page | PHP 7.2 or newer (skipped without it) |
| `node tests/worker.test.js` | The Cloudflare side: the same checks as `count.php` gets, run against the Worker with a real SQLite database in memory; that the two counters follow the same rules; and that Cloudflare is told to publish the site's files and nothing else | Node 22.13 or newer (skipped on an older one) |
| `node tests/ui.test.js --coverage` | The same for the browser suite. `--min=100` fails if `js/app.js` is not fully covered; `--only=wire` runs just the tests with "wire" in their name | Playwright |

To set up the browser suite once:

```
npm install
npx playwright install chromium firefox webkit
```

Leave out `firefox webkit` if you only want the default run.

WebKit is the engine inside Safari. These tests run it on Linux, which catches most Safari problems, but it is not Safari on an iPad or a Mac, and nothing here tests touch yet.

`npm test` runs the first suite, `npm run test:all` runs them all, and `npm run coverage` runs the first two with the 100% check. `npm run test:browsers` runs the browser suite in all three engines. GitHub runs all of it, in all three browsers, and both sets of counter tests, on every push to `main` (`.github/workflows/test.yml`). A push to a branch named `ci/...` runs the same checks without touching `main`, which is how to try a risky change first. And `tools/deploy.sh` runs `tests/test.js` before it uploads anything.

Coverage is counted per character of code, so an `if` or `?:` branch that never ran counts even when the rest of its line did. Nine lines in `js/app.js` are marked `// untestable: reason` and left out: they are safety nets that cannot be reached without breaking the app on purpose. The coverage report says how many lines it skipped.

When you add a block, part, board or mission, most of the first suite picks it up by itself (it loops over everything in `SB.BLOCKS`, `SB.PARTS`, `SB.BOARDS` and `SB.MISSIONS`). Add a case of your own for anything new the part does on the bench, and run the coverage commands to see what your change left untested.

## Counts

SparkBop counts a few things so we can see where learners get stuck. It does not know who anyone is.

**What the app sends.** One short phrase at a time, and nothing else:

| Phrase | When |
| --- | --- |
| `visit` | The page is opened |
| `first` | The page is opened in a browser that has no SparkBop save yet |
| `free` | Free build is shown (once each time the page is opened) |
| `start:<mission>` | The first step of a mission is ticked (once for each browser) |
| `answer:<mission>` | "Show me the answer" is used (once for each browser) |
| `finish:<mission>` | A mission is completed for the first time |
| `win:<minutes>` | A first-time visitor finishes their first mission: minutes since the page opened, 1 to 30 (30 means 30 or more) |
| `stop:<mission>:<step>` | The page is closed on a mission that was started and not finished: the first unticked step, counting from 0 |

**What is never sent or kept.** No name, no id, no cookie, nothing a learner types or builds. The host adds one to a total for that phrase and that day, and stores only the date, the phrase and the number. It does not record IP addresses (the hosting company's own server logs are separate and outside this code). To avoid counting the same thing twice, the app keeps a note of what it has already reported in the browser's own storage; that note is never sent.

**Seeing it for yourself.** Add `?counts` to the address and a small box lists every phrase as it is sent. `?counts=off` stops that browser being counted from then on, which is worth doing once on your own computers so your testing does not swell the numbers. `?counts=on` turns it back.

**Where the totals go.** There are two counters that do the same job, one for each kind of host. `count.php` runs on a web host with PHP. It keeps the totals in a `count-data/` folder beside it, one file a month, and each file begins with a line that makes the host answer "not found" if anyone asks for it directly. The totals page is `count.php?key=<key>`; add `&days=7`, `&days=all` or `&format=json`. The key is made on the host the first time you deploy, and `tools/deploy.sh` prints the full address at the end of every deploy. Days start at midnight US Central time; change `SB_TIMEZONE` at the top of `count.php` for another zone.

**On Cloudflare** the same job is done by a small Worker, `cloudflare/counts.mjs`, at the same address, so the app does not change. The totals live in a Cloudflare database (D1), one row for each day and phrase, and Cloudflare's request logs are switched off for the Worker so that no time or place is kept for a count. The totals page is the same page, at `count.php?key=<key>`. The key is a secret you choose yourself: in the Cloudflare dashboard open the `sparkbop` Worker, then **Settings → Variables and Secrets → Add**, type **Secret**, name `TOTALS_KEY`, and a value of at least 16 letters and digits (`openssl rand -hex 16` makes a good one). Until that is set, the totals page answers "Not found". The two counters are kept to the same rules by `tests/worker.test.js`.

On a host with neither, such as GitHub Pages, the app still sends its phrases and nothing receives them. Everything else works the same, and `?counts` still shows what would have been counted.

## Using the code on a real board

### ESP32-S3

- MicroPython runs on the ESP32-S3 as standard, so the generated code works as written.
- The screen needs the `ssd1306` driver on the board. With `mpremote` that is `mpremote mip install ssd1306`.
- The generated code talks to the screen on SDA = GPIO8 and SCL = GPIO9.
- The built-in RGB light is on GPIO38 on a DevKitC-1 v1.1 and GPIO48 on a v1.0. The generated code uses 38; change that one number for an older board.
- An ESP32 pin must not be given more than 3.3 volts. Power knobs and light sensors from 3V3. A standard HC-SR04 distance sensor sends 5 volts back on ECHO, so use the 3.3 volt version (HC-SR04P) or a level shifter.
- Only GPIO1 to GPIO10 are offered as analog pins, because the others stop reading while Wi-Fi is on.

### UNO-style board


The simulator is not an emulator. It runs the blocks directly and shows the matching MicroPython, so timing and electrical details are simplified.

- The classic **Arduino UNO R3 cannot run MicroPython** (its chip is too small). Boards that can include the Arduino Nano ESP32, Arduino Nano RP2040 Connect and Raspberry Pi Pico. MicroPython on the UNO R4 exists but is not officially supported by Arduino.
- Pin names differ between boards. The generated code uses names like `Pin("D8")` and `Pin("A0")`. On some boards you will need numbers instead, for example `Pin(8)`.
- Real LEDs need a resistor (about 220 Ω) in series. The LEDs here behave as if one is built in.
- On a real board, parts that share 5V or GND are joined through a breadboard. Here several wires can go to the same pin.

## Ideas for later

- A breadboard and resistors
- More ESP32 projects: Wi-Fi, a web page that controls the board, the screen on the UNO-style board
- Number display on real hardware: `tm1637` is not built into MicroPython. Copy a `tm1637.py` driver file onto the board first (the same goes for `ssd1306.py` for the OLED).
- Motors on real hardware: power the driver from its own battery pack, not the board's 5V pin, and join the grounds.
- Two OLED screens on real hardware: both modules ship set to address 0x3C. The second one must be switched to 0x3D, usually by moving a small solder jumper on its back, or the two will answer at once.
- More parts: RGB LED, LCD or OLED screen, DC motor, temperature sensor
- Python beyond the block vocabulary: sums, `and`/`or`, `elif`, your own functions
- Saving and sharing projects as a link or file
- A teacher view of mission progress
