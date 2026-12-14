"""Static inspection of a two-pose hand. The separate MCP environment has no Pillow/NumPy."""
import math


def _curve(layer, params, q):
    """Opacity at the neutral pose of every other axis, as in model.layer_opacity."""
    base = layer['opacity'] if layer['visible'] and not layer.get('mask_only') else 0
    axis = q['id']
    curves = layer.get('opacity_keys', {})
    for pid, keys in curves.items():
        if pid != axis:
            neutral = params[pid]['default']
            base *= next((k['opacity'] for k in keys if k['value'] == neutral), 1)
    points = {k['value']: k['opacity'] for k in curves.get(axis, [])}
    points.setdefault(q['default'], 1)
    knots = sorted(points)

    def at(value):
        x = max((k for k in knots if k <= value), default=knots[0])
        y = min((k for k in knots if k >= value), default=knots[-1])
        t = 0 if x == y else (value - x) / (y - x)
        return base * (points[x] * (1 - t) + points[y] * t)

    return knots, at


def _poses(pairs, layers, params, q, issues):
    # Test the union of knots and the interior of every linear interval, even
    # when a fade is much narrower than a frame. Adjacent floats have no interior.
    knots = {q['min'], q['max'], q['default']}
    curves = {}
    for name, pair in pairs.items():
        if not all(i in layers for i in pair):
            continue
        curves[name] = []
        for i in pair:
            points, at = _curve(layers[i], params, q)
            knots.update(points)
            curves[name].append(at)
    ordered = sorted(knots)
    for a, b in zip(ordered, ordered[1:]):
        if math.nextafter(a, b) < b:
            knots.add((a + b) / 2)
    probes = sorted(knots)
    result = {}
    for name, functions in curves.items():
        weights = [[fn(x) for fn in functions] for x in probes]
        bad = next((i for i, w in enumerate(weights) if w not in ([1, 0], [0, 1])), None)
        changes = [x for x, a, b in zip(probes[1:], weights, weights[1:]) if a != b]
        summary = dict(layers=pairs[name], samples=len(probes), minimum=weights[0],
                       maximum=weights[-1], exclusive=bad is None)
        if bad is not None:
            summary['first_invalid'] = dict(value=probes[bad], opacity=weights[bad])
            issues.append(name + '_opacity')
        elif weights[0] != [1, 0] or weights[-1] != [0, 1] or len(changes) != 1:
            issues.append(name + '_order')
        else:
            summary['second_from'] = changes[0]
        result[name] = summary
    if 'hand' in result and 'watch' in result:
        if result['hand'].get('second_from') != result['watch'].get('second_from'):
            issues.append('watch_out_of_sync')
    return result


def _track(project, clip, q, issues):
    source = project.get('clips', {}).get(clip) if clip else project
    if source is None:
        issues.append('missing_clip')
        return dict(clip=clip, keys=0, step=False, switches=[])
    keys = sorted(source.get('tracks', {}).get(q['id'], []), key=lambda k: k['time'])
    switches, ramps = [], []
    for a, b in zip(keys, keys[1:]):
        if a['value'] != b['value']:
            switches.append(b['time'])
            # Interpolation belongs to the left key, never the final key.
            if a.get('interpolation', 'linear') != 'step':
                ramps.append(a['time'])
    middle = [k['time'] for k in keys if k['value'] not in (q['min'], q['max'])]
    if not switches:
        issues.append('no_switch' if keys else 'missing_track')
    if ramps:
        issues.append('non_step')
    if middle:
        issues.append('intermediate_key')
    return dict(clip=clip, keys=len(keys), step=bool(switches) and not ramps,
                switches=switches, non_step_from=ramps, intermediate_at=middle)


def _channels(node, pivot_only=False):
    """A rotating wrist can change its handle, but not move its common pivot.
    A rigid watch may change opacity, never its axis or geometry.
    """
    def moves(keys):
        if not pivot_only:
            return bool(keys)
        return any(any(k['delta'][0]) for k in keys)

    return dict(keys=sorted(pid for pid, keys in node.get('keys', {}).items() if moves(keys)),
                combinations=[c['parameters'] for c in node.get('combinations', []) if moves(c['keys'])],
                dynamics=bool(node.get('dynamics')), strand=bool(node.get('strand')))


def audit_hand(project, clip, parameter_id, open_layer, closed_layer, wrist_id, elbow_id,
               watch_axis, watch_layers, watch_pair):
    layers = {l['id']: l for l in project['layers']}
    nodes = {d['id']: d for d in project.get('deformers', [])}
    params = {q['id']: q for q in project['parameters']}
    issues, bindings, deformations = [], {}, {}
    pairs = {'hand': [open_layer, closed_layer]}

    def check(collection, name, parent=None, *, watch=False):
        node = collection.get(name)
        if node is None:
            issues.append('missing_node:' + name)
            return
        bindings[name] = node.get('parent')
        if parent is not None and bindings[name] != parent:
            issues.append('wrong_parent:' + name)
        if watch:
            channels = _channels(node)
            if any(channels.values()):
                issues.append('watch_deformation:' + name)
                deformations[name] = channels
        elif collection is layers:
            channels = _channels(node)
            if parameter_id in channels['keys'] or any(parameter_id in c for c in channels['combinations']):
                issues.append('grip_deformation:' + name)
                deformations[name] = channels

    check(nodes, elbow_id)
    check(nodes, wrist_id, elbow_id)
    for name in pairs['hand']:
        check(layers, name, wrist_id)
    if watch_axis:
        fixed = ['watchShadow', 'strapL', 'watchLinks'] if watch_layers is None else watch_layers
        sides = ['watchClasp', 'watchFace'] if watch_pair is None else watch_pair
        if len(sides) not in (0, 2) or not (fixed or sides):
            raise ValueError('Укажите детали часов и ноль или две стороны watch_pair.')
        if len(fixed) > 384:
            raise ValueError('Слишком много деталей часов.')
        if watch_axis == wrist_id:
            issues.append('watch_on_wrist')
        wrist = nodes.get(wrist_id)
        if wrist and wrist.get('type') == 'rotation':
            shifts = _channels(wrist, pivot_only=True)
            if any(shifts.values()):
                issues.append('wrist_pivot_shift:' + wrist_id)
                deformations[wrist_id] = shifts
        check(nodes, watch_axis, elbow_id, watch=True)
        for name in fixed + sides:
            check(layers, name, watch_axis, watch=True)
        if sides:
            pairs['watch'] = sides
    elif watch_layers or watch_pair:
        raise ValueError('Для проверки деталей часов укажите watch_axis.')
    q = params.get(parameter_id)
    poses, track = {}, {}
    if q is None:
        issues.append('missing_parameter:' + parameter_id)
    else:
        poses = _poses(pairs, layers, params, q, issues)
        track = _track(project, clip, q, issues)
    return dict(project_id=project['id'], revision=project.get('_revision', 0),
                parameter_id=parameter_id, ok=not issues, issues=issues,
                poses=poses, track=track, bindings=bindings, deformations=deformations)
