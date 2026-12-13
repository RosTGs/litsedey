"""Import Cubism performance data into a new editable project copy."""
import copy
import math
from .model import uid, validate

def motion_tracks(document):
    meta = document['Meta']
    tracks = {}
    for curve in document['Curves']:
        if curve['Target'] != 'Parameter' or curve['Id'] in tracks:
            raise ValueError('Поддерживаются уникальные дорожки параметров')
        data = curve['Segments']
        keys = [dict(time=data[0], value=data[1])]
        i = 2
        while i < len(data):
            kind = data[i]
            start = keys[-1]
            if kind == 1 and i+6 < len(data):
                x1,y1,x2,y2,end,value = data[i+1:i+7]
                begin = start['time']
                if not begin <= x1 <= x2 <= end or not 0 < end-begin <= 120:
                    raise ValueError('Некорректное время кривой Безье')
                # Sample at frame density in parameter t; keep the actual Cubism time coordinate.
                steps = math.ceil((end-begin)*min(120,max(1,meta['Fps'])))
                third=(end-begin)/3
                if (abs(x1-begin-third)<1e-6 and abs(x2-end+third)<1e-6
                        and y1==start['value'] and y2==value):
                    start['interpolation']='smooth'
                    steps=1
                for j in range(1,steps):
                    t=j/steps
                    u=1-t
                    keys.append(dict(time=u**3*begin+3*u*u*t*x1+3*u*t*t*x2+t**3*end,
                                     value=u**3*start['value']+3*u*u*t*y1+3*u*t*t*y2+t**3*value))
                i += 7
            elif kind in (0,2) and i+2 < len(data):
                end,value = data[i+1:i+3]
                start['interpolation']='linear' if kind==0 else 'step'
                i += 3
            else:
                raise ValueError('Неизвестный или неполный сегмент движения')
            # Some exporters emit adjacent end/start values at the same time.
            if kind == 0 and end == start['time']:
                start['value'] = value
                continue
            if end <= start['time'] or len(keys)>=1000:
                raise ValueError('Проверьте время и количество ключей движения')
            keys.append(dict(time=end,value=value))
        tracks[curve['Id']] = keys
    return tracks

def apply_motion(project, document):
    if document.get('Version') != 3:
        raise ValueError('Нужен motion3 версии 3')
    meta = document['Meta']
    project.update(tracks=motion_tracks(document),timeline=[],duration=meta['Duration'],
                   fps=meta['Fps'],loop=meta.get('Loop',False))

def expression(document, name):
    if document.get('Type')!='Live2D Expression':
        raise ValueError('Нужен файл exp3')
    values, blends = {}, {}
    for entry in document['Parameters']:
        pid=entry['Id']
        if pid in values or entry.get('Blend','Add') not in ('Add','Multiply','Overwrite'):
            raise ValueError('Некорректный канал выражения')
        values[pid]=entry['Value']
        blends[pid]=entry.get('Blend','Add')
    return dict(id=uid(),name=name[:80],key='',mode='toggle',kind='state',values=values,blends=blends,
                fade_in_ms=round(document.get('FadeInTime',.3)*1000),
                fade_out_ms=round(document.get('FadeOutTime',.3)*1000))

def performance_copy(project, document, filename):
    p=copy.deepcopy(project)
    p['id']=uid()
    p.pop('_revision',None)
    name=filename.rsplit('.',2)[0]
    p['name']=(p['name']+' · '+name)[:120]
    if filename.lower().endswith('.motion3.json'):
        p.pop('active_clip',None)
        apply_motion(p,document)
    else:
        p.setdefault('expressions',[]).append(expression(document,name))
    return validate(p)
