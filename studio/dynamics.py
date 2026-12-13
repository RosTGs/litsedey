"""Geometry and scalar controls corresponding to web/dynamics.js."""
import math

RAD=math.pi/180

def clamp(x,a=0,b=1):
    return min(b,max(a,x))

def smooth(x):
    x=clamp(x)
    return x*x*(3-2*x)

def mix(a,b,x):
    return a+(b-a)*x

def validate(p,params,number):
    groups={g['output']:g for g in p.get('physics',[])}
    seen=set()
    ids=set()
    def check(ok,message='Некорректная привязка костей или упругости'):
        if not ok:
            raise ValueError(message)
    def pair(point,lo=-16384,hi=16384):
        return isinstance(point,list) and len(point)==2 and all(number(v,lo,hi) for v in point)
    for n in p['layers']+p.get('deformers',[]):
        items=n.get('dynamics',[])
        check(isinstance(items,list) and len(items)<=16)
        for d in items:
            check(p.get('feature_version',0)>=7 and n.get('type')!='rotation')
            check(isinstance(d,dict) and isinstance(d.get('id'),str) and 0<len(d['id'])<=100 and d['id'] not in ids)
            ids.add(d['id'])
            check(isinstance(d.get('name'),str) and 0<len(d['name'])<=100)
            kind=d.get('kind')
            check(kind in ('strip','chain','soft'))
            keys=d.get('outputs')
            check(isinstance(keys,list) and 1<=len(keys)<=64)
            for k in keys:
                check(isinstance(k,str) and k in groups and k not in seen and groups[k].get('response')=='inertia'
                      and (params[k]['min'],params[k]['default'],params[k]['max'])==(-1,0,1),
                      'Каждая кость требует собственного выхода инерции от −1 до +1')
                seen.add(k)
            check(isinstance(d.get('axes'),list) and len(d['axes'])==2 and all(isinstance(k,str) and k in params and k not in groups for k in d['axes']))
            check(number(d.get('gain'),0,2) and number(d.get('curve'),.2,4))
            if kind=='soft':
                check(d.get('mode')=='elastic' and len(keys)%2==0 and 4<=len(keys)<=16)
                check(pair(d.get('center')) and pair(d.get('radii'),2,8192))
                bounds={'travel':(0,512),'rotation':(-180,180),'pressure':(0,1),'radial':(0,1),'falloff':(1,4)}
            else:
                check(d.get('mode') in ('spring','pendulum','wave','ik','fk') and pair(d.get('aim'),-1,1))
                if 'bias' in d:
                    check(isinstance(d['bias'],list) and len(d['bias'])==len(keys) and all(number(v,-1,1) for v in d['bias']))
                if kind=='strip':
                    check('strand' in n and keys==[a['id'] for a in n['strand']['links']])
                else:
                    points=d.get('points')
                    check(isinstance(points,list) and len(points)==len(keys)+1 and all(pair(v) for v in points)
                          and all(math.dist(a,b)>=1 for a,b in zip(points,points[1:])), 'Проверьте длину и число костей')
                bounds={'bend':(.1,90),'pin':(0,1),'inertia':(0,1),'wave':(0,1),'speed':(0,6),
                        'phase':(-1,1),'delay':(-3,3),'gravity':(0,5),'reach':(.01,2),'control':(0,1)}
            check(all(number(d.get(k),lo,hi) for k,(lo,hi) in bounds.items()))

def frame(n,d):
    if d['kind']=='strip':
        s=n['strand']
        pts=[n['vertices'][(s['start']+s['stride']*i)*s['columns']+s['columns']//2] for i in range(len(s['links'])+1)]
        maxima=[a['degrees']*RAD for a in s['links']]
    else:
        pts=d['points']
        maxima=[d['bend']*RAD]*(len(pts)-1)
    lengths=[]; angles=[]; arcs=[0.]
    for a,b in zip(pts,pts[1:]):
        lengths.append(math.dist(a,b))
        arcs.append(arcs[-1]+lengths[-1])
        angles.append(math.atan2(b[1]-a[1],b[0]-a[0]))
    return pts,angles,lengths,maxima,arcs

def chain(n,d,out,values):
    pts,angles,lengths,maxima,arcs=frame(n,d)
    offsets=[]; dst=[pts[0]]
    for i,k in enumerate(d['outputs']):
        a=values.get(k,0)*maxima[i]
        if i and d['mode']=='fk': a+=offsets[-1]
        offsets.append(a)
        dst.append([dst[i][0]+lengths[i]*math.cos(angles[i]+a),dst[i][1]+lengths[i]*math.sin(angles[i]+a)])
    if not any(offsets):return
    ox,oy=pts[0]
    vx,vy=pts[-1][0]-ox,pts[-1][1]-oy
    den=max(1e-8,vx*vx+vy*vy)
    axial=[((x-ox)*vx+(y-oy)*vy)/den for x,y in pts]
    monotone=all(b>a+1e-5 for a,b in zip(axial,axial[1:]))
    for j,(x,y) in enumerate(n['vertices']):
        k=0;t=0
        if monotone:
            u=((x-ox)*vx+(y-oy)*vy)/den
            if u<=0:continue
            while k+1<len(lengths) and u>axial[k+1]:k+=1
            t=clamp((u-axial[k])/(axial[k+1]-axial[k]))
        else:
            best=math.inf
            for i,l in enumerate(lengths):
                a,b=pts[i];dx,dy=pts[i+1][0]-a,pts[i+1][1]-b
                v=clamp(((x-a)*dx+(y-b)*dy)/(l*l))
                dist=(x-a-v*dx)**2+(y-b-v*dy)**2
                if dist<best: best,k,t=dist,i,v
        u=(arcs[k]+lengths[k]*t)/arcs[-1]
        weight=smooth(u/max(.001,d['pin']))
        s=clamp(k+t-.5,0,len(lengths)-1);i=int(s)
        a=mix(offsets[i],offsets[min(i+1,len(offsets)-1)],s-i)
        c,r=math.cos(a),math.sin(a)
        dx=x-mix(pts[k][0],pts[k+1][0],t)
        dy=y-mix(pts[k][1],pts[k+1][1],t)
        out[j][0]+=weight*(mix(dst[k][0],dst[k+1][0],t)+c*dx-r*dy-x)
        out[j][1]+=weight*(mix(dst[k][1],dst[k+1][1],t)+r*dx+c*dy-y)

def tissue(node,d,out,values):
    cx,cy=d['center'];rx,ry=d['radii']
    v=[values.get(k,0) for k in d['outputs']]
    if not any(v):return
    n=len(v)//2
    c,s=math.cos(d['rotation']*RAD),math.sin(d['rotation']*RAD)
    for j,(x,y) in enumerate(node['vertices']):
        u=((x-cx)*c+(y-cy)*s)/rx
        w=(-(x-cx)*s+(y-cy)*c)/ry
        r2=u*u+w*w
        if r2>=1:continue
        f=clamp(mix((w+1)/2,math.sqrt(r2),d['radial']))*(n-1)
        i=min(n-2,int(f));t=smooth(f-i);m=2*i
        dx=mix(v[m],v[m+2],t);dy=mix(v[m+1],v[m+3],t)
        scale=d['travel']*(1-r2)**d['falloff']
        ax=scale*(dx+d['pressure']*u*(2*w*dy+.45*(v[m+1]-v[m+3])))
        ay=scale*(dy+d['pressure']*w*(2*u*dx+.45*(v[m]-v[m+2])))
        out[j][0]+=c*ax-s*ay
        out[j][1]+=s*ax+c*ay

def skin(node,out,params):
    values={q['id']:q['value']-q['default'] for q in params}
    for d in node['dynamics']:
        if d['kind']=='soft':tissue(node,d,out,values)
        if d['kind']=='chain':chain(node,d,out,values)
    return out

def inverse(f,goal,caps):
    pts,base,lengths,maxima,arcs=f
    n=len(caps);angles=[0.]*n
    damp=(arcs[-1]*.012)**2
    for step in range(16):
        x,y=pts[0];xx=yy=damp;xy=0
        jx=[];jy=[]
        for j in range(n):
            angle=base[j]+angles[j]
            a,b=lengths[j]*math.cos(angle),lengths[j]*math.sin(angle)
            x+=a;y+=b;jx.append(-b);jy.append(a)
            if not caps[j]:continue
            xx+=b*b;xy-=a*b;yy+=a*a
        dx,dy=goal[0]-x,goal[1]-y
        if math.hypot(dx,dy)<.002:break
        det=xx*yy-xy*xy
        u,v=(yy*dx-xy*dy)/det,(xx*dy-xy*dx)/det
        largest=max(abs(jx[j]*u+jy[j]*v) for j in range(n))
        straight=(xx-damp)*(yy-damp)-xy*xy<1e-10*(xx+yy)**2
        bend=not step and straight and math.dist(pts[0],goal)<arcs[-1]-.001 and n>1
        scale=min(.85,.18/max(1e-8,largest))
        for j in range(n):
            update=.08*(j/(n-1)-.5) if bend else scale*(jx[j]*u+jy[j]*v)
            angles[j]=clamp(angles[j]+update,-caps[j],caps[j])
    return angles

def configure(p,indices,ids):
    drivers={};solves=[]
    for node in p['layers']+p.get('deformers',[]):
        for d in node.get('dynamics',[]):
            f=frame(node,d) if d['kind']!='soft' else None
            members=[indices.get(k) for k in d['outputs']]
            for i,index in enumerate(members):
                if index is None:continue
                t=(i//2)/(len(members)//2-1) if f is None else i/max(1,len(members)-1)
                drivers[index]=(d,t,i,f)
            if d['mode']=='ik':
                ids.update(d['axes'])
                solves.append((f,d,members))
    return drivers,solves

def solve_ik(solves,groups,inputs,row):
    for f,d,members in solves:
        goal=[f[0][-1][i]+f[4][-1]*d['reach']*(d['aim'][i]+d['control']*inputs[k]) for i,k in enumerate(d['axes'])]
        caps=[0 if j is None else abs(f[3][i])*min(groups[j].get('limit',1),abs(groups[j]['strength'])*d['gain']) for i,j in enumerate(members)]
        angles=inverse(f,goal,caps)
        for i,j in enumerate(members):
            if j is not None:row[j]=angles[i]/f[3][i] if f[3][i] else 0.

def pendulum(driver,g,x,v,direct,goal):
    d,t,i,f=driver
    scale=max(.02,abs(f[3][i]));orientation=f[1][i]
    w=math.tau*g['frequency']
    gravity=d['gravity']*980/max(8,f[2][i])
    accel=w*w*(goal-x)-gravity*(math.cos(orientation)-math.cos(orientation+(x-direct)*scale))/scale
    v=(v+accel/120)/(1+2*g['damping']*w/120)
    return x+v/120,v

def offset(driver,lag,direct,time):
    d,t,i,_=driver
    if d['mode']=='fk':return (direct+(d['bias'][i] if 'bias' in d else 0))*d['gain']
    if d['mode']=='wave':
        return d['gain']*(lag*d['inertia']+d['wave']*(.2+.8*t)*math.sin(math.tau*(time*d['speed']+d['phase']-d['delay']*t)))
    return lag*d['gain']
