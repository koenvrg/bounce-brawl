#!/usr/bin/env bash
# Bounce Brawl LAN server (Linux/macOS counterpart of start-server.bat)
printf '\033]0;Bounce Brawl LAN server\007'
cd "$(dirname "$0")" || exit 1

pause() {
  # Keep the window open when launched by double-click, like "pause" in the .bat.
  if [ -t 0 ]; then
    read -r -p "Press Enter to close..." _
  fi
}

# Let Ctrl+C stop the server (Python prints "Server stopped.") without skipping the pause.
trap : INT

if command -v python3 >/dev/null 2>&1; then
  python3 server.py "$@"
elif command -v python >/dev/null 2>&1 && python -c 'import sys; sys.exit(sys.version_info[0] < 3)'; then
  python server.py "$@"
else
  echo "Python 3 was not found. Install it with your package manager (e.g. python3) or from https://www.python.org/downloads/ and try again."
fi
pause
