"""Route a local MCP call to one live editor and wait for its acknowledgement."""
import threading
import time
import uuid


class EditorBridge:
    def __init__(self, poll_seconds=12, call_seconds=15):
        self.condition = threading.Condition()
        self.windows = {}
        self.poll_seconds = poll_seconds
        self.call_seconds = call_seconds

    def _expire(self):
        cutoff = time.monotonic() - self.poll_seconds - 18
        for key, window in list(self.windows.items()):
            if window['seen'] < cutoff and not window['pending']:
                del self.windows[key]

    def list_windows(self):
        with self.condition:
            self._expire()
            return [dict(window_id=key, project_id=w['project_id'], name=w['name'])
                    for key, w in self.windows.items()]

    def poll(self, window_id, project_id, name):
        if not all(isinstance(s, str) and 0 < len(s) <= 160 for s in (window_id, project_id, name)):
            raise ValueError('Некорректные данные открытого редактора')
        with self.condition:
            self._expire()
            window = self.windows.setdefault(window_id, {'pending': None})
            window.update(project_id=project_id, name=name, seen=time.monotonic())
            self.condition.wait_for(lambda: window['pending'] is not None or window_id not in self.windows, self.poll_seconds)
            if self.windows.get(window_id) is not window:
                return None
            window['seen'] = time.monotonic()
            pending = window['pending']
            if pending:
                pending['delivered'] = True
                return pending['command']
            return None

    def call(self, window_id, project_id, action, arguments):
        if action not in ('inspect', 'create', 'update', 'preview', 'workshop') or not isinstance(arguments, dict):
            raise ValueError('Неизвестная команда выражений')
        with self.condition:
            self._expire()
            window = self.windows.get(window_id)
            if not window or window['project_id'] != project_id:
                raise ValueError('Это окно или проект уже закрыты. Повторите list_editors.')
            if window['pending']:
                raise ValueError('Редактор выполняет предыдущую команду. Повторите после её завершения.')
            command = dict(id=uuid.uuid4().hex, project_id=project_id, action=action, arguments=arguments)
            pending = dict(command=command, delivered=False)
            window['pending'] = pending
            self.condition.notify_all()
            try:
                if not self.condition.wait_for(lambda: 'reply' in pending, self.call_seconds):
                    if pending['delivered']:
                        raise ValueError('Окно не подтвердило результат. Проверьте выражения через inspect_editor.')
                    raise ValueError('Окно не получило команду. Откройте редактор и повторите.')
                response = pending['reply']
                if 'error' in response:
                    raise ValueError(str(response['error'])[:400])
                return response['result']
            finally:
                window['pending'] = None
                self.condition.notify_all()

    def leave(self, window_id):
        with self.condition:
            window = self.windows.pop(window_id, None)
            if window and window['pending']:
                window['pending']['reply'] = {'error': 'Окно закрыто. Проверьте сохранённую карточку после открытия проекта.'}
            self.condition.notify_all()

    def reply(self, window_id, command_id, response):
        if not isinstance(response, dict) or not ('result' in response or 'error' in response):
            raise ValueError('Некорректный ответ редактора')
        with self.condition:
            pending = self.windows.get(window_id, {}).get('pending')
            if pending and pending['command']['id'] == command_id:
                pending['reply'] = response
                self.condition.notify_all()
