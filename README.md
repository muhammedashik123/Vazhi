# Vazhi (വഴി, "the path")

A 2–4 player wall-and-pawn race you can play online with friends or against computer players.
Node.js + Socket.IO server, plain HTML/JS client, English and Malayalam.

## Run it

    npm install
    npm start          # http://localhost:3000

Deploy on Render as a Node web service (`render.yaml` is included): build `npm install`, start `npm start`.

## How to play

- Each pawn starts in the middle of its own edge of a 9×9 board and must reach **any square on the
  opposite edge**. First there wins; the game ends when only one pawn hasn't arrived.
- On your turn, **move one square** (no diagonals, not through walls) or **place a wall** across two squares.
- A pawn right next to yours can be **jumped**; if the square behind it is blocked you may jump
  diagonally to either side instead.
- Walls are permanent, can't overlap or cross, and may never seal any player off — the server checks
  that everyone still has a path before accepting a wall.
- 10 walls each with 2 players, 7 with 3, 5 with 4. Out of walls → you must move.

## In the app

- Create a room (2–4 players, optional computer players) and share its 5-letter code, or join an open room.
- Glowing squares show where you can move. **Place a wall** switches to wall mode: tap a groove between
  squares; **Flip wall** changes its direction.
- Room chat, host controls (👥 to remove a player), leave with 🚪. If a phone loses connection mid-game
  the seat is held for 90 seconds; reload and you're back in it.
- Language is per player: English or മലയാളം, from the lobby or the top bar.

Files: `server.js` (rooms, sockets), `vazhi.js` (rules + computer player), `public/index.html` (the whole UI).
