#!/usr/bin/env python3
"""Loopback-only desktop application server. Python 3.9+."""
from __future__ import annotations
import argparse
import base64
import concurrent.futures
import io
import json
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'vendor'))
from studio.editor_bridge import EditorBridge
from studio.runtime_bundle import open_project_archive
from studio.performance_import import performance_copy
from studio.model import new_project, uid
from studio.storage import Store, atomic_json, RevisionConflict
from studio import providers
from studio.cubism import run as cubism_run
from studio.audit import audit
from studio import assembler, stream_export

class App:
    def __init__(self, data, config):
        self.store = Store(data)
        self.config_path = Path(config)
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        self.config = json.loads(self.config_path.read_text()) if self.config_path.exists() else {}
        self.config.setdefault('comfy_url', 'http://127.0.0.1:8188')
        self.config.setdefault('cubism_port', 22033)
        self.token = secrets.token_urlsafe(32)
        self.pool = concurrent.futures.ThreadPoolExecutor(max_workers=2)
        self.jobs_lock = threading.Lock()
        self.editor_bridge = EditorBridge()
        self.stage = None
        self.seed_id = None
        self.seed_failed = False

    def demo(self):
        if not self.seed_failed and (ROOT / 'examples/Rainkeeper.l2dstudio.zip').is_file():
            return dict(name='Посох дождя', endpoint='rainkeeper', initial_id=self.seed_id,
                        preview='/rainkeeper.png' if (ROOT / 'examples/Rainkeeper.png').is_file() else None)

        return None

    def public_config(self):
        return dict(demo=self.demo(),psd2live=bool(stream_export.engine()),fal_configured=bool(self.config.get('fal_key') or os.environ.get('FAL_KEY')),
                    comfy_url=self.config['comfy_url'], cubism_port=self.config['cubism_port'])

    def settings(self, data):
        config = dict(self.config)
        url = str(data.get('comfy_url', config['comfy_url'])).rstrip('/')
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ('http', 'https') or parsed.hostname not in ('127.0.0.1', 'localhost', '::1') or parsed.username or parsed.path not in ('', '/') or parsed.query or parsed.fragment:
            raise ValueError('ComfyUI: укажите локальный адрес, например http://127.0.0.1:8188')
        port = int(data.get('cubism_port', config['cubism_port']))
        if not 1024 <= port <= 65535:
            raise ValueError('Порт должен быть от 1024 до 65535')
        config.update(comfy_url=url, cubism_port=port)
        if data.get('fal_key'):
            key = str(data['fal_key']).strip()
            if len(key) > 1024 or '\n' in key or '\r' in key:
                raise ValueError('Некорректный ключ')
            config['fal_key'] = key
        if data.get('remove_fal_key'):
            config.pop('fal_key', None)
        atomic_json(self.config_path, config)
        self.config = config
        return self.public_config()

    def jobs(self):
        with self.jobs_lock:
            return [json.loads(p.read_text()) for p in sorted((self.store.root/'jobs').glob('*.json'),
                     key=lambda p:p.stat().st_mtime, reverse=True)]

    def generate(self, data):
        project = self.store.load(data['project_id'])
        spec = {k: data[k] for k in ('provider','prompt','endpoint','inputs','reference_field','workflow','checkpoint','seed','layout','brief','body_prompt') if k in data}
        if spec.get('provider') not in ('fal', 'comfy'):
            raise ValueError('Выберите fal или ComfyUI')
        if not isinstance(spec.get('prompt', ''), str) or len(spec.get('prompt', '')) > 12000:
            raise ValueError('Запрос: до 12 000 символов')
        if spec.get('layout','') not in ('','bust-3x3','full-3x3') or not isinstance(spec.get('brief',''),str) or len(spec.get('brief',''))>3000:
            raise ValueError('Некорректное описание персонажа')
        if spec.get('layout') == 'full-3x3':
            body=spec.get('body_prompt')
            if not isinstance(body,str) or not 1<=len(body)<=12000 or data.get('sheet_count')!=2:
                raise ValueError('Для сборки в полный рост нужны два листа.')
            if data.get('reference_asset') or spec.get('workflow'):
                raise ValueError('Для двух листов выберите встроенный сценарий.')
            if spec['provider']=='fal':
                spec.update(endpoint='fal-ai/nano-banana-2',inputs={'aspect_ratio':'1:1','output_format':'png','num_images':1,'limit_generations':True})
        if spec.get('inputs') is not None and not isinstance(spec['inputs'], dict):
            raise ValueError('Входные параметры должны быть JSON-объектом')
        config = dict(self.config)
        config['fal_key'] = config.get('fal_key') or os.environ.get('FAL_KEY', '')
        if spec['provider'] == 'fal' and not config['fal_key']:
            raise ValueError('Добавьте ключ fal в разделе «Подключения»')
        reference = None
        if data.get('reference_asset'):
            if data['reference_asset'] not in {x['asset'] for x in project['layers']}:
                raise ValueError('Референс должен быть слоем текущего проекта')
            reference = self.store.path('assets', data['reference_asset']).read_bytes()
        job = dict(id=uid(), project_id=project['id'], status='queued', created=time.time(), spec=spec,
                   reference_asset=data.get('reference_asset'), assets=[])
        with self.jobs_lock:
            if sum(j['status'] in ('queued','running') for j in self.jobs_unlocked()) >= 8:
                raise ValueError('В очереди уже 8 задач. Дождитесь завершения.')
            atomic_json(self.store.path('jobs', job['id']+'.json'), job)
        self.pool.submit(self.worker, job, config, reference)
        return job

    def jobs_unlocked(self):
        return [json.loads(p.read_text()) for p in (self.store.root/'jobs').glob('*.json')]

    def worker(self, job, config, reference):
        def update(**fields):
            job.update(fields)
            with self.jobs_lock:
                atomic_json(self.store.path('jobs',job['id']+'.json'),job)
        try:
            update(status='running')
            spec=job['spec']
            full=spec.get('layout')=='full-3x3'
            for step in range(2 if full else 1):
                if full:
                    update(sheet=step+1,remote_id=None,remote_status='SUBMITTING')
                current=spec
                if step:
                    current=dict(spec,prompt=spec['body_prompt'])
                    if spec['provider']=='fal':
                        current.update(endpoint='fal-ai/nano-banana-2/edit',reference_field='image_urls')
                        reference=self.store.path('assets',job['assets'][0]).read_bytes()
                for raw in providers.generate(config,current,reference,update):
                    image=self.store.image(raw)
                    if full and (min(image.size)<480 or abs(image.width/image.height-1)>.14):
                        raise ValueError('Генератор не выдал квадратный лист. Проверьте формат модели.')
                    job['assets'].append(self.store.put_image(image))
                    update(assets=job['assets'])
                    if full:
                        break
                if full and len(job['assets'])!=step+1:
                    raise ValueError('Не получен лист '+str(step+1))
            update(status='completed')
        except Exception as exc:
            message = str(exc)
            if config.get('fal_key'):
                message = message.replace(config['fal_key'], '[скрыто]')
            update(status='failed', error=message[:600])

    def seed(self):
        # Only the bundled example may populate an empty library. Never inspect
        # sibling artwork folders, and never write on a bootstrap GET.
        source = ROOT / 'examples/Rainkeeper.l2dstudio.zip'
        with self.store.lock:
            if self.store.list() or not source.is_file():
                return
            try:
                self.seed_id = self.store.import_bundle(source.read_bytes())['id']
            except (OSError, ValueError, TypeError, KeyError, zipfile.BadZipFile, RuntimeError) as exc:
                # The editor should still open if the optional archive was damaged.
                self.seed_failed = True
                print('Не удалось открыть «Посох дождя»:', type(exc).__name__, file=sys.stderr)

class Handler(BaseHTTPRequestHandler):
    server_version = 'Litsedey/0.8.0'
    def log_message(self, fmt, *args):
        pass

    @property
    def app(self):
        return self.server.app

    def guard(self, mutation=False):
        hosts = {'127.0.0.1:%d'%self.server.server_port,'localhost:%d'%self.server.server_port}
        if self.headers.get('Host') not in hosts:
            raise PermissionError('Недопустимый адрес сервера')
        origin = self.headers.get('Origin')
        if origin and origin not in {'http://'+h for h in hosts}:
            raise PermissionError('Запрос из другого приложения заблокирован')
        if mutation and not secrets.compare_digest(self.headers.get('X-Studio-Token',''),self.app.token):
            raise PermissionError('Обновите окно приложения')

    def send(self, data, status=200, mime='application/json; charset=utf-8', attachment=None):
        body = data if isinstance(data, bytes) else json.dumps(data,ensure_ascii=False,allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; media-src 'self' blob:; connect-src 'self' ws://127.0.0.1:4455 ws://127.0.0.1:8080; frame-ancestors 'none'; base-uri 'none'")
        if attachment:
            self.send_header('Content-Disposition','attachment; filename="'+attachment+'"')
        self.end_headers()
        self.wfile.write(body)

    def error(self, exc):
        if isinstance(exc, RevisionConflict):
            self.send({'error':str(exc),'code':'revision_conflict'},409)
        elif isinstance(exc, PermissionError):
            self.send({'error':str(exc)},403)
        elif isinstance(exc, FileNotFoundError):
            self.send({'error':'Файл или проект не найден'},404)
        elif isinstance(exc,(ValueError,KeyError,TypeError,OverflowError)):
            self.send({'error':str(exc)[:400]},400)
        else:
            self.send({'error':'Операция не выполнена: '+type(exc).__name__},500)

    def do_GET(self):
        try:
            self.guard()
            path = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
            if path == '/api/expression-editors':
                return self.send(dict(windows=self.app.editor_bridge.list_windows(), token=self.app.token))
            if path == '/api/bootstrap':
                return self.send(dict(app='kadr-ai-studio',token=self.app.token,projects=self.app.store.list(),settings=self.app.public_config(),jobs=self.app.jobs()))
            if path == '/api/mcp-setup':
                python = ROOT / '.venv-mcp/bin/python'
                config = {'mcpServers': {'litsedey': {
                    'command': str(python), 'args': [str(ROOT / 'tools/expressions_mcp.py'), '--port', str(self.server.server_port)]}}}
                return self.send(dict(config=config, installed=python.is_file(),
                                      instructions=(ROOT/'MCP-RU.md').read_text(encoding='utf-8')))
            if path.startswith('/api/stage/'):
                stage=self.app.stage
                if not stage or time.monotonic()-stage[2]>5 or path.rsplit('/',1)[1]!=stage[0]:
                    return self.send(b'',204,'image/png')
                return self.send(stage[1],mime='image/png')
            if path == '/api/jobs':
                return self.send(self.app.jobs())
            if path == '/rainkeeper.png':
                return self.send((ROOT/'examples/Rainkeeper.png').read_bytes(),mime='image/png')
            if path.startswith('/api/projects/'):
                return self.send(self.app.store.load(path.split('/')[-1]))
            for category in ('assets','exports'):
                if path.startswith('/'+category+'/'):
                    file = self.app.store.path(category,path[len(category)+2:])
                    return self.send(file.read_bytes(),mime=mimetypes.guess_type(file.name)[0] or 'application/octet-stream',
                                     attachment=file.name if category=='exports' else None)
            files = {'/':'index.html','/app.js':'app.js','/renderer.js':'renderer.js','/rig.js':'rig.js','/rig-ui.js':'rig-ui.js','/style.css':'style.css','/fonts/InterVariable.woff2':'fonts/InterVariable.woff2'}
            for name in ('favicon.png', 'icon-256.png'):
                files['/brand/'+name] = 'brand/'+name
            for name in ('workspace.js','hierarchy.js','workspace.css','scene.css','triggers.js','triggers.css','dynamics.js', 'armature.js', 'bones-ui.js', 'bones.css', 'capture.js', 'capture-map.js', 'emotions.js', 'stage-light.js', 'head-turn.js', 'expression-control.js', 'live-preview.js', 'capture-worker.js', 'assembly.js', 'editor-ops.js', 'editor-ui.js','workshop.js','avatar.js','workshop.css','portrait.js','performance.js','stream-host.js','stream-output.js','obs.js','obs.html','stream-rig.js','atlas.js','vega-atlas.png','vega-body.png'):
                files['/'+name] = name
            vendor_names = ('vision_bundle.cjs', 'face_landmarker.task', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_nosimd_internal.js', 'wasm/vision_wasm_nosimd_internal.wasm', 'wasm/vision_wasm_module_internal.js', 'wasm/vision_wasm_module_internal.wasm')
            for name in vendor_names:
                files['/vendor/mediapipe/'+name] = 'vendor/mediapipe/'+name
            if path not in files:
                raise FileNotFoundError()
            file = ROOT/'web'/files[path]
            self.send(file.read_bytes(),mime='application/javascript' if file.suffix == '.cjs' else mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
        except Exception as exc:
            self.error(exc)

    def do_POST(self):
        try:
            self.guard(True)
            if 'application/json' not in self.headers.get('Content-Type',''):
                raise ValueError('Ожидается application/json')
            size = int(self.headers.get('Content-Length','0'))
            if not 0 < size <= 90*1024*1024:
                raise ValueError('Размер запроса должен быть меньше 90 МБ')
            data = json.loads(self.rfile.read(size), parse_constant=lambda s: (_ for _ in ()).throw(ValueError('Некорректное число')))
            if not isinstance(data,dict):
                raise ValueError('Ожидается JSON-объект')
            path = self.path
            store = self.app.store
            if path == '/api/editor-poll':
                result = self.app.editor_bridge.poll(data['window_id'], data['project_id'], data['name'])
            elif path == '/api/editor-leave':
                self.app.editor_bridge.leave(data['window_id'])
                result = {}
            elif path == '/api/editor-reply':
                self.app.editor_bridge.reply(data['window_id'], data['id'], data['response'])
                result = {}
            elif path == '/api/editor-call':
                result = self.app.editor_bridge.call(data['window_id'], data['project_id'], data['action'], data['arguments'])
            elif path == '/api/stage':
                key=data['key']
                if not isinstance(key,str) or not re.fullmatch('[a-f0-9-]{36}',key):
                    raise ValueError('Некорректный ключ')
                if data.get('frame'):
                    frame=base64.b64decode(data['frame'],validate=True)
                    if len(frame)>8*1024*1024 or not frame.startswith(b'\x89PNG\r\n\x1a\n'):
                        raise ValueError('Ожидается кадр PNG до 8 МБ')
                    self.app.stage=(key,frame,time.monotonic())
                elif self.app.stage and self.app.stage[0]==key:
                    self.app.stage=None
                result={}
            elif path == '/api/template':
                result=new_project(str(data['name']),int(data['width']),int(data['height']))
            elif path == '/api/create':
                result = store.save(new_project(str(data.get('name','Новый персонаж')),int(data.get('width',1024)),int(data.get('height',1536))))
            elif path in ('/api/assembly/analyze','/api/assembly/plan','/api/assembly/build'):
                source=store.load(data['project_id'])
                if path.endswith('/analyze'):
                    result=assembler.analyze(source,data.get('variant',''))
                elif path.endswith('/plan'):
                    result=assembler.plan(source,data['recipe'])
                else:
                    project,report=assembler.build(source,data['recipe'])
                    result=dict(project=store.save(project),report=report)
            elif path == '/api/save':
                result = store.save(data['project'])
            elif path == '/api/save-copy':
                project = data['project']
                project['id'] = uid()
                if not data.get('keep_name'):
                    project['name'] = (project['name'] + ' · копия')[:120]
                project.pop('_revision', None)
                result = store.save(project)
            elif path == '/api/relink-psd':
                source=store.load(data['project_id'])
                if source.get('_revision')!=data.get('revision'):
                    raise RevisionConflict('Проект изменён в другом окне.')
                raw=base64.b64decode(data['content'],validate=True)
                imported=store.import_psd(raw,'Обновление',persist=False)
                result=assembler.relink(source,imported['project'])
                result['warnings']=imported['warnings']
            elif path == '/api/import':
                raw = base64.b64decode(data['content'],validate=True)
                name = str(data['name'])
                if name.lower().endswith('.zip'):
                    result = open_project_archive(store,raw)
                elif name.lower().endswith(('.motion3.json','.exp3.json')):
                    project = performance_copy(store.load(data['project_id']), json.loads(raw), Path(name).name)
                    result = dict(project=store.save(project), warnings=[])
                elif name.lower().endswith('.psd'):
                    result = store.import_psd(raw,Path(name).stem[:120])
                else:
                    project = store.load(data['project_id'])
                    result = dict(project=store.save(store.add_image(project,store.image(raw),Path(name).stem)),warnings=[])
            elif path == '/api/normal-map':
                raw = base64.b64decode(data['content'], validate=True)
                if len(raw) > 32*1024*1024 or not raw.startswith(b'\x89PNG\r\n\x1a\n'):
                    raise ValueError('Выберите карту нормалей PNG размером до 32 МБ')
                result = dict(asset=store.put_image(store.image(raw)))
            elif path == '/api/replace-asset':
                project = store.load(data['project_id'])
                if project.get('_revision',0) != data.get('revision',0):
                    raise RevisionConflict('Рисунок не заменён: проект уже изменён в другом окне.')
                layer = next(l for l in project['layers'] if l['id'] == data['layer_id'])
                raw = base64.b64decode(data['content'],validate=True)
                layer['asset'] = store.put_image(store.image(raw))
                result = store.save(project)
            elif path == '/api/rainkeeper':
                result=store.import_bundle((ROOT/'examples/Rainkeeper.l2dstudio.zip').read_bytes(), as_copy=True)

            elif path == '/api/asset':
                raw=base64.b64decode(data['content'],validate=True)
                result=dict(asset=store.put_image(store.image(raw)))
            elif path == '/api/export':
                p = store.load(data['project_id'])
                if data.get('revision',p.get('_revision',0)) != p.get('_revision',0):
                    raise ValueError('Проект изменился. Обновите версию перед экспортом.')
                if 'clip' in data:
                    name = data['clip']
                    if data['kind'] not in ('motion','baked-motion') or not isinstance(name,str) or name not in p.get('clips',{}):
                        raise ValueError('Клип не найден или формат не подходит.')
                    if name != p.get('active_clip'):
                        p = dict(p, **p['clips'][name], active_clip=name, timeline=[])
                if data['kind'] in ('vtube-studio','moc3','cmo3'):
                    result=stream_export.compile_project(store,p,data['kind'])
                else:
                    result=store.export(p,data['kind'])
            elif path == '/api/settings':
                result = self.app.settings(data)
            elif path == '/api/generate':
                result = self.app.generate(data)
            elif path == '/api/add-generated':
                job = json.loads(store.path('jobs',data['job_id']+'.json').read_text())
                asset = data['asset']
                if asset not in job['assets']:
                    raise ValueError('Результат не найден')
                p = store.load(data['project_id'])
                result = store.save(store.add_image(p,store.image(store.path('assets',asset).read_bytes()),'AI · '+job['spec'].get('prompt','Изображение')[:60]))
            elif path == '/api/check-comfy':
                stats=providers.request(self.app.config['comfy_url']+'/system_stats',timeout=3)
                result=dict(connected=True,system=stats.get('system',{}))
            elif path == '/api/check-cubism':
                args=argparse.Namespace(command='inspect',port=self.app.config['cubism_port'],timeout=2,wait_approval=0,
                     token_file=str(Path.home()/'.local/share/live2d-cubism/token.json'))
                try:
                    result,code=cubism_run(args)
                    result['connected']=code==0
                except (OSError,RuntimeError) as exc:
                    result=dict(connected=False,error='Cubism недоступен. Включите File → External Application Integration, затем Allow для Codex Live2D Inspector.')
            elif path == '/api/open-export':
                file=store.path('exports',data['file'])
                if not file.is_file():
                    raise FileNotFoundError()
                subprocess.run(['open','-R',str(file)],check=True)
                result=dict(ok=True)
            elif path == '/api/audit':
                file=store.path('exports',data['file'])
                result=audit(file)
            else:
                raise FileNotFoundError()
            self.send(result)
        except Exception as exc:
            self.error(exc)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=18321)
    parser.add_argument('--data',default=str(ROOT/'data'))
    parser.add_argument('--config',default=str(Path.home()/'Library/Application Support/L2D AI Studio/settings.json'))
    parser.add_argument('--no-seed',action='store_true')
    args=parser.parse_args()
    app=App(args.data,args.config)
    server=ThreadingHTTPServer(('127.0.0.1',args.port),Handler)
    server.app=app
    try:
        # Bind before importing so two simultaneous launches cannot both seed.
        if not args.no_seed:
            app.seed()
        print('L2D AI Studio: http://127.0.0.1:%d'%server.server_port,flush=True)
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        app.pool.shutdown(wait=False,cancel_futures=True)

if __name__=='__main__':
    main()
