#!/bin/bash
node "$(dirname "$0")/../../../tools/jsx.mjs" "$1" "${2:-280000}"
