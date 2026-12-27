#!/bin/bash
F() { osascript -e 'tell application "System Events" to name of first process whose frontmost is true'; }
for a in "$@"; do
  case "$a" in wait:*) sleep "${a#wait:}"; continue;; esac
  N="$(F)"; case "$N" in Adobe\ Premiere*|CEPHtmlEngine*) ;; *) echo "ABORT front is $N"; exit 9;; esac
  case "$a" in
  text:*) osascript -e "tell application \"System Events\" to keystroke \"${a#text:}\"";;
  *) osascript -e "tell application \"System Events\" to key code ${a%%:*}$( [[ "$a" == *:* ]] && echo " using {${a#*:}}")";;
esac; done
