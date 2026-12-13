'use strict';
// A binding belongs to a mesh or warp. Its scalar channels remain ordinary,
// editable project parameters, so a baked take uses the same skinning as live input.
const DynamicsCore=(()=>{
  const rad=Math.PI/180, tau=Math.PI*2;
  const clamp=(a,l=0,h=1)=>Math.min(h,Math.max(l,a));
  const mix=(x,y,t)=>x+(y-x)*t;
  function smooth(t){t=clamp(t);return t*t*(3-2*t)}
  const len=([x,y],[a,b])=>Math.hypot(a-x,b-y);
  const collect=p=>[...(p.layers||[]),...(p.deformers||[])].flatMap(node=>
    (node.dynamics||[]).map(d=>({d,node})));
  function path(node,d){
    if(d.kind!=='strip')return d.points;
    const {columns,start,stride,links}=node.strand;
    return Array.from({length:links.length+1},(_,i)=>node.vertices[(start+stride*i)*columns+(columns>>1)]);
  }
  function frame(node,d){
    const pts=path(node,d),lengths=[],angles=[],maxima=[],arcs=[0];
    for(let i=0;i<pts.length-1;i++){
      const a=pts[i],b=pts[i+1];
      lengths.push(len(a,b));arcs.push(arcs[i]+lengths[i]);
      angles.push(Math.atan2(b[1]-a[1],b[0]-a[0]));
      maxima.push(rad*(d.kind==='strip'?node.strand.links[i].degrees:d.bend));
    }
    return {pts,lengths,angles,maxima,arcs,total:arcs.at(-1)};
  }
  function forward(f,offsets){
    const dst=[f.pts[0]];
    for(let i=0;i<offsets.length;i++){
      const a=f.angles[i]+offsets[i],l=f.lengths[i];
      dst.push([dst[i][0]+l*Math.cos(a),dst[i][1]+l*Math.sin(a)]);
    }
    return dst;
  }
  function pose(node,d,values){
    const f=frame(node,d);
    let angle=0;
    const offsets=d.outputs.map((key,i)=>{
      const a=(values.get(key)||0)*f.maxima[i];
      angle=d.mode==='fk'?angle+a:a;
      return angle;
    });
    return {...f,offsets,dst:forward(f,offsets)};
  }
  // Project along the bind axis for a continuous cross section across a wide lock.
  // At each center the interpolated pivot lies exactly on its posed joint.
  function chain(node,d,out,values){
    const {pts,dst,offsets,total,arcs,lengths}=pose(node,d,values);
    if(!offsets.some(Boolean))return;
    const [ox,oy]=pts[0],vx=pts.at(-1)[0]-ox,vy=pts.at(-1)[1]-oy;
    const den=Math.max(1e-8,vx*vx+vy*vy);
    const axial=pts.map(([x,y])=>((x-ox)*vx+(y-oy)*vy)/den);
    const monotone=axial.every((u,i)=>!i||u>axial[i-1]+1e-5);
    node.vertices.forEach(([x,y],j)=>{
      let k=0,t=0;
      if(monotone){
        const u=((x-ox)*vx+(y-oy)*vy)/den;
        if(u<=0)return;
        while(k+1<lengths.length&&u>axial[k+1])k++;
        t=clamp((u-axial[k])/(axial[k+1]-axial[k]));
      }else{
        let best=Infinity;
        for(let i=0;i<lengths.length;i++){
          const [a,b]=pts[i],dx=pts[i+1][0]-a,dy=pts[i+1][1]-b;
          const v=clamp(((x-a)*dx+(y-b)*dy)/(lengths[i]**2));
          const dist=(x-a-v*dx)**2+(y-b-v*dy)**2;
          if(dist<best){best=dist;k=i;t=v}
        }
      }
      const u=(arcs[k]+lengths[k]*t)/total;
      const weight=smooth(u/Math.max(.001,d.pin));
      const s=clamp(k+t-.5,0,lengths.length-1),i=Math.floor(s);
      const a=mix(offsets[i],offsets[Math.min(i+1,offsets.length-1)],s-i);
      const c=Math.cos(a),r=Math.sin(a);
      const [x0,y0]=[0,1].map(z=>mix(pts[k][z],pts[k+1][z],t));
      const dx=x-x0,dy=y-y0;
      out[j][0]+=weight*(mix(dst[k][0],dst[k+1][0],t)+c*dx-r*dy-x);
      out[j][1]+=weight*(mix(dst[k][1],dst[k+1][1],t)+r*dx+c*dy-y);
    });
  }
  function tissue(node,d,out,values){
    const [cx,cy]=d.center,[rx,ry]=d.radii,n=d.outputs.length/2;
    const v=d.outputs.map(k=>values.get(k)||0);
    if(!v.some(Boolean))return;
    const c=Math.cos(d.rotation*rad),s=Math.sin(d.rotation*rad);
    node.vertices.forEach(([x,y],j)=>{
      const u=((x-cx)*c+(y-cy)*s)/rx,w=(-(x-cx)*s+(y-cy)*c)/ry;
      const r2=u*u+w*w;if(r2>=1)return;
      const f=clamp(mix((w+1)/2,Math.sqrt(r2),d.radial))*(n-1);
      const i=Math.min(n-2,Math.floor(f)),t=smooth(f-i),m=2*i;
      const dx=mix(v[m],v[m+2],t),dy=mix(v[m+1],v[m+3],t);
      const envelope=(1-r2)**d.falloff;
      // Compensate compression along one axis with expansion along the other.
      const ax=d.travel*envelope*(dx+d.pressure*u*(2*w*dy+.45*(v[m+1]-v[m+3])));
      const ay=d.travel*envelope*(dy+d.pressure*w*(2*u*dx+.45*(v[m]-v[m+2])));
      out[j][0]+=c*ax-s*ay;out[j][1]+=s*ax+c*ay;
    });
  }
  function skin(node,vs,params){
    const values=new Map(params.map(q=>[q.id,q.value-q.default]));
    for(const d of node.dynamics){
      if(d.kind==='chain')chain(node,d,vs,values);
      if(d.kind==='soft')tissue(node,d,vs,values);
    }
    return vs;
  }
  // Target displacement in the rig's local, neutral coordinate system.
  function target(f,d,x,y){
    return f.pts.at(-1).map((v,i)=>v+f.total*d.reach*(d.aim[i]+d.control*(i?y:x)));
  }
  // Damped least squares on the 2 by N endpoint Jacobian. Using absolute
  // tangent rotations distributes the bend instead of kinking the last bone.
  function inverse(f,goal,caps){
    const n=caps.length,angles=caps.map(()=>0),jx=[],jy=[];
    const damp=(f.total*.012)**2;
    for(let pass=0;pass<16;pass++){
      let [x,y]=f.pts[0],xx=damp,xy=0,yy=damp;
      for(let j=0;j<n;j++){
        const angle=f.angles[j]+angles[j];
        const a=f.lengths[j]*Math.cos(angle),b=f.lengths[j]*Math.sin(angle);
        x+=a;y+=b;jx[j]=-b;jy[j]=a;
        if(!caps[j])continue;
        xx+=b*b;xy-=a*b;yy+=a*a;
      }
      const dx=goal[0]-x,dy=goal[1]-y;
      if(Math.hypot(dx,dy)<.002)break;
      const det=xx*yy-xy*xy;
      const u=(yy*dx-xy*dy)/det,v=(xx*dy-xy*dx)/det;
      let largest=0;
      for(let j=0;j<n;j++)largest=Math.max(largest,Math.abs(jx[j]*u+jy[j]*v));
      // Choose a deterministic bend direction for a compressed straight chain.
      const straight=(xx-damp)*(yy-damp)-xy*xy<1e-10*(xx+yy)**2;
      const bend=pass===0&&straight&&len(f.pts[0],goal)<f.total-.001&&n>1;
      const step=Math.min(.85,.18/Math.max(1e-8,largest));
      for(let j=0;j<n;j++){
        const update=bend?.08*(j/(n-1)-.5):step*(jx[j]*u+jy[j]*v);
        angles[j]=clamp(angles[j]+update,-caps[j],caps[j]);
      }
    }
    return angles;
  }
  function configure(p,state,inputs){
    const outputs=new Map(state.map(s=>[s.g.output,s])),solves=[];
    for(const {node,d} of collect(p)){
      const members=d.outputs.map(id=>outputs.get(id)),n=members.length;
      const f=d.kind==='soft'?null:frame(node,d);
      members.forEach((s,i)=>{
        if(!s)return;
        const t=d.kind==='soft'?Math.floor(i/2)/(n/2-1):i/Math.max(1,n-1);
        s.driver={d,t,i,f};
      });
      if(d.mode==='ik'){
        d.axes.forEach(id=>inputs.add(id));
        solves.push({f,d,members});
      }
    }
    return solves;
  }
  const normalized=(q,x)=>{const a=(x??q.default)-q.default;return a/Math.max(1e-8,a>=0?q.max-q.default:q.default-q.min)};
  function solveIK(solves,params,values){
    for(const {f,d,members} of solves){
      const xy=d.axes.map(k=>normalized(params.get(k),values[k]));
      const caps=members.map((s,i)=>s?Math.abs(f.maxima[i])*Math.min(s.g.limit??1,Math.abs(s.g.strength)*d.gain):0);
      const angles=inverse(f,target(f,d,...xy),caps);
      members.forEach((s,i)=>{if(s)s.offset=f.maxima[i]?angles[i]/f.maxima[i]:0});
    }
  }
  function pendulum(s,direct,goal){
    const {g,driver:{d,i,f}}=s,scale=Math.max(.02,Math.abs(f.maxima[i]));
    const dt=1/120,w=tau*g.frequency,theta=(s.x-direct)*scale;
    // Gravity acts on the deflected tangent around its authored equilibrium.
    const orient=f.angles[i],gravity=d.gravity*980/Math.max(8,f.lengths[i]);
    const accel=w*w*(goal-s.x)-gravity*(Math.cos(orient)-Math.cos(orient+theta))/scale;
    s.v=(s.v+dt*accel)/(1+dt*2*g.damping*w);
    s.x+=s.v*dt;
  }
  function offset(s,direct,time){
    if(!s.driver)return s.g.response==='inertia'?s.lag:s.x;
    const {d,t}=s.driver;
    if(d.mode==='fk')return (direct+(d.bias?.[s.driver.i]??0))*d.gain;
    if(d.mode==='wave')return d.gain*(s.lag*d.inertia+d.wave*(.2+.8*t)*Math.sin(tau*(time*d.speed+d.phase-d.delay*t)));
    return s.lag*d.gain;
  }
  return {skin,collect,pose,path,frame,forward,target,inverse,configure,solveIK,pendulum,offset};
})();
if(typeof module!=='undefined')module.exports=DynamicsCore;
