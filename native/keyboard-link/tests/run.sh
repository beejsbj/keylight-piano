#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
swiftc -swift-version 5 -warnings-as-errors -O KeyboardProtocol.swift tests/main.swift -o "$work/check"
"$work/check"
