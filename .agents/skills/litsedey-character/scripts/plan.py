"""Generate a per-character project brief and route the skills without calling a remote service."""
import argparse,csv,hashlib,json,re,sys
from pathlib import Path
here=Path(__file__).resolve().parents[1]
stages=['brief','body','head','face','hair','limbs','rig','motion','accept']
proofs=[
 'Утверждённый или заданный авторский эталон, движения, пределы, бюджет, 3 контрольные позы',
 'Силуэт корпуса, изнанки, пояс и проймы, вид без головы и рук',
 'Овал, уши, шея и тень, проверка поворота без волос, замер входов',
 'Глаза по одному, взгляд, брови и 6 сочетаний рта с формой',
 'Задняя масса, лоб без чёлки, корни и крайние положения прядей либо обоснование отсутствия волос',
 'Суставы, кисти и аксессуары, крайние ракурсы либо граница кадра без конечностей',
 'Отдельный проект, проверка UV, масок, иерархии, XYZ и совмещённых поз',
 'Клипы, переходы, затухание, сохранённый проект и сравнение входов с выходами',
 'Повторное открытие, матрица кадров, список дефектов и решение о пригодности']
base='core gaze speech'
profiles={
 'bust':base+' neck ears hair clothes',
 'stream':base+' neck ears hair long bands clothes arms gesture eyeDetail emotion diction bow',
 'full':base+' neck ears hair long bands clothes jacket arms gesture eyeDetail emotion diction full contour glasses',
 'lilith':base+' neck ears hair long bands arms clothes necklace skirt full jaw eyeDetail emotion diction gesture',
 'sakura-style':base+' neck ears hair long arms clothes bow gesture',
 'opossum':base+' animal fur tail paws hair diction emotion animalLegs',
 'moonfox':base+' animal fur tail paws',
 'mascot':base+' animal fur paws',
 'portrait':base+' neck ears hair eyeDetail noseLight contour emotion diction'}
deps={'bow':'hair','long':'hair','bands':'hair','necklace':'neck','jaw':'speech','diction':'speech','skirt':'full','jacket':'clothes','gesture':'arms','eyeDetail':'gaze','glasses':'gaze'}
def rules():
 return list(csv.reader((here/'references/parts.psv').read_text().splitlines(),delimiter='|'))[1:]
def expand(profile,enable=(),disable=()):
 flags=set(profiles[profile].split()).union(enable).difference(disable)
 allflags=set(row[1] for row in rules())
 unknown=(set(enable)|set(disable))-allflags
 if unknown:raise ValueError('Неизвестны модули '+str(unknown))
 if not set(base.split())<=flags:raise ValueError('Профили предназначены для говорящего персонажа со взглядом')
 if 'animal' in flags and 'ears' in flags:raise ValueError('Выберите один комплект ушей либо адаптируйте план гибрида вручную')
 for f,need in deps.items():
  if f in flags and need not in flags:raise ValueError(f+' требует '+need)
 parts=[]
 for s,f,z,id,shape,parent,joint,drive,check in rules():
  if f not in flags:continue
  for side in ('L','R') if '*' in id else ('',):
   id2=id.replace('*',side)
   parts.append(dict(id=id2,stage=int(s),module=f,priority='ядро' if f in base.split() else 'по условию',z=int(z),
       parent=parent.replace('*',side),shape=shape,overlap=joint,driver=drive.replace('*',side),accept=check,file='art/'+id2+'.png'))
 assert len({r['id'] for r in parts})==len(parts)
 return sorted(parts,key=lambda r:r['z']),sorted(flags),sorted(allflags-flags)
def plan(profile,output,enable=(),disable=()):
 parts,flags,options=expand(profile,enable,disable)
 if output.exists() and any(output.iterdir()):raise ValueError('Нужен новый каталог, предыдущая версия сохранена')
 output.mkdir(parents=True,exist_ok=True)
 steps=[dict(step=i,skill='litsedey-'+n,ids=[p['id'] for p in parts if p['stage']==i],evidence=proofs[i-1]) for i,n in enumerate(stages,1)]
 doc=dict(version=1,profile=profile,features=flags,optional=options,canvas=None,parts=parts,steps=steps)
 (output/'manifest.json').write_text(json.dumps(doc,ensure_ascii=False,indent=2)+'\n')
 with (output/'parts.csv').open('w',encoding='utf-8-sig',newline='') as fh:
  w=csv.DictWriter(fh,fieldnames=parts[0]);w.writeheader();w.writerows(parts)
 for step in steps:assert (here.parent/step['skill']/'SKILL.md').is_file(),step
 print(profile,len(parts),'→',output)
def digest(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def route(root,record=None,proof=None,note=None):
 root=root.resolve();mf=root/'manifest.json';doc=json.loads(mf.read_bytes())
 for i,key in enumerate(stages,1):
  step=doc['steps'][i-1]
  assert step['skill']=='litsedey-'+key and step['step']==i
  receipt=root/f'{i:02d}-done.json'
  if receipt.exists():
   x=json.loads(receipt.read_bytes())
   f=(root/x['proof']).resolve()
   if root not in f.parents or not f.is_file() or x['sha256']!=digest(f) or x['manifest']!=digest(mf) or x['step']!=i:
    raise ValueError(f'Этап {i} устарел. Перепроверьте изменения и создайте версию в новой папке.')
   continue
  if record is None:
   print(json.dumps({**step,'read':str(here.parent/step['skill']/'SKILL.md')},ensure_ascii=False,indent=2))
   return i
  if record!=i:raise ValueError('Следующий этап '+str(i))
  if not note or not proof:raise ValueError('Укажите --proof и --note с наблюдением')
  f=(root/proof).resolve()
  if root not in f.parents or not f.is_file() or not f.stat().st_size or f==mf or f.name in ['parts.csv'] or f.name.endswith('-done.json'):
   raise ValueError('Нужен файл результата этого этапа внутри проекта')
  with receipt.open('x') as out:json.dump(dict(step=i,proof=str(f.relative_to(root)),sha256=digest(f),note=note,manifest=digest(mf)),out,ensure_ascii=False,indent=2)
  record=None
 if record is not None:raise ValueError('Все этапы уже пройдены')
 print('Девять этапов отмечены. Решение о качестве хранится в проверке 09.')
 return 10
if __name__=='__main__':
 cli=argparse.ArgumentParser();cmd=cli.add_subparsers(dest='cmd',required=True)
 a=cmd.add_parser('plan');a.add_argument('profile',choices=profiles);a.add_argument('out',type=Path);a.add_argument('--add',nargs='+',default=[]);a.add_argument('--drop',nargs='+',default=[])
 for action in ('next','done'):
  a=cmd.add_parser(action);a.add_argument('out',type=Path)
  if action=='done':
   a.add_argument('stage',type=int);a.add_argument('--proof',required=True);a.add_argument('--note',required=True)
 args=cli.parse_args()
 try:
  if args.cmd=='plan':plan(args.profile,args.out,args.add,args.drop);route(args.out)
  elif args.cmd=='next':route(args.out)
  else:route(args.out,args.stage,args.proof,args.note)
 except (ValueError,OSError) as exc:cli.error(str(exc))
