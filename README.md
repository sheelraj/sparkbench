# Sparkbench

A browser app where kids wire up an Arduino-style board, program it with drag-and-drop blocks, and read the MicroPython those blocks produce. Nothing to install and no build step: it is plain HTML, CSS and JavaScript.

## What is in it

- **Workbench** – a realistically drawn board on a cutting mat, laid out like an UNO R4 WiFi (USB-C, LED matrix, Wi-Fi module). No logos or brand names are used. Click a leg on a part, then a pin on the board, to run a wire. Click a wire to remove it. Parts can be dragged around.
- **Power** – every mission, and the free bench, starts with the board unplugged; powering it is the first step of each mission. Click the computer to plug in the USB-C cable, or the 9V battery to plug into the power jack (or both). The ON light comes on, and Run only works when the board has power. Pulling the last plug stops the program.
- **Expand** – the bench and the block editor each have an Expand button that fills the window; Shrink or Esc goes back. In Free build, the expanded bench shows a parts bar down the left side; drag a part from it onto the mat.
- **Tidy up** – one button moves each part next to the pins it uses, turns it around if that untangles its legs, and switches GND wires to the nearest GND pin, so wires cross as little as possible. Wires that must reach the far edge of the board run around its side.
- **8 parts** – LED (four colours), button, buzzer, knob, light sensor, servo, distance sensor, motion sensor. Sensors have sliders or press-and-hold controls so kids can test their code.
- **Blocks** – loops, if/else, wait, lights, brightness, sound, servo, print and variables. Drag them from the list, or click one to add it at the end. Drag a block out of the program to delete it.
- **Blocks or Python** – a switch in the top bar. In Python mode kids type MicroPython in an editor and the blocks rebuild themselves to match. It understands the same vocabulary the blocks have; a line with no matching block, or a mistake such as a missing colon, gets a plain-words message naming the line. “Tidy code” rewrites the code neatly from the blocks.
- **Live MicroPython** – the code for the blocks updates as they change. While the program runs, the current block and its line of code light up together.
- **Bench check** – pressing Run first checks the wiring and explains, in plain words, what is wrong (for example an LED that is in backwards).
- **8 guided missions** – Blink, First wire, Traffic light, Doorbell, Dimmer knob, Night light, Parking sensor, Robot gate. Each step ticks itself off when the wiring, the code, or the behaviour is right. An unticked coding step says what is still missing.
- **Free build** – an open bench with a parts drawer.
- **Take a tour** – the button in the top bar walks through each area of the page, one spotlight at a time.
- **Part info** – every part has its own **i** button. It explains what the part does, what each leg is for, and whether it deals in analog or digital signals.
- **Meet the board** – the round **i** button on the bench labels each part of the board; click a number to read about it.

Progress and the free-build bench are saved in the browser (localStorage), per device.

## Try it on your computer

Open `index.html` in a browser. That is all.

## Put it live with GitHub Pages

1. Create a new repository on GitHub (public is simplest).
2. Upload everything in this folder to the repository, keeping the `css` and `js` folders. On the repository page: **Add file → Upload files**, drag the files in, commit.
3. Go to **Settings → Pages**. Under **Build and deployment**, set **Source** to *Deploy from a branch*, choose branch `main` and folder `/ (root)`, then save.
4. After a minute or so the site is live at `https://<your-username>.github.io/<repository-name>/`.

Every later commit to `main` updates the live site.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page layout |
| `css/style.css` | All styling |
| `js/parts.js` | Board geometry, pin positions, part sizes and legs, Tidy up |
| `js/art.js` | The drawings: the board and every part, as SVG |
| `js/blocks.js` | Block definitions and the MicroPython generator |
| `js/sim.js` | Pin states, how parts react, wiring checks, the block runner |
| `js/missions.js` | The guided missions |
| `js/py.js` | Reads typed MicroPython back into blocks, with beginner-friendly error messages |
| `js/app.js` | The interface: bench, block editor, code view, panels |

### Adding a mission

Add an object to `SB.MISSIONS` in `js/missions.js`: the parts and where they sit, the correct wiring, a list of steps (each with a `check` function), an `observe` function that watches the running circuit, and a `solution`.

### Adding a block

Add an entry to `SB.BLOCKS` in `js/blocks.js`, a `case` for it in `SB.generate` (the MicroPython it makes) and a `case` in `Runner.exec` in `js/sim.js` (what it does in the simulator). To let typed Python turn into the new block, teach `statement` in `js/py.js` to recognise its line. `tests`-style check: generating code from the block and parsing it back should give the same block.

### Adding a part

Add an entry to `SB.PARTS` in `js/parts.js` (size, legs), draw it in `js/art.js`, teach `SB.view` and `SB.benchIssues` in `js/sim.js` about it, and add it to the `DRAWER` list in `js/app.js`.

## Using the code on a real board

The simulator is not an emulator. It runs the blocks directly and shows the matching MicroPython, so timing and electrical details are simplified.

- The classic **Arduino UNO R3 cannot run MicroPython** (its chip is too small). Boards that can include the Arduino Nano ESP32, Arduino Nano RP2040 Connect and Raspberry Pi Pico. MicroPython on the UNO R4 exists but is not officially supported by Arduino.
- Pin names differ between boards. The generated code uses names like `Pin("D8")` and `Pin("A0")`. On some boards you will need numbers instead, for example `Pin(8)`.
- Real LEDs need a resistor (about 220 Ω) in series. The LEDs here behave as if one is built in.
- On a real board, parts that share 5V or GND are joined through a breadboard. Here several wires can go to the same pin.

## Ideas for later

- A breadboard and resistors
- More parts: RGB LED, LCD or OLED screen, DC motor, temperature sensor
- Python beyond the block vocabulary: sums, `and`/`or`, `elif`, your own functions
- Saving and sharing projects as a link or file
- A teacher view of mission progress
