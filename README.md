# Bounce Brawl

A neon arcade Pong-style brawler for up to 4 players. Each player guards one side of a square arena.
Let the ball past your paddle and you lose a life; the last player standing wins.
Play on one PC (shared keyboard, mouse or touchscreen, with CPU opponents) or over LAN with friends on their own computers.

## Play on one PC

Double-click `index.html` (Chrome, Edge, Brave or Firefox).

| Seat   | Keys    |
|--------|---------|
| Bottom | `A` `D` |
| Top    | `←` `→` |
| Left   | `R` `F` |
| Right  | `O` `L` |

Mouse/touch: press and drag on your side of the arena. `Esc`/`P` pauses, `M` turns music on or off.

> Some cheap keyboards can't register many keys at once ("ghosting"). If a key stops responding
> when several people press at the same time, try mouse/touch for one of the players.

## Play over LAN

1. On the host PC, double-click `start-server.bat`. It needs [Python 3](https://www.python.org/downloads/), with no extra packages.
   The window shows an address like `http://192.168.1.23:8080`.
2. In the browser that opens on the host PC, click **Host LAN game**.
3. Friends on the same Wi-Fi or network open that address in any browser and click **Join LAN game**.
4. The host picks seats (friends automatically take a free or CPU seat) and starts the match.

Friends steer with `←` `→` / `A` `D` or the mouse, and always see their own paddle at the bottom of their screen.
If Windows asks about the firewall the first time, allow access on **Private networks**.
To use another port: `python server.py 9000`.

## Modes

- **Classic**: one ball, lives, last one standing.
- **Two-Ball**: two balls in play at all times.
- **Sudden Death**: one life each, and the ball speeds up fast.
- **Chaos**: lots of power-ups, and the board layout changes after every goal.

## Power-ups

Whoever hit the ball last gets the power-up it rolls over.

- **Ball**: Multiball, Big Ball, Mini Ball, Ghost Ball, Speed Up, Slow Down
- **Paddle**: Wide Paddle, Glue Paddle, Autopilot
- **Sabotage**: Shrink Ray, Reverse controls, Freeze
- **Defense**: Shield, Gravity, Extra Life

## Project layout

```
index.html        page + menus
css/style.css     neon UI styling
js/core.js        constants, data tables (modes, power-ups, layouts), storage
js/game.js        game simulation (physics, AI, power-ups, stats)
js/effects.js     particles / text / shake / flash / sound events
js/render.js      canvas renderer
js/audio.js       generated sound effects + synth music (Web Audio)
js/input.js       keyboard state
js/net.js         LAN host/client (host runs the game, clients send input)
js/ui.js          screens and app flow
js/main.js        main loop, background demo, mouse/touch
server.py         LAN server: serves files + WebSocket relay (Python stdlib only)
```
