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

## Play online (friends on any network)

If friends can't reach your PC over the LAN (a different network, a guest Wi-Fi, a VPN, or a firewall), double-click `start-online.bat` instead.
It also opens a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/), which gives a public link like `https://some-random-words.trycloudflare.com`.
The link is shown in the server window and in the host lobby. Friends open it and click **Join LAN game**.

- This needs `cloudflared`, a one-time install: `winget install Cloudflare.cloudflared`.
- The link is different every time you start the server, and only works while the server window is open.
- Anyone with the link can open the game, so only share it with the people you want to play with.

## Modes

- **Classic**: one ball, lives, last one standing.
- **Two-Ball**: two balls in play at all times.
- **Sudden Death**: one life each, and the ball speeds up fast.
- **Chaos**: lots of power-ups, and the board layout changes after every goal.

## Custom rules

In Match Setup the host can tune each mode under **Custom rules**: ball start speed, max ball speed, speed-up per hit, paddle size, paddle speed and ball size (as a percentage of the mode's normal value). Slide max ball speed all the way right for **∞**: no speed limit, the ball keeps getting faster.
Under **Allowed power-ups** you pick which power-ups can spawn. The settings are saved, apply to LAN players too, and **Reset to normal** puts the sliders back to 100%.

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
