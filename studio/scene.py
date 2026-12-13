"""Validation and resource traversal for the optional, portable live stage."""
import math
import re


def scene_assets(project):
    scene = project.get('scene', {})
    for key in ('asset', 'normal_asset'):
        if key in scene:
            yield scene, key


def validate_scene(project):
    scene = project.get('scene', {})
    if not isinstance(scene, dict):
        raise ValueError('Некорректные настройки сцены')

    def check_color(item):
        color = item.get('color', '#ffffff')
        if not isinstance(color, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', color):
            raise ValueError('Некорректный цвет сцены')

    def check_range(item, key, low, high):
        value = item.get(key, low)
        if type(value) not in (int, float) or not low <= value <= high or not math.isfinite(value):
            raise ValueError('Параметр сцены вне диапазона')

    check_color(scene)
    check_range(scene, 'zoom', .3, 1.6)
    for axis in ('x', 'y'):
        check_range(scene, axis, -1, 1)
    if scene.get('format', 'model') not in ('model', 'wide', 'portrait', 'square'):
        raise ValueError('Неизвестный формат сцены')
    if scene.get('background', 'transparent') not in ('transparent', 'color', 'image'):
        raise ValueError('Неизвестный тип фона')
    for key in ('mainEnabled', 'characterNormals', 'backgroundNormals', 'obsBackground'):
        if key in scene and not isinstance(scene[key], bool):
            raise ValueError('Некорректный переключатель сцены')
    for obj, key in scene_assets(project):
        if not isinstance(obj[key], str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,90}\.png', obj[key]):
            raise ValueError('Некорректный ресурс сцены')
    if (scene.get('background') == 'image' or 'normal_asset' in scene) and 'asset' not in scene:
        raise ValueError('Не найдено изображение фона')
    lights = scene.get('lights', [])
    if not isinstance(lights, list) or len(lights) > 3:
        raise ValueError('Доступно до трёх дополнительных источников света')
    for light in lights:
        if not isinstance(light, dict) or not isinstance(light.get('enabled', True), bool):
            raise ValueError('Некорректный источник света')
        check_color(light)
        check_range(light, 'azimuth', -180, 180)
        check_range(light, 'elevation', -90, 90)
        check_range(light, 'softness', 0, 1)
        check_range(light, 'intensity', 0, 2)
