"""Refinements measured for the published Pink Sakura gesture revision."""
import ctypes as C
import numpy as np
from .model import deform

def refine_sakura(project, core, config):
    ids=core['pids']
    pindex={p:i for i,p in enumerate(ids)}
    dindex={name:i for i,name in enumerate(core['dids'])}
    counts=core['arr']('ParameterKeyCounts',core['I'],len(ids))
    keys=core['bind']('csmGetParameterKeyValues',C.POINTER(C.POINTER(core['F'])),[core['P']])(core['model'])
    def anchors(pid):
        i=pindex[pid]
        return list(keys[i][:counts[i]])
    def sample(settings):
        for i,pid in enumerate(ids):
            core['values'][i]=settings.get(pid,core['defs'][i])
        core['update'](core['model'])
        return core['snapshot']()
    layers=project['layers']
    for pid in ('ParamEyeLOpen','ParamEyeROpen','ParamHandRForm'):
        axis=anchors(pid)
        states=[sample({pid:v}) for v in axis]
        for l in layers:
            i=dindex[l['id']]
            if pid in l.get('opacity_keys',{}):
                l['opacity_keys'][pid]=[dict(value=v,opacity=float(s[1][i])) for v,s in zip(axis,states)]
            if pid in l['keys']:
                rest=np.array(l['vertices'])
                l['keys'][pid]=[dict(value=v,delta=(s[0][i].reshape(-1,2)*[1024,-1024]+[512,768]-rest).round(5).tolist()) for v,s in zip(axis,states)]
    lift,pose,form='ParamArmRLift','ParamArmRPose','ParamHandRForm'
    # Each sprite has one opaque hand drawing. Measure the sleeve and wrist
    # together with that drawing active, including intermediate lift values.
    for l in layers:
        alphas=l.get('opacity_keys',{}).get(form)
        has_sleeve_path=any(c['parameters']==[lift,pose] for c in l.get('combinations',[]))
        if not alphas and not has_sleeve_path:continue
        visible=max(alphas,key=lambda k:k['opacity'])['value'] if alphas else 0
        combos=l.setdefault('combinations',[])
        combos[:]=[c for c in combos if c['parameters']!=[lift,pose]]
        records=[]
        for height in anchors(lift):
            for gesture in (0,.5,1,1.5,2):
                settings={lift:height,pose:gesture,form:visible}
                states=sample(settings)
                params=[dict(q,value=settings.get(q['id'],q['default'])) for q in project['parameters']]
                expected=states[0][dindex[l['id']]].reshape(-1,2)*[1024,-1024]+[512,768]
                delta=expected-deform(l,params)
                records.append(dict(values=[height,gesture],delta=delta.round(5).tolist()))
        combos.append(dict(parameters=[lift,pose],keys=records))
    groups={g['id']:g for g in project['physics']}
    for setting in config['PhysicsSettings']:
        if [i['Source']['Id'] for i in setting['Input']]!=['ParamAngleZ']:continue
        output,=setting['Output']
        particle=setting['Vertices'][output['VertexIndex']]
        angle=setting['Normalization']['Angle']
        groups[setting['Id']]['angular_particle']=dict(radius=particle['Radius'],mobility=particle['Mobility'],
            delay=particle['Delay'],acceleration=particle['Acceleration'],scale=output['Scale'],
            degrees=angle['Maximum'],threshold=.001*setting['Normalization']['Position']['Maximum'])
    return project
