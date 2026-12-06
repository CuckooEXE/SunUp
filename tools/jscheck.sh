#!/bin/sh
# Syntax-check JavaScript files without Node, using macOS's built-in JavaScript engine.
# usage: tools/jscheck.sh games/fiver/game.js [more.js ...]
status=0
for f in "$@"; do
  out=$(osascript -l JavaScript -e 'function run(argv){ var s = $.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, null).js; try { new Function(s); return "ok"; } catch (e) { return "SYNTAX ERROR: " + e.message + (e.line ? " (line " + e.line + ")" : ""); } }' "$f" 2>&1)
  echo "$f: $out"
  [ "$out" = "ok" ] || status=1
done
exit $status
