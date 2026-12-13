#!/usr/bin/env python3
"""Read-only Cubism WebSocket CLI. Requires websocket-client. Python 3.9+."""
import argparse
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import uuid


class CubismClient:
    def __init__(self, ws, timeout=5):
        self.ws = ws
        self.timeout = timeout

    def request(self, method, data=None):
        request_id = uuid.uuid4().hex
        self.ws.send(json.dumps({'RequestId': request_id, 'Type': 'Request',
                                 'Method': method, 'Data': data or {}}))
        deadline = time.monotonic() + self.timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError('Timed out waiting for ' + method)
            self.ws.settimeout(remaining)
            raw = self.ws.recv()
            if not raw:
                raise ConnectionError('Cubism closed the connection')
            message = json.loads(raw)
            if not isinstance(message, dict):
                raise ValueError('Cubism returned a non-object message')
            if message.get('RequestId') != request_id:
                continue
            if message.get('Type') == 'Error':
                data = message.get('Data', {})
                kind = data.get('ErrorType', 'Unknown') if isinstance(data, dict) else 'Unknown'
                raise RuntimeError(method + ' failed: ' + str(kind))
            if message.get('Type') == 'Response':
                return message.get('Data', {})


def save_token(path, token):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, temporary = tempfile.mkstemp(prefix='.token-', dir=str(path.parent))
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            json.dump({'Token': token}, stream)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def run(args):
    import websocket
    token_path = Path(args.token_file).expanduser()
    token = None
    if token_path.exists():
        token = json.loads(token_path.read_text(encoding='utf-8')).get('Token')
        if not isinstance(token, str) or not token:
            raise ValueError('Invalid token file; choose a new --token-file')
    ws = websocket.create_connection('ws://127.0.0.1:%d' % args.port, timeout=args.timeout,
                                     http_no_proxy=['127.0.0.1', 'localhost'])
    try:
        client = CubismClient(ws, args.timeout)
        registration = {'Name': 'Codex Live2D Inspector'}
        if token:
            registration['Token'] = token
        registered = client.request('RegisterPlugin', registration)
        new_token = registered.get('Token')
        if not isinstance(new_token, str) or not new_token:
            raise ValueError('RegisterPlugin did not return a token')
        save_token(token_path, new_token)
        approved = client.request('GetIsApproval').get('Result') is True
        deadline = time.monotonic() + args.wait_approval
        if not approved and args.wait_approval:
            print('Waiting for Allow in Cubism: Codex Live2D Inspector', file=sys.stderr, flush=True)
        while not approved and time.monotonic() < deadline:
            time.sleep(0.5)
            approved = client.request('GetIsApproval').get('Result') is True
        result = {'registered': True, 'approved': approved}
        if not approved:
            result['next_step'] = 'Enable Allow for Codex Live2D Inspector in Cubism integration settings, then rerun'
            return result, 2
        if args.command == 'register':
            return result, 0
        result['edit_mode'] = client.request('GetCurrentEditMode')
        result['documents'] = client.request('GetDocuments')
        try:
            current = client.request('GetCurrentModelUID')
        except RuntimeError as exc:
            if 'InvalidModel' not in str(exc):
                raise
            result['current_model'] = None
            return result, 0
        uid = current.get('ModelUID')
        result['current_model'] = current
        if uid:
            result['parameters'] = client.request('GetParameters', {'ModelUID': uid})
            result['values'] = client.request('GetParameterValues', {'ModelUID': uid})
        return result, 0
    finally:
        ws.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['register', 'inspect'])
    parser.add_argument('--port', type=int, default=22033)
    parser.add_argument('--timeout', type=float, default=5)
    parser.add_argument('--wait-approval', type=float, default=0,
                        help='Keep the registered connection open for up to this many seconds awaiting Allow')
    parser.add_argument('--token-file', default='~/.local/share/live2d-cubism/token.json')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535 or not 0 < args.timeout <= 60:
        parser.error('Port must be 1..65535 and timeout must be >0 and <=60 seconds')
    if not 0 <= args.wait_approval <= 300:
        parser.error('--wait-approval must be 0..300 seconds')
    try:
        result, code = run(args)
    except ImportError:
        result, code = {'error': 'Install websocket-client in this Python environment'}, 1
    except ConnectionRefusedError:
        result, code = {'error': 'Cubism API is unavailable. Enable External Application Integration and check the local port.'}, 1
    except Exception as exc:
        result, code = {'error': type(exc).__name__ + ': ' + str(exc)}, 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return code


if __name__ == '__main__':
    sys.exit(main())
