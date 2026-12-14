"""Measure registered, unmasked surfaces of a local Litsedey bundle in isolation."""
import argparse, io, json, sys, zipfile
from pathlib import Path
import numpy as np
from PIL import Image
def measure(studio,bundle,first,second,axis):
 sys.path.insert(0,str(Path(studio).resolve()))
 from studio.model import render_layer,validate
 from studio.rig import world_vertices
 with zipfile.ZipFile(bundle) as z:
  if sum(i.file_size for i in z.infolist())>256*1024**2:raise ValueError('Архив слишком велик')
  p=json.loads(z.read('project.json'));validate(p)
  lookup={l['id']:l for l in p['layers']}
  if not {first,second}<=lookup.keys() or first==second:raise ValueError('Выберите два разных ID слоёв')
  pair=[lookup[first],lookup[second]]
  if any(l.get('masks') or l.get('mask_only') or not l['visible'] for l in pair):
   raise ValueError('Измеряйте включённые поверхности без масок. Сложный случай нужно смотреть в рендере.')
  imgs=[Image.open(io.BytesIO(z.read('assets/'+l['asset']))).convert('RGBA') for l in pair]
 param=next((x for x in p['parameters'] if x['id']==axis),None)
 if not param:raise ValueError('Не найдена ось '+axis)
 result=[]
 for value in sorted(set(np.linspace(param['min'],param['max'],5).tolist()+[param['default']])):
  params=[dict(q,value=value if q['id']==axis else q['default']) for q in p['parameters']]
  masks=[]
  for l,im in zip(pair,imgs):
   v=world_vertices(l,p,params)
   a=render_layer(l,im,(p['width'],p['height']),params,vertices=v)
   masks.append(np.asarray(a.getchannel('A'))>15)
  mask=masks[0]&masks[1];ys,xs=np.where(mask)
  result.append(dict(value=value,pixels=int(mask.sum()),box=[int(xs.min()),int(ys.min()),int(xs.max()+1),int(ys.max()+1)] if xs.size else None))
 return dict(project=p['name'],pair=[first,second],axis=axis,samples=result,zeroOverlap=any(not x['pixels'] for x in result),limits='Только две поверхности в кадре. Проверить локальный шов и полную стопку отдельно.')
if __name__=='__main__':
 cli=argparse.ArgumentParser(description=__doc__)
 for k in ['studio','bundle','first','second','axis']:cli.add_argument(k)
 a=cli.parse_args()
 print(json.dumps(measure(**vars(a)),ensure_ascii=False,indent=2))
