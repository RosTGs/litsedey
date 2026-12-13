'use strict';
// Pure geometry and curve functions are shared by the editor and Node tests.
const Flex=typeof module!=='undefined'?require('./dynamics.js'):(typeof DynamicsCore==='undefined'?null:DynamicsCore);
const Rig = (() => {
  function normalize(p){p.deformers??=[];if(!p.tracks){p.tracks=Object.fromEntries(p.parameters.map(q=>[q.id,p.timeline.map(f=>({time:f.time,value:f.values[q.id],interpolation:'linear'}))]));}p.timeline=[];p.loop??=true;return p;}
  function delta(node,param){let keys=[...(node.keys[param.id]||[])];const zero=()=>node.vertices.map(()=>[0,0]);if(!keys.length)return zero();if(!keys.some(k=>k.value===param.default))keys.push({value:param.default,delta:zero()});keys.sort((a,b)=>a.value-b.value);const a=[...keys].reverse().find(k=>k.value<=param.value)||keys[0],b=keys.find(k=>k.value>=param.value)||keys.at(-1),t=a.value===b.value?0:(param.value-a.value)/(b.value-a.value);return a.delta.map((v,i)=>v.map((x,j)=>x*(1-t)+b.delta[i][j]*t));}
  function opacityFactor(node,q){const keys=[...(node.opacity_keys?.[q.id]||[])];if(!keys.length)return 1;if(!keys.some(k=>k.value===q.default))keys.push({value:q.default,opacity:1});keys.sort((a,b)=>a.value-b.value);const a=[...keys].reverse().find(k=>k.value<=q.value)||keys[0],b=keys.find(k=>k.value>=q.value)||keys.at(-1),t=a.value===b.value?0:(q.value-a.value)/(b.value-a.value);return a.opacity*(1-t)+b.opacity*t;}
  function opacity(node,params){return Math.max(0,Math.min(1,params.reduce((v,q)=>v*opacityFactor(node,q),node.opacity)));}
  function bindPoint(node,[x,y]){const [a,b,c,d,e,f]=node.bind||[1,0,0,1,0,0];return [a*x+c*y+e,b*x+d*y+f];}
  function polar(node,params){
    const [[cx,cy],[hx,hy]]=node.vertices,length=Math.hypot(hx-cx,hy-cy),angle=Math.atan2(hy-cy,hx-cx);
    if(length<1e-8)return local({...node,rotation_mode:'legacy'},params);
    let ox=cx,oy=cy,outAngle=angle,outLength=length;
    for(const q of params){
      const keys=[...(node.keys[q.id]||[])];if(!keys.length)continue;
      if(!keys.some(k=>k.value===q.default))keys.push({value:q.default,delta:[[0,0],[0,0]]});
      keys.sort((a,b)=>a.value-b.value);const forms=[];
      for(const k of keys){const [[dx,dy],[ex,ey]]=k.delta,vx=hx+ex-cx-dx,vy=hy+ey-cy-dy;let a=Math.atan2(vy,vx)-angle;
        while(a>Math.PI)a-=2*Math.PI;while(a< -Math.PI)a+=2*Math.PI;
        if(forms.length){while(a-forms.at(-1)[3]>Math.PI)a-=2*Math.PI;while(a-forms.at(-1)[3]< -Math.PI)a+=2*Math.PI;}
        forms.push([k.value,dx,dy,a,Math.hypot(vx,vy)/length]);}
      const a=[...forms].reverse().find(k=>k[0]<=q.value)||forms[0],b=forms.find(k=>k[0]>=q.value)||forms.at(-1),t=a[0]===b[0]?0:(q.value-a[0])/(b[0]-a[0]),v=a.slice(1).map((x,i)=>x*(1-t)+b[i+1]*t);
      ox+=v[0];oy+=v[1];outAngle+=v[2];outLength*=v[3];
    }
    const cs=combinationDelta(node,params);return [[ox,oy],[ox+outLength*Math.cos(outAngle),oy+outLength*Math.sin(outAngle)]].map((v,i)=>v.map((x,j)=>x+cs[i][j]));
  }
  // A ribbon is a regular strip of vertices. Rotate its cross sections about the
  // interpolated spine, preserving every rest length including on curved strips.
  function ribbon(node, vs, params){
    const {columns,start,stride,links}=node.strand, n=links.length;
    const center=i=>(start+i*stride)*columns+(columns>>1);
    const pos=[vs[center(0)]],angles=[];
    const values=new Map(params.map(q=>[q.id,q.value-q.default]));
    for(let i=0;i<n;i++){
      const a=center(i),b=center(i+1);
      const dx=node.vertices[b][0]-node.vertices[a][0],dy=node.vertices[b][1]-node.vertices[a][1];
      const length=Math.hypot(dx,dy),tx=vs[b][0]-vs[a][0],ty=vs[b][1]-vs[a][1];
      const bias=links[i].degrees*(values.get(links[i].id)??0)*Math.PI/180;
      const base=Math.atan2(dy,dx);
      const theta=(Math.hypot(tx,ty)>1e-6?Math.atan2(ty,tx):base)+bias;
      pos.push([pos[i][0]+length*Math.cos(theta),pos[i][1]+length*Math.sin(theta)]);
      let angle=theta-base;
      while(angle-(angles.at(-1)??0)>Math.PI)angle-=2*Math.PI;
      while(angle-(angles.at(-1)??0)<-Math.PI)angle+=2*Math.PI;
      angles.push(angle);
    }
    const lerp=(a,b,t)=>a+(b-a)*t;
    return vs.map(([x,y],j)=>{
      const u=Math.max(0,Math.min(n,(Math.floor(j/columns)-start)/stride)),i=Math.min(n-1,Math.floor(u)),f=u-i;
      const a=center(i),b=center(i+1);
      const dx=x-lerp(vs[a][0],vs[b][0],f),dy=y-lerp(vs[a][1],vs[b][1],f);
      const s=Math.max(0,Math.min(n-1,u-.5)),k=Math.floor(s);
      const angle=lerp(angles[k],angles[Math.min(k+1,n-1)],s-k),c=Math.cos(angle),r=Math.sin(angle);
      return [lerp(pos[i][0],pos[i+1][0],f)+c*dx-r*dy,lerp(pos[i][1],pos[i+1][1],f)+r*dx+c*dy];
    });
  }
  function local(node,params){if(node.type==='rotation'&&node.rotation_mode==='polar')return polar(node,params);const vs=node.vertices.map(v=>[...v]);for(const q of params){if(!node.keys[q.id]?.length||q.value===q.default&&!node.keys[q.id].some(k=>k.value===q.default))continue;const ds=delta(node,q);vs.forEach((v,i)=>{v[0]+=ds[i][0];v[1]+=ds[i][1];});}const cs=combinationDelta(node,params);vs.forEach((v,i)=>{v[0]+=cs[i][0];v[1]+=cs[i][1];});if(node.dynamics?.length)Flex.skin(node,vs,params);return node.strand?ribbon(node,vs,params):vs;}
  function combinationDelta(node,params,only=null){const result=node.vertices.map(()=>[0,0]);for(const combo of node.combinations||[]){if(only&&combo!==only)continue;const ranges=combo.parameters.map((pid,axis)=>{const q=params.find(q=>q.id===pid),anchors=[...new Set([q.min,q.default,q.max,...combo.keys.map(k=>k.values[axis])])].sort((a,b)=>a-b),a=[...anchors].reverse().find(v=>v<=q.value)??anchors[0],b=anchors.find(v=>v>=q.value)??anchors.at(-1),t=a===b?0:(q.value-a)/(b-a);return [[a,1-t],[b,t]];});for(const [x,wx] of ranges[0])for(const [y,wy] of ranges[1]){const k=combo.keys.find(k=>k.values[0]===x&&k.values[1]===y);if(k)result.forEach((v,i)=>{v[0]+=k.delta[i][0]*wx*wy;v[1]+=k.delta[i][1]*wx*wy;});}}return result;}
  function transform(d,[x,y],params){const vs=local(d,params);if(d.type==='rotation'){const [[px,py],[hx,hy]]=d.rest||d.vertices,[[cx,cy],[tx,ty]]=vs,bx=hx-px,by=hy-py,den=bx*bx+by*by,a=((tx-cx)*bx+(ty-cy)*by)/den,b=((ty-cy)*bx-(tx-cx)*by)/den;return bindPoint(d,[cx+a*(x-px)-b*(y-py),cy+b*(x-px)+a*(y-py)]);}const [bx,by,w,h]=d.bounds,nx=d.divisions_x??d.divisions,ny=d.divisions_y??d.divisions,fx=(x-bx)/w*nx,fy=(y-by)/h*ny,col=Math.max(0,Math.min(nx-1,Math.floor(fx))),row=Math.max(0,Math.min(ny-1,Math.floor(fy))),u=fx-col,v=fy-row,ids=[row*(nx+1)+col,row*(nx+1)+col+1,(row+1)*(nx+1)+col,(row+1)*(nx+1)+col+1],weights=[(1-u)*(1-v),u*(1-v),(1-u)*v,u*v];return bindPoint(d,[0,1].map(a=>ids.reduce((sum,i,j)=>sum+vs[i][a]*weights[j],0)));}
  function chain(node,p){const list=[];let parent=node.parent;while(parent){const d=p.deformers.find(d=>d.id===parent);if(!d||list.includes(d))throw Error('Повреждена иерархия');list.push(d);parent=d.parent;}return list;}
  function toWorld(node,point,p){point=bindPoint(node,point);for(const d of chain(node,p))point=transform(d,point,p.parameters);return point;}
  function world(node,p){return local(node,p.parameters).map(v=>toWorld(node,v,p));}
  function inverse(d,target,params){let x=[...target];for(let i=0;i<20;i++){const f=transform(d,x,params),ex=target[0]-f[0],ey=target[1]-f[1];if(Math.hypot(ex,ey)<.0001)return x;const h=.01,fx=transform(d,[x[0]+h,x[1]],params),fy=transform(d,[x[0],x[1]+h],params),a=(fx[0]-f[0])/h,b=(fx[1]-f[1])/h,c=(fy[0]-f[0])/h,e=(fy[1]-f[1])/h,det=a*e-b*c;if(Math.abs(det)<1e-8)break;x[0]+=(e*ex-c*ey)/det;x[1]+=(-b*ex+a*ey)/det;}throw Error('Родительский деформер сжат или перевёрнут. Исправьте его форму перед редактированием дочернего объекта.');}
  function toLocal(node,point,p){for(const d of chain(node,p).reverse())point=inverse(d,point,p.parameters);const [a,b,c,d,e,f]=node.bind||[1,0,0,1,0,0],det=a*d-b*c,x=point[0]-e,y=point[1]-f;return [(d*x-c*y)/det,(a*y-b*x)/det];}
  function sample(keys,t,def){if(!keys?.length)return def;keys=[...keys].sort((a,b)=>a.time-b.time);const a=[...keys].reverse().find(k=>k.time<=t)||keys[0],b=keys.find(k=>k.time>=t)||keys.at(-1);let v=a.time===b.time?0:(t-a.time)/(b.time-a.time);if(a.interpolation==='step')v=0;else if(a.interpolation==='smooth')v=v*v*(3-2*v);return a.value*(1-v)+b.value*v;}
  function descendants(id,p){const found=new Set([id]);let changed=true;while(changed){changed=false;for(const n of [...p.layers,...p.deformers])if(found.has(n.parent)&&!found.has(n.id)){found.add(n.id);changed=true;}}return found;}
  function deformer(type,name,bounds,parent=null,nx=2,ny=2){const [x,y,w,h]=bounds,d={id:crypto.randomUUID(),type,name,parent,keys:{},vertices:[],bounds:[...bounds],divisions:2,divisions_x:nx,divisions_y:ny};if(type==='rotation')d.rotation_mode='polar';if(type==='rotation')d.vertices=[[x+w/2,y+h/2],[x+w/2+Math.max(20,w/3),y+h/2]];else for(let r=0;r<=ny;r++)for(let c=0;c<=nx;c++)d.vertices.push([x+w*c/nx,y+h*r/ny]);d.rest=d.vertices.map(v=>[...v]);return d;}
  function evaluator(p){
    const forms=new Map(),nodes=new Map(p.deformers.map(d=>[d.id,d]));
    const form=n=>{if(!forms.has(n.id))forms.set(n.id,local(n,p.parameters));return forms.get(n.id);};
    // Prepare each parent once per pose. Use a single private point buffer per
    // drawable, including when a point extrapolates outside the warp rectangle.
    const steps=new Map();
    function prepare(d){
      const vs=form(d);
      const [a,b,c,e,tx,ty]=d.bind||[1,0,0,1,0,0];
      if(d.type==='rotation'){
        const [[px,py],[hx,hy]]=d.rest||d.vertices,[[cx,cy],[ex,ey]]=vs;
        const x=hx-px,y=hy-py,r=x*x+y*y,co=((ex-cx)*x+(ey-cy)*y)/r,si=((ey-cy)*x-(ex-cx)*y)/r;
        return points=>{
          for(const pt of points){
            const dx=pt[0]-px,dy=pt[1]-py,u=cx+co*dx-si*dy,v=cy+si*dx+co*dy;
            pt[0]=a*u+c*v+tx;pt[1]=b*u+e*v+ty;
          }
        };
      }
      const [bx,by,w,h]=d.bounds,nx=d.divisions_x??d.divisions,ny=d.divisions_y??d.divisions;
      return points=>{
        for(const pt of points){
          const fx=(pt[0]-bx)/w*nx,fy=(pt[1]-by)/h*ny;
          const i=Math.max(0,Math.min(nx-1,Math.floor(fx))),j=Math.max(0,Math.min(ny-1,Math.floor(fy)));
          const k=j*(nx+1)+i,u=fx-i,v=fy-j;
          const l=(1-u)*(1-v),m=u*(1-v),n=(1-u)*v,r=u*v;
          const tl=vs[k],tr=vs[k+1],bl=vs[k+nx+1],br=vs[k+nx+2];
          const x=l*tl[0]+m*tr[0]+n*bl[0]+r*br[0],y=l*tl[1]+m*tr[1]+n*bl[1]+r*br[1];
          pt[0]=a*x+c*y+tx;pt[1]=b*x+e*y+ty;
        }
      };
    }
    return n=>{
      const points=form(n).map(v=>bindPoint(n,v));
      let parent=n.parent,depth=0;
      while(parent){
        const d=nodes.get(parent);
        if(!d||++depth>nodes.size)throw Error('Повреждена иерархия');
        if(!steps.has(d))steps.set(d,prepare(d));
        steps.get(d)(points);
        parent=d.parent;
      }
      return points;
    };
  }
  return {evaluator,bindPoint,opacity,opacityFactor,normalize,delta,combinationDelta,local,transform,chain,toWorld,world,toLocal,sample,descendants,deformer};
})();
if(typeof module!=='undefined')module.exports=Rig;

// Two-point angular strand in the imported model's simulation units.
function angularStep(project, group) {
  const particle=group.angular_particle;
  const input=project.parameters.find(q=>q.id===group.input);
  const output=project.parameters.find(q=>q.id===group.output);
  let x=0,y=particle.radius,vx=0,vy=0,lastAngle=0;
  const delay=particle.delay/2;
  return value=>{
    const angle=-(2*(value-input.min)/(input.max-input.min)-1)*particle.degrees*Math.PI/180;
    const rotation=(lastAngle-angle)/5;
    const cos=Math.cos(rotation),sin=Math.sin(rotation);
    const rotatedX=cos*x-sin*y;
    const gravity=particle.acceleration*delay*delay;
    const dx=rotatedX+vx*delay+Math.sin(angle)*gravity;
    const dy=sin*rotatedX+cos*y+vy*delay+Math.cos(angle)*gravity;
    const length=Math.hypot(dx,dy)||1;
    let nextX=particle.radius*dx/length;
    if(Math.abs(nextX)<particle.threshold)nextX=0;
    const nextY=particle.radius*dy/length;
    vx=(nextX-x)*particle.mobility/delay;
    vy=(nextY-y)*particle.mobility/delay;
    x=nextX;y=nextY;lastAngle=angle;
    return Math.max(output.min,Math.min(output.max,-Math.atan2(x,y)*particle.scale));
  };
}
function angularFrames(project,group){
  const input=project.parameters.find(q=>q.id===group.input), step=angularStep(project,group);
  return Array.from({length:Math.ceil(project.duration*60)+1},(_,i)=>step(Rig.sample(project.tracks[group.input],i/60,input.default)));
}

// Closed-form damped oscillator for a constant target over one 120 Hz tick.
// The three coefficients also cover the critically and overdamped cases.
function springMatrix(g){
  const w=Math.PI*2*g.frequency,a=g.damping*w,r=w*w-a*a,t=1/120;
  const k=Math.sqrt(Math.abs(r)),e=Math.exp(-a*t);
  const c=e*(r>=0?Math.cos(k*t):Math.cosh(k*t));
  const b=k<1e-8?e*t:e*(r>=0?Math.sin(k*t):Math.sinh(k*t))/k;
  return [c+a*b,b,-w*w*b,c-a*b];
}

class SpringSystem {
  constructor(p){
    this.groups=(p.physics||[]).filter(g=>g.enabled!==false);
    this.params=new Map(p.parameters.map(q=>[q.id,q]));
    const index=new Map(),inputs=new Set();
    this.state=this.groups.map((g,i)=>{
      const parent=index.get(g.parent_output);
      index.set(g.output,i);
      const channels=(g.inputs??[{id:g.input,weight:1}]).map(ch=>{
        inputs.add(ch.id);return {q:this.params.get(ch.id),weight:ch.weight};
      });
      return {g,channels,parent,mat:springMatrix(g),out:this.params.get(g.output),x:0,v:0,offset:0};
    });
    if(!Flex&&[...(p.layers||[]),...(p.deformers||[])].some(n=>n.dynamics?.length))throw Error('Для этой модели подключите dynamics.js перед rig.js');
    this.solves=Flex?Flex.configure(p,this.state,inputs):[];
    this.ticks=0;
    this.inputs=[...inputs];
  }
  tick(values,initialize=false){
    if(initialize)this.ticks=0;else this.ticks++;
    for(const s of this.state){
      const {g,channels,mat,parent}=s;
      if(g.angular_particle)continue;
      let direct=0;
      for(const {q,weight} of channels){
        const d=(values[q.id]??q.default)-q.default,span=d>=0?q.max-q.default:q.default-q.min;
        direct+=weight*d/Math.max(1e-8,span);
      }
      const mix=parent===undefined?0:g.coupling;
      // Pass only lag into an inertial child. A different set of source weights
      // must not pull the strand out of its resting shape in a held pose.
      const goal=!mix?direct:g.response==='inertia'
        ?direct+mix*this.state[parent].lag
        :direct*(1-mix)+this.state[parent].x*mix;
      if(initialize){
        s.x=g.response==='inertia'?direct:0;
        s.v=0;
      }else if(s.driver?.d.mode==='pendulum'){
        Flex.pendulum(s,direct,goal);
      }else if(g.response||g.frequency*g.damping>15){
        const delta=s.x-goal;
        s.x=goal+mat[0]*delta+mat[1]*s.v;
        s.v=mat[2]*delta+mat[3]*s.v;
      }else{
        // Keep the response of v5 projects.
        const omega=2*Math.PI*g.frequency;
        s.v+=(omega*omega*(goal-s.x)-2*g.damping*omega*s.v)/120;
        s.x+=s.v/120;
      }
      s.lag=s.x-direct;
      const limit=g.limit??Infinity;
      s.offset=Math.max(-limit,Math.min(limit,(s.driver?Flex.offset(s,direct,this.ticks/120):g.response==='inertia'?s.lag:s.x)*g.strength));
    }
    if(this.solves.length)Flex.solveIK(this.solves,this.params,values);
  }
  static add(q,value,offset){
    const span=offset>=0?q.max-q.default:q.default-q.min;
    return Math.max(q.min,Math.min(q.max,(value??q.default)+offset*span));
  }
}

class PhysicsPreview {
  constructor(project){
    const sim=new SpringSystem(project);
    this.groups=sim.groups;this.params=project.parameters;this.state=sim.state;this.frames=[];
    this.strands=this.groups.map(g=>g.angular_particle?angularFrames(project,g):null);
    const count=Math.ceil(project.duration*120);
    const sources=sim.inputs.map(id=>[id,project.tracks[id],sim.params.get(id).default]);
    const values={};
    for(let i=0;i<=count;i++){
      for(const [id,keys,d] of sources)values[id]=Rig.sample(keys,i/120,d);
      sim.tick(values,i===0);
      this.frames.push(sim.state.map(s=>s.offset));
    }
  }
  apply(values,t){
    const pos=Math.max(0,Math.min(this.frames.length-1,t*120));
    const a=Math.floor(pos),b=Math.min(a+1,this.frames.length-1),f=pos-a;
    this.groups.forEach((g,i)=>{
      const strand=this.strands[i];
      if(strand){
        const u=Math.min(strand.length-1,Math.max(0,t*60)),left=Math.floor(u),mix=u-left;
        values[g.output]=strand[left]*(1-mix)+strand[Math.min(left+1,strand.length-1)]*mix;
      }else{
        const x=this.frames[a][i]*(1-f)+this.frames[b][i]*f;
        values[g.output]=SpringSystem.add(this.state[i].out,values[g.output],x);
      }
    });
    return values;
  }
}
if(typeof module!=='undefined')Object.assign(module.exports,{PhysicsPreview,SpringSystem});
