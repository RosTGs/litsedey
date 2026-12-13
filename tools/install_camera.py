#!/usr/bin/env python3
"""Install the optional camera asset locally after an explicit user request."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile
import urllib.error
import urllib.request

DIRECTORY = Path(__file__).resolve().parents[1] / 'web/vendor/mediapipe'
URL = ('https://storage.googleapis.com/mediapipe-models/'
       'face_landmarker/face_landmarker/float16/1/face_landmarker.task')
HASH = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
LIMIT = 8 * 1024 * 1024


def verified(stream):
    data = stream.read(LIMIT + 1)
    if len(data) > LIMIT or hashlib.sha256(data).hexdigest() != HASH:
        raise ValueError('Не совпадает SHA-256 face_landmarker.task. Файл не установлен.')
    return data


def main():
    parser = argparse.ArgumentParser(description='Лицедей · Установка трекинга лица из MediaPipe')
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--check', action='store_true', help='Проверить установленный файл без сети')
    source.add_argument('--from-file', type=Path, help='Использовать уже скачанный файл без сети')
    args = parser.parse_args()
    info = json.loads((DIRECTORY / 'SOURCE.json').read_text(encoding='utf-8'))
    if (info['model'], info['sha256']) != (URL, HASH):
        raise ValueError('Проверьте версию SOURCE.json.')
    target = DIRECTORY / 'face_landmarker.task'
    if target.is_symlink():
        raise ValueError('По целевому пути находится символическая ссылка.')
    if target.exists() or args.check:
        with target.open('rb') as current:
            verified(current)
        print('Файл трекинга проверен. SHA-256', HASH)
        return
    if args.from_file:
        with args.from_file.open('rb') as local:
            data = verified(local)
    else:
        print('Загружаю', URL)
        with urllib.request.urlopen(URL, timeout=60) as response:
            data = verified(response)
    with tempfile.NamedTemporaryFile(dir=DIRECTORY, suffix='.task') as temp:
        temp.write(data)
        temp.flush()
        os.link(temp.name, target)  # Atomic, refuses to overwrite an existing file.
    print('Трекинг установлен. SHA-256', HASH)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, urllib.error.URLError) as exc:
        raise SystemExit(str(exc)) from None
