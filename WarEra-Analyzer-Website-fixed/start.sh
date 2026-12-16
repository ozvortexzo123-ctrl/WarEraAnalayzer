#!/usr/bin/env sh
cd "$(dirname "$0")" && (sleep 1; (xdg-open http://localhost:3000 || open http://localhost:3000) >/dev/null 2>&1 &) ; exec node server.js
