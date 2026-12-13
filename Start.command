#!/bin/zsh
set -eu
cd "${0:A:h}"
if [[ ! -x .venv/bin/python ]]; then
  print -u2 'Создайте окружение Python в корне проекта. Инструкция в docs/INSTALL.md.'
  exit 1
fi
exec .venv/bin/python launch.py
