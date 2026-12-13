"""Sample a local Cubism runtime into editable Litsedey meshes."""
import os
import ctypes as C
import json
import sys
import shutil
from tempfile import TemporaryDirectory
from pathlib import Path
import numpy as np
from PIL import Image

import argparse
parser=argparse.ArgumentParser(description='Import a Cubism runtime using locally installed macOS Cubism Core')
parser.add_argument('manifest',type=Path)
parser.add_argument('output',type=Path)
parser.add_argument('--study',action='store_true')
parser.add_argument('--reference',action='store_true',help='Adapt sample model size, part tracks and multiply layers for study')
args=parser.parse_args()
out=args.output.resolve()
out.mkdir(parents=True,exist_ok=True)
rt=args.manifest.resolve().parent
src=rt.parent
refs=json.loads(args.manifest.read_text())['FileReferences']
def source_asset(name):
    file=(rt/name).resolve()
    if not file.is_relative_to(rt) or not file.is_file():
        raise ValueError('Отсутствует ресурс модели или путь выходит за каталог')
    return file
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from studio.model import new_project
from studio.storage import Store
core = os.getenv('LITSEDEY_CUBISM_CORE') or next((str(path) for path in sorted(Path('/Applications').glob('Live2D Cubism */res/libLive2DCubismCoreJNI.dylib'), reverse=True)), None)
if not core: raise ValueError('Установите Cubism или укажите LITSEDEY_CUBISM_CORE')
lib=C.CDLL(core)
P=C.c_void_p; I=C.c_int; U=C.c_uint; F=C.c_float

def bind(name,result,args):
 f=getattr(lib,name);f.restype=result;f.argtypes=args;return f

def aligned(size,alignment):
 keep=C.create_string_buffer(size+alignment)
 addr=(C.addressof(keep)+alignment-1)&~(alignment-1)
 return keep,addr

raw=source_asset(refs["Moc"]).read_bytes()
if raw[:4]!=b'MOC3': raise ValueError('Ожидается файл MOC3')
keep_moc,addr=aligned(len(raw),64)
C.memmove(addr,raw,len(raw))
if not bind('csmHasMocConsistency',I,[P,U])(addr,len(raw)): raise ValueError('Core отклонил MOC3')
moc=bind('csmReviveMocInPlace',P,[P,U])(addr,len(raw))
if not moc:raise ValueError('Core could not revive MOC3')
size=bind('csmGetSizeofModel',U,[P])(moc)
keep_model,model_addr=aligned(size,16)
model=bind('csmInitializeModelInPlace',P,[P,P,U])(moc,model_addr,size)
if not model:raise ValueError('Core could not initialize model')
update=bind('csmUpdateModel',None,[P]);update(model)

def count(kind):return bind('csmGet'+kind+'Count',I,[P])(model)
def arr(name,typ,n):return list(bind('csmGet'+name,C.POINTER(typ),[P])(model)[:n])
np_=count('Parameter');nd=count('Drawable');nparts=count('Part')
from studio.model import MAX_LAYERS, MAX_PARAMETERS
if np_>MAX_PARAMETERS or nd>MAX_LAYERS: raise ValueError('Модель превышает лимит проекта')
pids=[s.decode() for s in arr('ParameterIds',C.c_char_p,np_)]
dids=[s.decode() for s in arr('DrawableIds',C.c_char_p,nd)]
partids=[s.decode() for s in arr('PartIds',C.c_char_p,nparts)]
mins=arr('ParameterMinimumValues',F,np_);maxs=arr('ParameterMaximumValues',F,np_);defs=arr('ParameterDefaultValues',F,np_)
values=bind('csmGetParameterValues',C.POINTER(F),[P])(model)
vc=arr('DrawableVertexCounts',I,nd);ic=arr('DrawableIndexCounts',I,nd)
if sum(vc)>80000 or sum(ic)>600000: raise ValueError('Слишком плотная модель')
mc=arr('DrawableMaskCounts',I,nd)
masks=bind('csmGetDrawableMasks',C.POINTER(C.POINTER(I)),[P])(model)
flags=arr('DrawableConstantFlags',C.c_ubyte,nd)
parents=arr('PartParentPartIndices',I,nparts)
positions=bind('csmGetDrawableVertexPositions',C.POINTER(C.POINTER(F)),[P])
def snapshot():
 ptrs=positions(model)
 coords=[np.ctypeslib.as_array(ptrs[i],shape=(n*2,)).copy() if n else np.empty(0) for i,n in enumerate(vc)]
 return coords,arr('DrawableOpacities',F,nd),arr('DrawableDrawOrders',I,nd)
for i,v in enumerate(defs):values[i]=v
update(model);baseline=snapshot()
canvas=(F*2)(); origin=(F*2)(); ppu=F()
bind('csmReadCanvasInfo',None,[P,C.POINTER(F),C.POINTER(F),C.POINTER(F)])(model,canvas,origin,C.byref(ppu))
if args.reference:
    scale=min(1,1600/max(canvas))
    for j in range(2):
        canvas[j]*=scale
        origin[j]*=scale
    ppu.value*=scale
def pixels(flat):
    return flat.reshape(-1,2).astype(float)*[ppu.value,-ppu.value]+list(origin)
def as_points(points):
    return points.round(5).tolist()
p=new_project(('Pink Sakura · учебный риг' if args.study else args.manifest.name.split('.model3')[0]+' · учебный риг')[:120],*map(round,canvas))
p['parameters']=[dict(id=k,name=k,min=a,max=b,default=d,value=d) for k,a,b,d in zip(pids,mins,maxs,defs)]
scratch=TemporaryDirectory(prefix='litsedey-runtime-')
store=Store(Path(scratch.name)/'workspace')
Image.MAX_IMAGE_PIXELS=8192**2
textures = refs['Textures']
if not 1 <= len(textures) <= 16 or any((int(flag)&3) not in ((0,2) if args.reference else (0,)) for flag in flags):
    raise ValueError('Поддерживаются до 16 атласов и обычное смешивание')
texture_ids = arr('DrawableTextureIndices',C.c_int,nd)
atlas_id = None
pos,opacity,_=snapshot()
order=arr('RenderOrders' if args.reference else 'DrawableDrawOrders',C.c_int,nd)
uv=bind('csmGetDrawableVertexUvs',C.POINTER(C.POINTER(F)),[P])(model)
indices=bind('csmGetDrawableIndices',C.POINTER(C.POINTER(C.c_ushort)),[P])(model)

layers=[]
for i in np.argsort(order):
    i=int(i)
    if not vc[i] or not ic[i]: continue
    if texture_ids[i] != atlas_id:
        atlas_id = texture_ids[i]
        if not 0 <= atlas_id < len(textures): raise ValueError('Отсутствует атлас')
        with Image.open(source_asset(textures[atlas_id])) as source:
            if max(source.size)>8192: raise ValueError('Атлас больше 8192 px')
            atlas=source.convert('RGBA')
    vertices=pixels(pos[i])
    tex=np.array(uv[i][:len(vertices)*2]).reshape(-1,2)
    tex[:,1]=1-tex[:,1]
    tex*=atlas.size
    lo=np.maximum(0,np.floor(tex.min(axis=0)).astype(int)-2)
    hi=np.minimum(atlas.size,np.ceil(tex.max(axis=0)).astype(int)+2)
    crop=atlas.crop((*lo,*hi))
    crop.thumbnail((4096,4096),Image.Resampling.LANCZOS)
    asset=store.put_image(crop)
    triangles=np.array(indices[i][:ic[i]]).reshape(-1,3)
    # Split only if necessary to respect editor topology limits.
    chunks=[triangles] if len(vertices)<=4096 and len(triangles)<=8192 else np.array_split(triangles,int(np.ceil(len(triangles)/300)))
    for n,chunk in enumerate(chunks):
        use,reverse=np.unique(chunk,return_inverse=True)
        layer=dict(id=dids[i]+(f'-{n}' if len(chunks)>1 else ''),name=dids[i],asset=asset,visible=True,opacity=min(1,max(0,float(opacity[i]))),vertices=as_points(vertices[use]),uv=np.clip((tex[use]-lo)/(hi-lo),0,1).tolist(),triangles=reverse.reshape(-1,3).tolist(),keys={})
        p['layers'].append(layer)
        layers.append((i,use,layer))
for i,use,layer in layers:
    maskids=list(masks[i][:mc[i]])
    layer['masks']=[l['id'] for j,_,l in layers if j in maskids]
    layer['mask_invert']=bool(flags[i]&8)
# Core exposes Part ancestry, while authoring warp control points are absent.
# Use neutral rotation handles to make the recovered group tree editable.
part_index=arr('DrawableParentPartIndices',I,nd)
p['deformers']=[]
for n,part in enumerate(partids):
    points=[pixels(pos[i]) for i in range(nd) if part_index[i]==n and vc[i]]
    pivot=np.mean(np.vstack(points),axis=0).tolist() if points else list(origin)
    if args.study and part=='PartHead':pivot=[500,323]
    if args.study and part=='PartBody':pivot=[500,564]
    p['deformers'].append(dict(id='group-'+part,name=part,type='rotation',rotation_mode='polar',
        vertices=[pivot,[pivot[0]+32,pivot[1]]],parent='group-'+partids[parents[n]] if parents[n]>=0 else None,keys={}))
for i,_,layer in layers:
    if part_index[i]>=0:layer['parent']='group-'+partids[part_index[i]]
for idx,pid in enumerate(pids):
    samples=sorted(set(np.linspace(mins[idx],maxs[idx],9).tolist()+[defs[idx]]))
    if pid=='ParamHandRForm':
        samples=sorted(set(samples+[0.5,1,1.5,2,2.5]))
    states=[]
    for value in samples:
        values[idx]=value
        update(model)
        states.append(snapshot())
    values[idx]=defs[idx]
    update(model)
    for i,use,layer in layers:
        deltas=[pixels(s[0][i])[use]-pixels(pos[i])[use] for s in states]
        if max(np.abs(d).max() for d in deltas)>.0001:
            layer['keys'][pid]=[dict(value=v,delta=as_points(d)) for v,d in zip(samples,deltas) if v!=defs[idx]]
        alphas=[min(1,max(0,float(s[1][i]))) for s in states]
        if max(alphas)-min(alphas)>1e-5:
            layer['opacity']=1
            layer.setdefault('opacity_keys',{})[pid]=[dict(value=v,opacity=a) for v,a in zip(samples,alphas)]
if args.reference:
    mask_sources={mid for _,_,l in layers for mid in l['masks']}
    for _,_,l in layers:
        if l['id'] in mask_sources and l['opacity']==0 and not l.get('opacity_keys'):
            l.update(mask_only=True,opacity=1)
        # Ren's offscreen hair shadow obscures facial features in normal blending.
        if l.get('parent')=='group-PartHairShadowOut' and l['id']=='ArtMesh197':
            l['visible']=False
# Retain cross-axis residuals around the hand poses and key facial combinations.
from studio.model import deform, layer_opacity
from studio.rig import combination_delta
pairs=[('ParamArmRLift','ParamArmRPose',9,9),('ParamArmRLift','ParamHandRWave',3,3),('ParamArmRLift','ParamHandRForm',5,7),('ParamArmRPose','ParamHandRForm',5,7),
       ('ParamMouthForm','ParamMouthOpenY',5,5),('ParamAngleX','ParamAngleY',3,3),
       ('ParamAngleX','ParamEyeLOpen',3,3),('ParamAngleX','ParamEyeROpen',3,3),
       ('ParamEyeBallX','ParamEyeLOpen',3,3),('ParamEyeBallX','ParamEyeROpen',3,3)]
for a,b,na,nb in pairs:
    if a not in pids or b not in pids: continue
    ia,ib=pids.index(a),pids.index(b)
    records=[[] for _ in layers]
    for x in np.linspace(mins[ia],maxs[ia],na):
        for y in np.linspace(mins[ib],maxs[ib],nb):
            if x==defs[ia] or y==defs[ib]: continue
            values[ia],values[ib]=x,y
            update(model)
            combined=snapshot()[0]
            for n,(i,use,l) in enumerate(layers):
                # Work in final mesh coordinates; subtract the two isolated shapes.
                if not (a in l['keys'] or b in l['keys']): continue
                channels=[dict(p['parameters'][ia],value=x),dict(p['parameters'][ib],value=y)]
                expected=deform(dict(l,combinations=[]),channels)
                residual=pixels(combined[i])[use]-expected
                if abs(residual).max()>.01:
                    records[n].append(dict(values=[x,y],delta=as_points(residual)))
    values[ia],values[ib]=defs[ia],defs[ib]
    update(model)
    for record,(_,_,l) in zip(records,layers):
        if record:l.setdefault('combinations',[]).append(dict(parameters=[a,b],keys=record))
if args.study:
    (out/'screenshots').mkdir(exist_ok=True)
    states={'neutral':{},'winkTurn':{'ParamAngleX':30,'ParamEyeLOpen':0,'ParamEyeBallX':1},
            'smile':{'ParamMouthForm':1,'ParamMouthOpenY':.75},
            'wave':{'ParamArmRLift':1,'ParamArmRPose':2,'ParamHandRForm':3,'ParamHandRWave':1}}
    metrics={}
    for name,state in states.items():
        params=[dict(q,value=state.get(q['id'],q['default'])) for q in p['parameters']]
        for n,q in enumerate(params):values[n]=q['value']
        update(model)
        actual,alpha,orders=snapshot()
        exact={}
        errors=[]
        for i,use,l in layers:
            target=pixels(actual[i])[use]
            err=np.linalg.norm(np.array(deform(l,params))-target,axis=1)
            errors.append(dict(layer=l['id'],max_px=float(err.max()),rms_px=float(np.sqrt(np.mean(err**2))),
                               alpha_error=abs(layer_opacity(l,params)-alpha[i])))
            exact[l['id']]=dict(vertices=as_points(target),opacity=alpha[i],order=orders[i])
        metrics[name]=errors
        (out/'screenshots'/(name+'-core.json')).write_text(json.dumps(exact))
    (out/'pose-errors.json').write_text(json.dumps(metrics,indent=2))
p['expressions']=[]
from studio.performance_import import expression, apply_motion
for item in refs.get('Expressions',[]):
    p['expressions'].append(expression(json.loads(source_asset(item['File']).read_text()),item['Name']))
motions=refs.get('Motions',{})
p['clips']={}
if args.reference:
    listed={item['File'] for entries in motions.values() for item in entries}
    for path in sorted((rt/'motions').glob('*.motion3.json')):
        rel=str(path.relative_to(rt))
        if rel not in listed:
            motions.setdefault('Extra',[]).append({'File':rel})
    def part_tracks(doc):
        doc['Curves']=[c for c in doc['Curves'] if c['Target']!='PartOpacity' or c['Id'] in partids]
        for curve in doc['Curves']:
            target,key=curve['Target'],curve['Id']
            if target=='Parameter':continue
            if target=='PartOpacity' and key in partids:
                part=partids.index(key)
            elif (target,key)==('Model','Opacity'):
                part=None
            else:raise ValueError((target,key))
            pid='Visibility_'+key
            curve.update(Target='Parameter',Id=pid)
            if any(q['id']==pid for q in p['parameters']):continue
            default=curve['Segments'][1]
            p['parameters'].append(dict(id=pid,name=key,min=0,max=1,default=default,value=default))
            for i,_,layer in layers:
                ancestor=part_index[i]
                while ancestor>=0 and ancestor!=part:
                    ancestor=parents[ancestor]
                if part is None or ancestor==part:
                    layer.setdefault('opacity_keys',{})[pid]=[dict(value=v,opacity=v) for v in (0,1)]

for group,entries in motions.items():
    for index,item in enumerate(entries):
        name=group if len(entries)==1 else f'{group} {index+1}'
        clip={}
        doc=json.loads(source_asset(item['File']).read_text())
        if args.reference:part_tracks(doc)
        apply_motion(clip,doc)
        if args.reference:
            for q in p['parameters']:
                for k in clip['tracks'].get(q['id'],[]):
                    k['value']=min(q['max'],max(q['min'],k['value']))
                    clip['duration']=max(clip['duration'],k['time'])
            for pid,keys in clip['tracks'].items():
                reduced=[]
                for k in keys:
                    if len(reduced)>=2 and reduced[-2]['value']==reduced[-1]['value']==k['value']:
                        reduced.pop()
                    reduced.append(k)
                clip['tracks'][pid]=reduced
        clip.pop('timeline')
        p['clips'][name]=clip
if p['clips']:
    name='Idle' if 'Idle' in p['clips'] else next(iter(p['clips']))
    p.update(p['clips'][name],active_clip=name)
if refs.get('Physics'):
    physics=json.loads(source_asset(refs['Physics']).read_text())
    p['physics']=[]
    for g in physics['PhysicsSettings']:
        dest=g['Output'][0]
        v=g['Vertices'][dest['VertexIndex']]
        inputs=[dict(id=i['Source']['Id'],weight=i['Weight']/100*(-1 if i['Reflect'] else 1)) for i in g['Input']]
        p['physics'].append(dict(id=g['Id'],name=g['Id'],input=inputs[0]['id'],inputs=inputs,
            output=dest['Destination']['Id'],strength=min(2,abs(dest['Scale']))*(-1 if dest['Reflect'] else 1),
            frequency=min(10,1/max(.1,v['Delay'])),damping=max(.1,1-v['Mobility']/2),enabled=True))
import hashlib
if refs.get('Physics') and hashlib.sha256(raw).hexdigest()=='4ce948a92454589668b24caf3d928362a5251d3e415e0733ec5356e01f4fa745':
    from studio.sakura import refine_sakura
    refine_sakura(p,globals(),physics)
if args.study:
    from studio.rig import physics_frames
    import copy
    rapid=copy.deepcopy(p)
    rapid.update(duration=1.5,tracks={'ParamAngleZ':[dict(time=t,value=v) for t,v in [(0,0),(.15,30),(.27,-30),(.4,0),(1.5,0)]]})
    times=np.linspace(0,1.5,181)
    frames=list(physics_frames(rapid,times))
    (out/'rapid-motion.json').write_text(json.dumps([dict(time=t,angle=f['ParamAngleZ'],hair=f['ParamFrontHairSideLSwing'],bow=f['ParamBowSwing']) for t,f in zip(times,frames)]))
notices = [out/'ATTRIBUTION.md'] if args.reference else [rt/'ATTRIBUTION.md', rt/'ASSET-LICENSE.md']
p['attribution'] = '\n\n'.join(f.read_text() for f in notices if f.is_file())
if args.study:
    p['attribution'] = (out/'ATTRIBUTION.md').read_text()+'\n\n'+p['attribution']
store.save(p)
bundle=store.path('exports',store.export(p,'bundle')['file'])
name=args.manifest.name[:-len('.model3.json')]
target=out/(name+'.l2dstudio.zip')
shutil.copyfile(bundle,target)
if args.study:
    import zipfile
    with zipfile.ZipFile(target,'a',zipfile.ZIP_DEFLATED) as z:
        for file in (out/'ATTRIBUTION.md',src/'LICENSE.md',src/'ATTRIBUTION.md'):
            z.write(file,'credits/'+('MODIFICATIONS.md' if file.parent==out else file.name))
    restored=Store(Path(scratch.name)/'reopen').import_bundle(target.read_bytes())
    assert restored['id']!=p['id']
scratch.cleanup()
print(target,flush=True)
