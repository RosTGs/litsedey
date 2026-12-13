"""Validation of saved live reactions. Runtime activity stays in the editor."""
from __future__ import annotations

import math

EFFECTS = ('sleep', 'surprise', 'anger', 'tears', 'blush', 'heart', 'sparkles')
MAX_RULES = 32
MAX_CONDITIONS = 6


def validate_triggers(project):
    """Check structure only for assets that can be removed or replaced independently.

    A removed expression or clip leaves the rule dormant until the author relinks it.
    This must not prevent saving, undoing or importing a project.
    """
    rules = project.get('triggers', [])
    if not isinstance(rules, list) or len(rules) > MAX_RULES:
        raise ValueError('Можно настроить до 32 триггеров')

    def name(value, limit, optional=False):
        return isinstance(value, str) and len(value) <= limit and (
            (optional and not value) or bool(value.strip()))

    ids = set()
    for rule in rules:
        if not isinstance(rule, dict) or set(rule) - {
                'id', 'name', 'conditions', 'source', 'enabled', 'hold_ms', 'release_ms',
                'effect', 'expression', 'clip', 'clip_mode'}:
            raise ValueError('Некорректный формат триггера')
        if not name(rule.get('id'), 100) or rule['id'] in ids:
            raise ValueError('Для каждого триггера нужен уникальный идентификатор')
        ids.add(rule['id'])
        if not name(rule.get('name'), 80) or type(rule.get('enabled', True)) is not bool:
            raise ValueError('Проверьте название и состояние триггера')
        if rule.get('source', 'camera') not in ('camera', 'pose'):
            raise ValueError('Неизвестный источник триггера')
        for field in ('hold_ms', 'release_ms'):
            delay = rule.get(field, 0)
            if type(delay) is not int or not 0 <= delay <= 10000:
                raise ValueError('Задержка триггера должна быть от 0 до 10 000 мс')
        conditions = rule.get('conditions')
        if not isinstance(conditions, list) or not 1 <= len(conditions) <= MAX_CONDITIONS:
            raise ValueError('Добавьте от одного до шести условий триггера')
        for c in conditions:
            if not isinstance(c, dict) or set(c) != {'parameter', 'op', 'value'}:
                raise ValueError('Некорректное условие триггера')
            v = c['value']
            if not name(c['parameter'], 80) or c['op'] not in ('>=', '<=') or (
                    type(v) not in (int, float) or not -10000 <= v <= 10000 or not math.isfinite(v)):
                raise ValueError('Проверьте параметр и порог триггера')
        if (rule.get('effect', '') not in ('', *EFFECTS)
                or rule.get('clip_mode', 'once') not in ('once', 'loop')
                or any(not name(rule.get(k, ''), 100, optional=True) for k in ('expression', 'clip'))
                or not any(rule.get(k) for k in ('expression', 'clip', 'effect'))):
            raise ValueError('Выберите выражение, клип или эффект для триггера')
    return rules
