from __future__ import annotations
import copy
import io
import json
import os
import threading
import zipfile
from contextlib import ExitStack
from pathlib import Path
from PIL import Image
from psd_tools import PSDImage
from psd_tools.api.layers import PixelLayer
from .rig import rasterizer, bake_physics
from .scene import scene_assets
from .model import MAX_LAYERS, MAX_NORMAL_POSES, FEATURE_VERSION, FORMAT, new_project, mesh_layer, uid, validate, render_layer, expression, motion, layer_opacity

def material_assets(layer):
    yield layer, 'asset'
    if 'normal_asset' in layer:
        yield layer, 'normal_asset'
    for pose in layer.get('normal_poses', []):
        yield pose, 'asset'


def project_assets(project):
    for layer in project['layers']:
        yield from material_assets(layer)
    yield from scene_assets(project)


Image.MAX_IMAGE_PIXELS = 4096 * 4096

class RevisionConflict(ValueError):
    """A newer document exists; the caller must keep its changes as a copy."""

def atomic_json(path, value):
    temp = path.with_name(path.name + '.' + uid() + '.tmp')
    try:
        with open(temp, 'x', encoding='utf-8') as f:
            os.chmod(temp, 0o600)
            json.dump(value, f, ensure_ascii=False, allow_nan=False)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)

class Store:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.lock = threading.RLock()
        self._project_headers = {}
        for name in ('projects', 'assets', 'exports', 'jobs', 'backups'):
            (self.root / name).mkdir(parents=True, exist_ok=True)
        # An interrupted remote job must not be silently resubmitted (possible double billing).
        for path in (self.root / 'jobs').glob('*.json'):
            job = json.loads(path.read_text())
            if job['status'] in ('queued', 'running'):
                job.update(status='interrupted', error='Приложение было закрыто. Запрос автоматически не повторён; ID провайдера сохранён.')
                atomic_json(path, job)

    def path(self, category, name):
        if category not in ('projects', 'assets', 'exports', 'jobs') or not isinstance(name, str) or Path(name).name != name or name in ('', '.', '..') or '\\' in name:
            raise ValueError('Недопустимый путь')
        path = (self.root / category / name).resolve()
        if path.parent != self.root / category:
            raise ValueError('Путь выходит за пределы проекта')
        return path

    def load(self, project_id):
        p = json.loads(self.path('projects', project_id + '.json').read_text())
        validate(p)
        p.setdefault('_revision', 0)
        return p

    def save(self, project):
        validate(project)
        for scene, field in scene_assets(project):
            if not self.path('assets', scene[field]).is_file():
                raise ValueError('Не найдено изображение фона или карта нормалей сцены')
        for layer in project['layers']:
            for entry, field in material_assets(layer):
                if (entry is not layer or field == 'normal_asset') and not self.path('assets', entry[field]).is_file():
                    raise ValueError('Не найдена карта нормалей слоя ' + layer['name'])
            if not self.path('assets', layer['asset']).is_file():
                raise ValueError('Не найдено изображение слоя ' + layer['name'])
        with self.lock:
            path = self.path('projects', project['id'] + '.json')
            previous = json.loads(path.read_text()) if path.exists() else None
            revision = previous.get('_revision', 0) if previous else 0
            if previous and project.get('_revision', 0) != revision:
                raise RevisionConflict('Проект изменён в другом окне. Сохраните свои изменения отдельной копией.')
            saved = copy.deepcopy(project)
            saved['format'] = FORMAT
            saved['feature_version'] = FEATURE_VERSION
            saved['_revision'] = revision + 1
            if previous and previous.get('feature_version',0)<FEATURE_VERSION:
                target=max(5,previous.get('feature_version',0)+1)
                backup=self.root/'backups'/(project['id']+f'-before-features-{target}.json')
                if not backup.exists():
                    atomic_json(backup,previous)
            if previous and previous.get('format') == 'l2d-ai-studio/1':
                backup = self.root / 'backups' / (project['id'] + '-before-v2.json')
                if not backup.exists():
                    atomic_json(backup, previous)
            atomic_json(path, saved)
            project['_revision'] = saved['_revision']
            project['format'] = FORMAT
            project['feature_version'] = FEATURE_VERSION
        return project

    def list(self):
        # Large rigs make repeated full JSON decoding slower than the native
        # window's connection probe. Cache only headers, keyed by file identity.
        with self.lock:
            current = {}
            for path in (self.root / 'projects').glob('*.json'):
                stat = path.stat()
                key = (stat.st_mtime_ns, stat.st_ino, stat.st_size, stat.st_ctime_ns)
                old = self._project_headers.get(path)
                if old and old[0] == key:
                    current[path] = old
                    continue
                p = json.loads(path.read_text())
                meta = dict(id=p['id'], name=p['name'], width=p['width'], height=p['height'], layers=len(p['layers']))
                assembly = p.get('assembly')
                if isinstance(assembly, dict) and isinstance(assembly.get('request_id'), str):
                    meta['request_id'] = assembly['request_id']
                current[path] = (key, meta)
                del p
            self._project_headers = current
            return [meta.copy() for key, meta in sorted(current.values(), key=lambda item: item[0][0], reverse=True)]

    def image(self, raw):
        im = Image.open(io.BytesIO(raw))
        if im.width > 4096 or im.height > 4096:
            raise ValueError('Максимальный размер изображения — 4096 × 4096')
        im.load()
        return im.convert('RGBA')

    def put_image(self, image):
        name = uid() + '.png'
        image.save(self.path('assets', name))
        return name

    def add_image(self, p, image, name, position=None):
        if len(p['layers']) >= MAX_LAYERS:
            raise ValueError(f'В проекте уже {MAX_LAYERS} слоёв')
        box = image.getbbox()
        if not box:
            raise ValueError('Изображение полностью прозрачное')
        cropped = image.crop(box)
        if position is not None:
            x, y = position[0] + box[0], position[1] + box[1]
            w, h = cropped.size
        elif image.size == (p['width'], p['height']):
            x, y, w, h = box[0], box[1], cropped.width, cropped.height
        else:
            scale = min(p['width'] / image.width, p['height'] / image.height, 1)
            x = (p['width'] - image.width * scale)/2 + box[0]*scale
            y = (p['height'] - image.height * scale)/2 + box[1]*scale
            w, h = cropped.width*scale, cropped.height*scale
        p['layers'].append(mesh_layer(name[:120] or 'Слой', self.put_image(cropped), (x, y, w, h)))
        return p

    def import_psd(self, raw, name, persist=True):
        psd = PSDImage.open(io.BytesIO(raw))
        if psd.width > 4096 or psd.height > 4096 or psd.depth != 8 or psd.color_mode.name != 'RGB':
            raise ValueError('Нужен RGB PSD, 8 бит/канал, до 4096 × 4096')
        p = new_project(name, psd.width, psd.height)
        warnings = []
        for layer in psd.descendants():
            if layer.is_group():
                warnings.append('Группы PSD раскрыты в отдельные растровые слои')
                continue
            im = layer.topil()
            if im is None or not im.convert('RGBA').getbbox():
                continue
            if layer.has_mask() or layer.blend_mode.name != 'NORMAL':
                warnings.append('Маски и нестандартное смешивание: ' + layer.name + '. Подготовьте упрощённый PSD для точного совпадения.')
            self.add_image(p, im.convert('RGBA'), layer.name, (layer.left, layer.top))
            group, names = layer.parent, []
            while group is not None and group is not psd:
                names.append(group.name)
                group = group.parent
            p['layers'][-1].update(visible=layer.is_visible(), opacity=layer.opacity / 255,
                                    group_path=' / '.join(reversed(names))[:512])
            item=p['layers'][-1]
            item['source_layer']=(item['group_path']+'/'+layer.name)[:768]
        if persist:
            self.save(p)
        return dict(project=p, warnings=list(dict.fromkeys(warnings)))

    def import_bundle(self, raw, *, as_copy=False):
        with zipfile.ZipFile(io.BytesIO(raw)) as z, ExitStack() as rollback:
            # Project, optional attribution and two scene textures plus the layer materials.
            if sum(i.file_size for i in z.infolist()) > 256*1024*1024 or len(z.infolist()) > 4 + MAX_LAYERS * (2 + MAX_NORMAL_POSES):
                raise ValueError('Слишком большой архив проекта')
            p = json.loads(z.read('project.json'))
            validate(p)
            mapping = {}
            for entry, field in project_assets(p):
                asset = entry[field]
                if Path(asset).name != asset:
                    raise ValueError('Некорректное имя ресурса')
                if asset not in mapping:
                    mapping[asset] = self.put_image(self.image(z.read('assets/' + asset)))
                    # A damaged demo must not accumulate orphaned textures on every launch.
                    rollback.callback(self.path('assets', mapping[asset]).unlink, missing_ok=True)
                entry[field] = mapping[asset]
            p['id'] = uid()
            # Choosing a unique title and saving must be atomic across windows.
            with self.lock:
                if as_copy:
                    names = {item['name'] for item in self.list()}
                    for number in range(1, len(names) + 2):
                        suffix = ' · копия' + (f' {number}' if number > 1 else '')
                        title = p['name'][:120 - len(suffix)] + suffix
                        if title not in names:
                            p['name'] = title
                            break
                self.save(p)
            rollback.pop_all()
            return p

    def export(self, p, kind):
        validate(p)
        stem = 'model-' + uid()[:10]
        if kind in ('motion', 'expression', 'baked-motion'):
            suffix = '.motion3.json' if kind in ('motion', 'baked-motion') else '.exp3.json'
            path = self.path('exports', stem + suffix)
            atomic_json(path, bake_physics(p) if kind == 'baked-motion' else motion(p) if kind == 'motion' else expression(p))
        elif kind == 'bundle':
            path = self.path('exports', stem + '.l2dstudio.zip')
            with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
                z.writestr('project.json', json.dumps(p, ensure_ascii=False))
                if p.get('attribution'):
                    z.writestr('credits/NOTICE.md', p['attribution'])
                for asset in {entry[field] for entry, field in project_assets(p)}:
                    z.write(self.path('assets', asset), 'assets/' + asset)
        elif kind in ('png', 'psd'):
            if not p['layers']:
                raise ValueError('Сначала добавьте изображения')
            # PSD is the neutral model; PNG is the current posed preview.
            params = copy.deepcopy(p['parameters'])
            if kind == 'psd':
                for q in params:
                    q['value'] = q['default']
            psd = PSDImage.new('RGBA', (p['width'], p['height'])) if kind == 'psd' else None
            canvas = Image.new('RGBA', (p['width'], p['height']))
            images = {}
            for layer in p['layers']:
                with Image.open(self.path('assets', layer['asset'])) as im:
                    images[layer['asset']] = im.convert('RGBA')
            raster_for = rasterizer(p, images, params)
            # Avoid gigabytes of transparent padding in large multi-layer PSDs.
            compact = p['width'] * p['height'] * len(p['layers']) > 128 * 1024**2
            names = set()
            for layer in p['layers']:
                if psd is None and (not layer['visible'] or layer.get('mask_only')):
                    continue
                raster = raster_for(layer['id'])
                if layer['visible'] and not layer.get('mask_only'):
                    canvas.alpha_composite(raster)
                if psd is not None:
                    # Keep closed eyes, open mouths and other hidden alternatives
                    # editable in PSD instead of exporting fully transparent pixels.
                    neutral_opacity = layer_opacity(layer, params)
                    if neutral_opacity == 0 and layer.get('opacity_keys'):
                        alternate = copy.deepcopy(params)
                        for q in alternate:
                            keys = layer.get('opacity_keys', {}).get(q['id'], [])
                            if keys:
                                best = max(keys, key=lambda k: (k['opacity'], k['value']))
                                q['value'] = best['value']
                        raster = raster_for(layer['id'], alternate)
                    name, index = layer['name'], 2
                    while name in names:
                        name = layer['name'] + ' ' + str(index)
                        index += 1
                    names.add(name)
                    left = top = 0
                    if compact:
                        bounds = raster.getbbox() or (0, 0, 1, 1)
                        left, top = bounds[:2]
                        raster = raster.crop(bounds)
                    pl = PixelLayer.frompil(raster, psd, name=name, left=left, top=top)
                    # frompil writes the legacy Pascal name directly; the setter also
                    # stores the Unicode tag and a macroman-safe fallback (Cyrillic).
                    pl.name = name
                    pl.visible = layer['visible'] and not layer.get('mask_only', False) and neutral_opacity > 0
            path = self.path('exports', stem + '.' + kind)
            if psd is not None:
                # psd-tools 1.11 writes an RGB merged image with per-layer RGBA.
                psd._record.header.channels = 3
                if compact:
                    # We already have the merged preview, with the exact layer
                    # opacities, masks and ordering used by this exporter.
                    rgb = Image.new('RGB', canvas.size, 'white')
                    rgb.paste(canvas, mask=canvas.getchannel('A'))
                    psd._record.image_data.set_data([ch.tobytes() for ch in rgb.split()], psd._record.header)
                    with path.open('wb') as output:
                        psd._record.write(output)
                else:
                    psd.save(path)
                reopened = PSDImage.open(path)
                if reopened.topil() is None or len(reopened) != len(p['layers']):
                    raise RuntimeError('Не удалось проверить PSD после записи')
            else:
                canvas.save(path)
        else:
            raise ValueError('Формат не поддерживается. CMO3/MOC3 экспортируются через Cubism.')
        return dict(file=path.name, url='/exports/' + path.name)
