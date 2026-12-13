'use strict';

// Tangent-space normal maps use +X right, +Y up, +Z toward the viewer.
const StageLight = (() => {
  const defaults={enabled:false,azimuth:-45,elevation:30,intensity:.95,ambient:.45,color:'#ffe8d5',softness:.8};
  const presets={
    soft:{...defaults,enabled:true},
    neon:{...defaults,enabled:true,azimuth:65,elevation:12,color:'#81cfff',intensity:1.35,ambient:.32,softness:.35},
    cel:{...defaults,enabled:true,azimuth:-65,elevation:18,color:'#fff0db',intensity:1.1,ambient:.38,softness:0}
  };
  // The original light stays in p.lighting. Additional lamps share one ambient term.
  const sceneDefaults={background:'transparent',color:'#3a1930',mainEnabled:true,
    characterNormals:true,backgroundNormals:true,obsBackground:false,
    format:'model',zoom:1,x:0,y:0};
  const lampDefaults={enabled:true,azimuth:55,elevation:15,intensity:.65,softness:.72,color:'#8ecbff'};
  const formats={wide:[1920,1080],portrait:[1080,1920],square:[1080,1080]};
  let prepared,projectId,revision,geometries,surfaceCache,relief;
  let diagnostic=false,draft=null,remote=null,stream=null,output=null,selected=0;
  let normalRenderer=null,backgroundCache=null,programSurface=null;
  function baseSettings(p){
    return {lighting:{...defaults,...p.lighting},scene:{...sceneDefaults,...p.scene,
      lights:(p.scene?.lights||[]).map(l=>({...lampDefaults,...l}))}};
  }
  function state(p){
    if(draft?.id===p.id)return draft;
    if(remote?.id===p.id)return remote;
    return baseSettings(p);
  }
  const settings=p=>state(p).lighting;
  const getScene=p=>state(p).scene;
  function pack(lights){
    const sources=lights.filter(l=>l.enabled);
    const bases=sources.map(l=>direction(l.azimuth,l.elevation));
    const radiance=new Float32Array(sources.flatMap(l=>l.color.slice(1).match(/../g).map(c=>parseInt(c,16)*l.intensity/255)));
    return {sources,bases,radiance};
  }
  function lamps(light,scene){
    return pack([{...light,enabled:scene.mainEnabled},...scene.lights]);
  }
  // Patch validation is shared by persistent MCP changes and transient live cues.
  function checkedPatch(data,initial){
    const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
    const bad=()=>{throw Error('Проверьте параметры сцены и источников света.');};
    const color=v=>typeof v==='string'&&/^#[a-fA-F0-9]{6}$/.test(v);
    function merge(base,patch,limits){
      if(!plain(patch))bad();
      const result={...base};
      for(const [key,value] of Object.entries(patch)){
        if(!Object.hasOwn(limits,key))bad();
        const rule=limits[key];
        if(Array.isArray(rule)){
          if(!Number.isFinite(value)||value<rule[0]||value>rule[1])bad();
        }else if(!rule(value))bad();
        result[key]=value;
      }
      return result;
    }
    if(!plain(data)||Object.keys(data).some(k=>!['scene','lighting'].includes(k)))bad();
    const flag=v=>typeof v==='boolean';
    const lamp={enabled:flag,azimuth:[-180,180],elevation:[-90,90],color,softness:[0,1],intensity:[0,2]};
    const lighting=merge(initial.lighting,data.lighting===undefined?{}:data.lighting,{...lamp,ambient:[0,1]});
    const scene=merge(initial.scene,data.scene===undefined?{}:data.scene,{
      mainEnabled:flag,characterNormals:flag,backgroundNormals:flag,obsBackground:flag,
      background:v=>['transparent','color','image'].includes(v),color,
      format:v=>['model','wide','portrait','square'].includes(v),zoom:[.3,1.6],x:[-1,1],y:[-1,1],
      lights:v=>Array.isArray(v)&&v.length<=3
    });
    if(data.scene?.lights)scene.lights=data.scene.lights.map(l=>merge(lampDefaults,l,lamp));
    if(scene.background==='image'&&!scene.asset)throw Error('Сначала загрузите изображение фона в «Эфире».');
    return {lighting,scene};
  }
  function audition(data){
    const p=S.project;
    if(!p&&data===null){draft=remote=null;return;}
    remote=data===null?null:{id:p.id,...checkedPatch(data,remote?.id===p.id?remote:baseSettings(p))};
    draft=null;
    refreshScene();LivePreview.request();
    return {lighting:settings(p),scene:getScene(p)};
  }
  function applyScene(data){
    const p=S.project;
    commit(checkedPatch(data,baseSettings(p)));
    return {lighting:settings(p),scene:getScene(p)};
  }
  function commit({lighting,scene}){
    draft=remote=null;
    const old=S.project.scene;
    const keep=revision===S.revision&&projectId===S.project.id&&geometries===S.project.layers;
    change(()=>{S.project.lighting=lighting;S.project.scene=scene;},false);
    if(old&&(old.asset!==scene.asset||old.normal_asset!==scene.normal_asset)){
      clearBackdrop();
      // Prune old 4K images through the editor's shared asset list. A background
      // may also be used by a layer or a pose, so deleting by filename is unsafe.
      if(old.asset||old.normal_asset)loadImages().catch(e=>toast(e.message,true));
    }
    // Geometry is unchanged. Reuse auto-generated normals even on large PSDs.
    if(keep)revision=S.revision;
    $('#undo').disabled=!S.history.length;$('#redo').disabled=true;
    refreshScene();LivePreview.request();
  }
  function edit(fn){
    const next=baseSettings(S.project);
    fn(next.scene,next.lighting);commit(next);
  }

  function direction(a,e){
    a*=Math.PI/180;e*=Math.PI/180;
    return [Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e)];
  }
  function diffuse(dot,soft){
    const cel=Math.min(1,Math.max(0,(dot-.17)*32+.5));
    return cel*(1-soft)+Math.max(0,dot)*soft;
  }
  function shading(dot,light){return diffuse(dot,light.softness)*light.intensity;}
  function generate(l,points,box,role,img,pose=''){
    const c=document.createElement('canvas'),ratio=(img.naturalWidth||img.width)/(img.naturalHeight||img.height);
    c.width=Math.max(2,Math.round(192*Math.min(1,ratio)));c.height=Math.max(2,Math.round(192*Math.min(1,1/ratio)));
    const g=c.getContext('2d'),pixels=g.createImageData(c.width,c.height),rgba=pixels.data;
    for(let i=0;i<rgba.length;i+=4){rgba[i]=128;rgba[i+1]=128;rgba[i+2]=255;rgba[i+3]=255;}
    const [left,top,w,h]=box;
    for(const indices of l.triangles){
      const uv=indices.map(i=>[l.uv[i][0]*c.width,l.uv[i][1]*c.height]),[a,b,d]=uv;
      const det=(b[0]-a[0])*(d[1]-a[1])-(b[1]-a[1])*(d[0]-a[0]);
      if(Math.abs(det)<1e-9)continue;
      const p=indices.map(i=>points[i]);
      const lo=uv.reduce((v,q)=>v.map((n,i)=>Math.min(n,Math.floor(q[i]))),[c.width,c.height]);
      const hi=uv.reduce((v,q)=>v.map((n,i)=>Math.max(n,Math.ceil(q[i]))),[0,0]);
      for(let y=lo[1];y<hi[1];y++)for(let x=lo[0];x<hi[0];x++){
        const dx=x+.5-a[0],dy=y+.5-a[1],s=(dx*(d[1]-a[1])-dy*(d[0]-a[0]))/det,t=((b[0]-a[0])*dy-(b[1]-a[1])*dx)/det;
        if(s<-.0001||t<-.0001||s+t>1.0001)continue;
        const wx=p[0][0]+s*(p[1][0]-p[0][0])+t*(p[2][0]-p[0][0]),wy=p[0][1]+s*(p[1][1]-p[0][1])+t*(p[2][1]-p[0][1]);
        const u=2*(wx-left)/w-1,v=1-2*(wy-top)/h;
        let nx=.90*u,ny=.74*v;
        // A rounded limb has a continuous longitudinal tangent across the joint.
        const cylinder=role==='tube';
        if(cylinder){nx=.95*u;ny=.12*v;}
        else if(role==='cloth'){nx=.69*u;ny=.18*v;}
        if(['face','eye','nose','mouth','ear'].includes(role)){
          // A smooth ridge at the bridge and a rounded tip continue across adjoining face layers.
          const ridge=Math.exp(-u*u/.021-(v+.08)*(v+.08)/.075);
          nx+=5.7*u*ridge;ny+=1.6*(v+.08)*ridge;
          if(pose){
            // Signed slopes in the shared face space keep the relief continuous at the seams.
            const du=Math.abs(u)-.46,dv=v+(pose==='smile'?.16:.30);
            const cheek=Math.exp(-du*du/.083-dv*dv/.065);
            const jaw=Math.exp(-u*u/.121-(v+.49)*(v+.49)/.052);
            const strength=pose==='puff'?2.7:pose==='smile'?1.42:.38;
            nx+=strength*Math.sign(u)*du*cheek;
            ny+=strength*dv*cheek+(pose==='talk'?1.6*(v+.49)*jaw:0);
          }
        }
        const nz=Math.sqrt(Math.max(.12,1-Math.min(1,u*u*.66+v*v*(cylinder?.014:.56)))),k=127.5/Math.hypot(nx,ny,nz),i=4*(y*c.width+x);
        rgba[i]=127.5+nx*k;rgba[i+1]=127.5+ny*k;rgba[i+2]=127.5+nz*k;
      }
    }
    g.putImageData(pixels,0,0);return c;
  }
  // Imported characters often split one painted surface into several meshes.
  // Map normals in their shared neutral coordinates, keeping each mesh's UVs.
  function inferredRole(l){
    const name=l.name.toLowerCase();
    // HeadTurn.classify treats «макушка» as «ушко» and «носок» as «нос».
    if(/макушк|корни|локон|завиток|каре|волос|пряд|ч[её]лк|hair|fringe|bangs|curl/.test(name))
      return /задн|затыл|back|rear/.test(name)?'back':'fringe';
    if(/ботинок|носок|обув|shoe|boot/.test(name))return '';
    if(/плечо|предплеч|рукав|локот|манжет|upperarm|forearm|elbow|sleeve|cuff/.test(name))return 'arm';
    if(/бедро|голень|колен|thigh|shin|knee/.test(name))return 'leg';
    return HeadTurn.classify(l.name);
  }
  function adjacentSurfaces(entries){
    const byGroup=new Map();
    for(const entry of entries){
      const limb=entry.role==='arm'||entry.role==='leg';
      if(entry.role&&!limb)continue;
      const l=entry.l;
      const scope=limb?entry.role:'panel:'+(l.group_path?.split('/')[0].trim()||l.parent||'');
      if(limb)entry.role='tube';
      if(!byGroup.has(scope))byGroup.set(scope,[]);
      byGroup.get(scope).push(entry);
    }
    function adjacent([x,y,w,h],[u,v,a,b],role){
      const dx=Math.min(x+w,u+a)-Math.max(x,u),dy=Math.min(y+h,v+b)-Math.max(y,v);
      // Elbows and knees need generous overlap to remain covered when bent.
      if(role==='tube')return dy>=-2&&dx>=.5*Math.min(w,a);
      // A slice may overlap the next one by a pixel to avoid a texture seam.
      return Math.abs(dx)<=2&&dy>=.65*Math.max(h,b)||Math.abs(dy)<=2&&dx>=.65*Math.max(w,a);
    }
    for(const entries of byGroup.values()){
      const remaining=new Set(entries);
      for(const entry of remaining){
        remaining.delete(entry);
        const pieces=[entry];
        for(const piece of pieces)for(const other of remaining){
          if(!adjacent(piece.box,other.box,piece.role))continue;
          pieces.push(other);remaining.delete(other);
        }
        if(pieces.length<2)continue;
        const box=HeadTurn.extent(pieces.map(e=>e.box));
        for(const e of pieces)e.box=box;
      }
    }
  }
  function prepare(p){
    if(projectId===p.id && revision===S.revision && geometries===p.layers)return;
    projectId=p.id;revision=S.revision;geometries=p.layers;prepared=new Map();surfaceCache=new Map();relief=new Set();
    const neutral={...p,parameters:p.parameters.map(q=>({...q,value:q.default}))},world=Rig.evaluator(neutral);
    const entries=p.layers.map(l=>{
      const parent=Rig.chain(l,p).find(d=>d.head_role);
      const points=world(l);
      const segment=p.assembly?.template==='atlas-v1'&&(/^(neck|shade|sleeve|fore|shin|thigh|boot)/.test(l.part)?'tube':l.part==='skirt'?'cloth':'');
      return {l,parent,points,box:HeadTurn.bounds(points),role:segment||parent?.head_role||(l.role!==undefined?Avatar.head(l):inferredRole(l))};
    });
    adjacentSurfaces(entries);
    const faces=entries.filter(e=>e.role==='face');
    const headBox=faces.length?HeadTurn.extent(faces.map(e=>e.box)):null;
    const hair=entries.filter(e=>e.role==='fringe'||e.role==='back');
    const hairBox=hair.length?HeadTurn.extent(hair.map(e=>e.box)):null;
    for(const e of entries){
      const useHead=headBox&&['face','eye','nose','mouth','ear'].includes(e.role);
      prepared.set(e.l.id,{...e,box:useHead?headBox:(e.role==='fringe'||e.role==='back'?hairBox:e.box)});
    }
  }
  function bake(p,images){
    prepare(p);
    const jobs=[];
    for(const entry of prepared.values()){
      const {l:layer,points,box,role}=entry;
      const make=shape=>generate(layer,points,box,role,images.get(layer.asset),shape);
      jobs.push({layer,map:make('')});
      if(['face','eye','mouth','nose'].includes(role)&&layer.part!=='face')layer.atlas_relief=true;
      if(layer.part==='face')for(const [parameter,shape] of [['ParamCheekPuff','puff'],['ParamMouthForm','smile'],['ParamMouthOpenY','talk']])
        jobs.push({layer,map:make(shape),parameter});
    }
    return jobs;
  }
  function frame(p,images){
    const {lighting:light,scene}=state(p);
    if(!scene.characterNormals||(!light.enabled&&!diagnostic))return null;
    prepare(p);
    const rig=lamps(light,scene);
    const controls=new Map(p.parameters.map(q=>[q.id,q]));
    const axes=HeadTurn.axes.map(id=>p.parameters.find(q=>q.id===id));
    function normalized(q){if(!q)return 0;const v=q.value-q.default;return v/Math.max(1e-8,v>=0?q.max-q.default:q.default-q.min);}
    return {light,...rig,diagnostic,relief,material(l,posed){
      const e=prepared.get(l.id),image=images.get(l.asset);
      let map=images.get(l.normal_asset);
      if(!map){e.generated??=generate(l,e.points,e.box,e.role,image);map=e.generated;}
      // Rotate the light into the rest surface's frame. The mesh itself supplies UV motion.
      const degrees=(e.parent?.head_degrees || (e.role&&!['tube','cloth'].includes(e.role)?25:0))*Math.PI/180;
      const yaw=normalized(axes[0])*degrees,pitch=normalized(axes[1])*degrees;
      // Use the neutral horizontal tangent to measure in-plane rotation.
      if(e.edge===undefined){
        const start=e.points[0];
        let best=0;e.edge=0;
        e.points.forEach(([x,y],i)=>{const score=Math.abs(x-start[0])-2*Math.abs(y-start[1]);if(score>best){e.edge=i;best=score;}});
      }
      const angle=vs=>Math.atan2(vs[e.edge][1]-vs[0][1],vs[e.edge][0]-vs[0][0]);
      const roll=angle(posed)-angle(e.points),c=Math.cos(roll),s=Math.sin(roll);
      const directions=new Float32Array(4*rig.sources.length);
      const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
      for(let j=0;j<rig.sources.length;j++){
        const [bx,by,bz]=rig.bases[j];
        const x=c*bx-s*by,y=s*bx+c*by,yp=y*cp-bz*sp,zp=y*sp+bz*cp;
        directions[4*j]=x*cy-zp*sy;directions[4*j+1]=yp;directions[4*j+2]=x*sy+zp*cy;
        directions[4*j+3]=rig.sources[j].softness;
      }
      const detailMaps=[], weights=[];
      for(const entry of l.normal_poses||[]){
        const q=controls.get(entry.parameter),target=images.get(entry.asset);
        if(!q||!target)continue;
        const weight=Math.min(1,(q.value-q.default)/(entry.at-q.default));
        if(weight>0){detailMaps.push(target);weights.push(weight);}
      }
      const linked=p.assembly?.template==='atlas-v1'&&l.atlas_relief===true;
      if((!l.normal_asset||linked)&&!l.normal_poses?.length&&['avatar-v1','atlas-v1'].includes(p.assembly?.template)&&['face','eye','mouth','nose'].includes(e.role)){
        for(const [id,shape] of [['ParamCheekPuff','puff'],['ParamMouthForm','smile'],['ParamMouthOpenY','talk']]){
          const t=normalized(controls.get(id));if(t<=0)continue;
          e[shape]??=generate(l,e.points,e.box,e.role,image,shape);
          relief.add(e[shape]);detailMaps.push(e[shape]);weights.push(Math.min(1,t));
        }
      }
      return {map,detailMaps,weights,directions};
    }};
  }
  // Software renderer shades in UV space too. Cache still frames and preserve source alpha.
  function software(l,img,mat,frame,cache=surfaceCache,maxSide=640){
    const key=JSON.stringify([frame.light.ambient,frame.diagnostic,mat.weights,frame.radiance,Array.from(mat.directions,v=>Math.round(v*1000))]);
    const old=cache.get(l.id);
    if(old?.map===mat.map&&old.img===img&&old.key===key&&mat.detailMaps.every((m,i)=>old.details[i]===m))return old.canvas;
    const c=document.createElement('canvas'),w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=Math.min(1,maxSide/Math.max(w,h));
    c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
    const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(mat.map,0,0,c.width,c.height);
    const n=g.getImageData(0,0,c.width,c.height).data;const detail=mat.detailMaps.map(map=>{
      g.clearRect(0,0,c.width,c.height);g.drawImage(map,0,0,c.width,c.height);
      return g.getImageData(0,0,c.width,c.height).data;
    });
    g.clearRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);
    const data=g.getImageData(0,0,c.width,c.height),d=data.data;
    for(let i=0;i<d.length;i+=4){
      const a=n[i+3]/255,x=(n[i]/127.5-1)*a,y=(n[i+1]/127.5-1)*a,z=(n[i+2]/127.5-1)*a+1-a;
      let dx=x,dy=y,dz=z;
      for(let j=0;j<detail.length;j++){
        const v=detail[j],alpha=v[i+3]/255,w=mat.weights[j];
        dx+=w*((v[i]/127.5-1)*alpha-x);
        dy+=w*((v[i+1]/127.5-1)*alpha-y);
        dz+=w*((v[i+2]/127.5-1)*alpha+1-alpha-z);
      }
      const len=Math.hypot(dx,dy,dz)||1;
      if(frame.diagnostic){
        d[i]=127.5+127.5*dx/len;d[i+1]=127.5+127.5*dy/len;d[i+2]=127.5+127.5*dz/len;
        continue;
      }
      let r=frame.light.ambient,gainG=r,b=r;
      for(let j=0;j<frame.sources.length;j++){
        const u=mat.directions,k=j*4,soft=u[k+3];
        const dot=(dx*u[k]+dy*u[k+1]+dz*u[k+2])/len;
        const lit=diffuse(dot,soft),rgb=frame.radiance;
        r+=rgb[3*j]*lit;gainG+=rgb[3*j+1]*lit;b+=rgb[3*j+2]*lit;
      }
      d[i]*=r;d[i+1]*=gainG;d[i+2]*=b;
    }
    g.putImageData(data,0,0);cache.set(l.id,{img,map:mat.map,details:mat.detailMaps,key,canvas:c});return c;
  }
  function backgroundImage(p,images,s){
    const art=images.get(s.asset),map=images.get(s.normal_asset),light=settings(p);
    if(!art||!light.enabled||!s.backgroundNormals||!map)return art;
    const key=JSON.stringify([light,s.mainEnabled,s.lights]);
    if(backgroundCache?.key===key&&backgroundCache.art===art&&backgroundCache.map===map&&!normalRenderer?.lost)return backgroundCache.canvas;
    const lampsForBG=lamps(light,s);
    const directions=new Float32Array(lampsForBG.bases.flatMap((d,i)=>[...d,lampsForBG.sources[i].softness]));
    const material={map,directions,weights:[],detailMaps:[]};
    const lighting={...lampsForBG,light,diagnostic:false,material:()=>material};
    // Keep the planes independent. Lighting a stationary backdrop must never evict
    // the avatar's textures, nor recompute the backdrop on every tracking frame.
    if(normalRenderer===null){
      try{normalRenderer=new MeshRenderer();}catch{normalRenderer=false;}
    }
    const w=art.naturalWidth||art.width,h=art.naturalHeight||art.height;
    const layer={id:'__stage__',asset:s.asset,visible:true,opacity:1,
      uv:[[0,0],[1,0],[1,1],[0,1]],triangles:[[0,1,2],[0,2,3]]};
    let canvas;
    if(normalRenderer&&!normalRenderer.lost){
      for(const [id,t] of normalRenderer.textures)if(id!==s.asset){
        normalRenderer.gl.deleteTexture(t);normalRenderer.textures.delete(id);
      }
      const plane={width:w,height:h,layers:[layer],parameters:[]};
      canvas=normalRenderer.render(plane,images,()=>[[0,0],[w,0],[w,h],[0,h]],lighting);
    }else{
      canvas=software(layer,art,material,lighting,new Map(),1536);
    }
    backgroundCache={key,art,map,canvas};return canvas;
  }
  function backdrop(g,w,h,p,images,s){
    if(s.background==='transparent')return;
    g.fillStyle=s.color;g.fillRect(0,0,w,h);
    if(s.background!=='image')return;
    const image=backgroundImage(p,images,s);
    if(!image)return;
    const iw=image.naturalWidth||image.width,ih=image.naturalHeight||image.height;
    const k=Math.max(w/iw,h/ih);
    g.drawImage(image,(w-iw*k)/2,(h-ih*k)/2,iw*k,ih*k);
  }
  const posed=s=>s.format!=='model'||s.zoom!==1||s.x!==0||s.y!==0;
  function paintScene(g,art,p,images,s,w,h,withBackground){
    if(withBackground)backdrop(g,w,h,p,images,s);
    const k=Math.min(w/p.width,h/p.height)*s.zoom;
    g.drawImage(art,(w*(1+s.x)-p.width*k)/2,(h*(1+s.y)-p.height*k)/2,p.width*k,p.height*k);
  }
  // The OBS browser source is transparent by default. Camera, diagnostics and
  // editing overlays never enter the program surface.
  function compose(art,p,images){
    const s=getScene(p);
    if(!posed(s)&&(!s.obsBackground||s.background==='transparent'))return art;
    const c=programSurface??=document.createElement('canvas');
    const [w,h]=formats[s.format]||[p.width,p.height];
    if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
    const g=c.getContext('2d');g.clearRect(0,0,w,h);
    paintScene(g,art,p,images,s,w,h,s.obsBackground);
    return c;
  }
  function preview(g,art,p,images,{dx,dy,scale,stageOnly,mode}){
    const s=getScene(p),w=g.canvas.width,h=g.canvas.height;
    if(!w||!h)return;
    if(mode!=='full'||(!posed(s)&&s.background==='transparent')){
      if(!stageOnly||s.obsBackground)backdrop(g,w,h,p,images,s);
      g.drawImage(art,dx,dy,p.width*scale,p.height*scale);
      return;
    }
    const [width,height]=formats[s.format]||[p.width,p.height];
    const k=Math.min(w/width,h/height),x=(w-width*k)/2,y=(h-height*k)/2;
    g.save();g.translate(x,y);
    g.beginPath();g.rect(0,0,width*k,height*k);g.clip();
    paintScene(g,art,p,images,s,width*k,height*k,!stageOnly||s.obsBackground);
    g.restore();
  }
  function reset(){
    diagnostic=false;draft=remote=null;selected=0;projectId=null;scheduledUploads++;
    programSurface=null;clearBackdrop();
  }
  function clearBackdrop(){
    backgroundCache=null;
    if(normalRenderer&&!normalRenderer.lost){
      const r=normalRenderer;
      for(const t of r.textures.values())r.gl.deleteTexture(t);
      for(const {texture} of r.normals.values())r.gl.deleteTexture(texture);
      r.textures.clear();r.normals.clear();r.canvas.width=1;r.canvas.height=1;
    }
  }

  function present(canvas){
    if(!stream||stream.closed){stream=null;output=null;return;}
    if(output.width!==canvas.width||output.height!==canvas.height){output.width=canvas.width;output.height=canvas.height;}
    const s=getScene(S.project);
    stream.document.body.style.background=s.obsBackground&&s.background!=='transparent'?'#100a10':'#00ff00';
    const g=output.getContext('2d');g.clearRect(0,0,output.width,output.height);g.drawImage(canvas,0,0);
  }
  function openOutput(){
    stream=window.open('','LitsedeyStage','popup,width=720,height=780');
    if(!stream){
      diagnostic=false;$('#normal-view').checked=false;
      if(!document.body.classList.contains('stage-only'))toast('Для возврата в редактор нажмите Esc.');
      document.body.classList.toggle('stage-only');LivePreview.request();return;
    }
    stream.document.title='Лицедей · Сцена';stream.document.body.style.cssText='margin:0;background:#00ff00;overflow:hidden';
    output=stream.document.createElement('canvas');output.style.cssText='width:100vw;height:100vh;object-fit:contain;display:block';
    stream.document.body.replaceChildren(output);LivePreview.request();
  }
  let scheduledUploads=0;
  async function importBackdrop(input,normal=false){
    const file=input.files[0];input.value='';if(!file)return;
    const token=++scheduledUploads,p=S.project,priorAsset=p.scene?.asset;
    if(file.size>32*1024*1024)throw Error('Размер изображения не должен превышать 32 МБ.');
    if(normal&&file.type!=='image/png')throw Error('Загрузите карту нормалей в формате PNG.');
    if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Выберите PNG, JPEG или WebP.');
    const url=URL.createObjectURL(file),img=new Image();
    try{
      img.src=url;await img.decode();
      if(img.naturalWidth>4096||img.naturalHeight>4096)throw Error('Максимальный размер фона — 4096 × 4096.');
      const converted=document.createElement('canvas');converted.width=img.naturalWidth;converted.height=img.naturalHeight;
      converted.getContext('2d').drawImage(img,0,0);
      const content=converted.toDataURL('image/png').split(',')[1];
      if(!content||content.length>32*1024*1024*4/3)throw Error('Сожмите фон до 32 МБ в формате PNG.');
      const {asset}=await api('normal-map',{content});
      await setArtwork(asset,normal,p,token,priorAsset);
    }finally{URL.revokeObjectURL(url);}
  }
  async function setArtwork(asset,normal,p,token,priorAsset){
    const img=new Image();img.src='/assets/'+encodeURIComponent(asset);await img.decode();
    if(token!==scheduledUploads||p!==S.project||priorAsset!==p.scene?.asset)return;
    if(normal&&!priorAsset)throw Error('Сначала загрузите изображение фона.');
    S.images.set(asset,img);
    edit(s=>{
      s.background='image';
      if(normal){s.normal_asset=asset;s.backgroundNormals=true;}
      else {s.asset=asset;delete s.normal_asset;}
    });
    toast(normal?'Карта фона добавлена. Включите свет для проверки рельефа.':'Фон добавлен в сцену');
  }
  function showTab(name){
    for(const b of $$('[data-scene-tab]'))b.setAttribute('aria-pressed',String(b.dataset.sceneTab===name));
    for(const section of $$('[data-scene-pane]'))section.hidden=section.dataset.scenePane!==name;
    if(name!=='light'&&diagnostic){diagnostic=false;$('#normal-view').checked=false;LivePreview.request();}
    if(name==='background'&&S.project)jobs(S.project);
  }
  function jobs(project){
    const items=S.jobs.filter(j=>j.project_id===project.id&&j.status==='completed'&&j.assets?.length);
    const select=$('#scene-jobs');
    select.replaceChildren(new Option('Изображения проекта…',''),...items.flatMap(j=>j.assets.map((a,i)=>
      new Option((j.spec?.prompt||'Генерация').slice(0,32)+(j.assets.length>1?' · '+(i+1):''),a))));
    select.hidden=!items.length;
  }
  function mount(){
    const root=$('#lighting-controls');
    $('summary',root).textContent='Сцена и свет';
    const current=[...root.children].slice(1);
    root.insertAdjacentHTML('beforeend',`
      <div class="scene-tabs" role="group" aria-label="Сцена">
        <button data-scene-tab="light">Свет</button><button data-scene-tab="background">Фон</button><button data-scene-tab="layout">Кадр</button>
      </div>
      <button id="scene-return" class="wide" hidden>Вернуть сохранённую сцену</button>
      <section data-scene-pane="light"></section>
      <section data-scene-pane="background" hidden>
        <label class="field">Фон сцены<select id="scene-bg-mode">
          <option value="transparent">Прозрачный</option><option value="color">Цвет</option><option value="image">Изображение</option></select></label>
        <label class="light-color" id="scene-color-row">Цвет фона<input id="scene-color" type="color" data-scene-input="color"></label>
        <button class="wide" id="scene-upload">Загрузить фон…</button>
        <input hidden id="scene-image" type="file" accept="image/png,image/jpeg,image/webp">
        <select id="scene-jobs" aria-label="Выбрать фон из готовых изображений ИИ" hidden></select>
        <div id="scene-artwork" hidden>
          <div class="scene-thumb"><img id="scene-sample" alt="Фон сцены"><button id="scene-clear">Удалить фон</button></div>
          <label class="check" id="scene-bg-enabled"><input id="scene-bg-normals" type="checkbox"> Освещать фон по карте</label>
          <button class="wide" id="scene-normal-upload">Карта нормалей фона…</button>
          <input hidden id="scene-normal" type="file" accept="image/png">
          <button class="wide quiet" id="scene-normal-clear">Убрать карту фона</button>
          <p class="hint">Для рельефа загрузите PNG-карту под тот же рисунок. Зелёный канал направлен вверх.</p>
        </div>
        <label class="check"><input id="scene-obs" type="checkbox"> Передавать фон в OBS</label>
        <p id="scene-output-status" class="hint"></p>
      </section>
      <section data-scene-pane="layout" hidden>
        <label class="field">Размер кадра<select id="scene-format">
          <option value="model">По размеру модели</option><option value="wide">16∶9 · 1920 × 1080</option>
          <option value="portrait">9∶16 · 1080 × 1920</option><option value="square">1∶1 · 1080 × 1080</option></select></label>
        ${[['zoom','Масштаб',.3,1.6],['x','Вправо',-1,1],['y','Вниз',-1,1]].map(([key,title,min,max])=>
          `<label class="light-range"><span>${title}</span><input id="scene-${key}" type="range" min="${min}" max="${max}" step="0.01" data-scene-input="${key}"><output></output></label>`).join('')}
        <button id="scene-center" class="wide">По центру · 100%</button>
        <p class="hint">Для проверки композиции выберите «В рост». Крупный план меняет только предпросмотр.</p>
        <button id="scene-full" class="wide">Показать весь кадр</button>
        <p class="hint">В отдельном окне OBS сохраняется размер кадра. По ссылке OBS передаётся до 1080 пикселей по длинной стороне и до 20 кадров в секунду.</p>
      </section>`);
    const panel=$('[data-scene-pane=light]');
    panel.append(...current);
    $('#light-enabled').parentElement.insertAdjacentHTML('afterend',`
      <div class="scene-lamps"><div id="scene-sources"></div>
        <button id="scene-add" title="Добавить источник света" aria-label="Добавить источник света">＋</button></div>
      <div class="scene-lamp-control">
        <label class="check"><input type="checkbox" id="scene-active"> <span id="scene-active-label">Главный свет</span></label>
        <button class="quiet" id="scene-remove">Удалить</button>
      </div>
      <div id="scene-directions" title="Выберите направление на поле или используйте ползунки">
        <span aria-hidden="true">Верх</span><span aria-hidden="true">Низ</span>
      </div>
      <button class="wide" id="scene-duet" title="Заменить схему света двумя источниками">Красный сверху и синий слева</button>`);
    const maps=$('.surface-controls',panel);
    $('summary',maps).textContent='Карты нормалей персонажа';
    maps.insertAdjacentHTML('beforebegin','<label class="check"><input type="checkbox" id="scene-character-normals"> Рельеф персонажа</label>');
    maps.ontoggle=()=>{
      if(!maps.open&&diagnostic){diagnostic=false;$('#normal-view').checked=false;LivePreview.request();}
    };
    for(const tab of $$('[data-scene-tab]'))tab.onclick=()=>showTab(tab.dataset.sceneTab);
    showTab('light');
    $('#scene-return').onclick=()=>audition(null);
    $('#scene-bg-mode').onchange=e=>{
      if(e.target.value==='image'&&!S.project.scene?.asset){
        e.target.value=getScene(S.project).background;$('#scene-image').click();return;
      }
      edit(s=>s.background=e.target.value);
    };
    $('#scene-format').onchange=e=>edit(s=>s.format=e.target.value);
    $('#scene-center').onclick=()=>edit(s=>Object.assign(s,{zoom:1,x:0,y:0}));
    $('#scene-full').onclick=()=>{$('#live-framing').value='full';LivePreview.request();};
    $('#scene-upload').onclick=()=>$('#scene-image').click();
    $('#scene-normal-upload').onclick=()=>$('#scene-normal').click();
    $('#scene-image').onchange=safely(e=>importBackdrop(e.target));
    $('#scene-normal').onchange=safely(e=>importBackdrop(e.target,true));
    $('#scene-clear').onclick=()=>{scheduledUploads++;edit(s=>{delete s.asset;delete s.normal_asset;s.background='transparent';s.obsBackground=false;});};
    $('#scene-normal-clear').onclick=()=>{scheduledUploads++;edit(s=>{delete s.normal_asset;});};
    $('#scene-jobs').onchange=safely(e=>{
      if(e.target.value)return setArtwork(e.target.value,false,S.project,++scheduledUploads,S.project.scene?.asset);
    });
    $('#scene-bg-normals').onchange=e=>edit(s=>s.backgroundNormals=e.target.checked);
    $('#scene-obs').onchange=e=>edit(s=>s.obsBackground=e.target.checked);
    $('#scene-character-normals').onchange=e=>{
      if(!e.target.checked){diagnostic=false;$('#normal-view').checked=false;}
      edit(s=>s.characterNormals=e.target.checked);
    };
    $('#scene-add').onclick=()=>edit((s,l)=>{
      if(s.lights.length>=3)return;
      s.lights.push({...lampDefaults,...[{}, {azimuth:0,elevation:76,color:'#ff9770'}, {azimuth:-90,elevation:0,color:'#ac80ff'}][s.lights.length]});
      selected=s.lights.length;l.enabled=true;
    });
    $('#scene-remove').onclick=()=>edit(s=>{if(selected>0)s.lights.splice(selected-1,1);selected=0;});
    $('#scene-active').onchange=e=>edit((s,l)=>{
      if(selected&&s.lights[selected-1])s.lights[selected-1].enabled=e.target.checked;
      else s.mainEnabled=e.target.checked;
      if(e.target.checked)l.enabled=true;
    });
    $('#scene-duet').onclick=()=>edit((s,l)=>{
      selected=0;
      Object.assign(l,{enabled:true,azimuth:0,elevation:65,color:'#ff433e',intensity:1.04,softness:.84,ambient:.32});
      s.lights=[{...lampDefaults,azimuth:-64,elevation:8,intensity:1.08,color:'#539cff'}];s.mainEnabled=s.characterNormals=true;
    });
    $('#light-enabled').onchange=e=>edit((s,l)=>{l.enabled=e.target.checked;});
    $('#light-preset').onchange=e=>{
      const preset=presets[e.target.value];if(!preset)return;
      edit((s,l)=>{
        if(selected&&s.lights[selected-1]){
          const {ambient,...light}=preset;s.lights[selected-1]=light;l.enabled=true;
        }else {Object.assign(l,preset);s.mainEnabled=true;}
      });
    };
    function adjust(fn,finish=false){
      const p=S.project,next=baseSettings(p);
      const source=next.scene.lights[selected-1]||next.lighting;
      fn(source,next.lighting,next.scene);
      if(finish){commit(next);return;}
      draft={id:p.id,...next};
      showPreset({...source,ambient:next.lighting.ambient});
      paintMarkers(next.scene,next.lighting);updateLabels();LivePreview.request();
    }
    for(const input of $$('[data-light],[data-scene-input]')){
      const update=(source,light,s)=>{
        const value=input.type==='color'?input.value:input.valueAsNumber;
        if(input.dataset.light){
          const key=input.dataset.light;
          (key==='ambient'?light:source)[key]=value;
        }else s[input.dataset.sceneInput]=value;
      };
      input.oninput=()=>adjust(update);
      input.onchange=()=>adjust(update,true);
    }
    const pad=$('#scene-directions');
    function aim(e,finish=false){
      const r=pad.getBoundingClientRect();
      const unit=v=>Math.max(0,Math.min(1,v));
      const a=Math.round(360*unit((e.clientX-r.left-9)/(r.width-18))-180);
      const h=Math.round(90-180*unit((e.clientY-r.top-9)/(r.height-18)));
      $('[data-light=azimuth]').value=a;$('[data-light=elevation]').value=h;
      adjust((source,light)=>{source.azimuth=a;source.elevation=h;light.enabled=true;},finish);
    }
    pad.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return;
      const marker=e.target.closest('[data-source]');
      if(marker){selected=+marker.dataset.source;refreshScene();}
      pad.setPointerCapture(e.pointerId);
      if(!marker)aim(e);
    };
    pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))aim(e);};
    pad.onpointerup=e=>{if(pad.hasPointerCapture(e.pointerId)&&draft)aim(e,true);};
    pad.onpointercancel=()=>{draft=null;refreshScene();LivePreview.request();};
  }

  function init(){
    mount();
    $('#stream-output').onclick=safely(openOutput);
    window.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('stage-only')){document.body.classList.remove('stage-only');LivePreview.request();}});
    $('#lighting-controls').ontoggle=()=>{if(!$('#lighting-controls').open&&diagnostic){diagnostic=false;$('#normal-view').checked=false;LivePreview.request();}};
    $('#normal-view').onchange=e=>{diagnostic=e.target.checked;LivePreview.request();};
    $('#normal-file').onchange=safely(async e=>{
      const file=e.target.files[0],p=S.project,l=p.layers.find(l=>l.id===$('#normal-layer').value);
      const driver=$('#normal-driver').value,q=p.parameters.find(q=>q.id===driver),at=$('#normal-at').valueAsNumber;
      e.target.value='';
      if(q&&(!Number.isFinite(at)||at<q.min||at>q.max||at===q.default))throw Error('Выберите значение в диапазоне параметра, отличное от нейтрального.');
      if(q&&l&&!l.normal_poses?.some(k=>k.parameter===driver)&&new Set(l.normal_poses?.map(k=>k.parameter)).size>=4)throw Error('На этом слое уже четыре управляющих параметра.');
      if(!file||!l)return;
      if(file.size>32*1024*1024)throw Error('Карта больше 32 МБ.');
      const content=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
      const {asset}=await api('normal-map',{content});
      if(S.project!==p||!p.layers.includes(l))throw Error('Проект изменился во время импорта.');
      const img=new Image();img.src='/assets/'+encodeURIComponent(asset);await img.decode();
      if(S.project!==p||!p.layers.includes(l))throw Error('Выбран другой проект.');
      S.images.set(asset,img);change(()=>{
        if(!driver){l.normal_asset=asset;delete l.atlas_relief;return;}
        l.normal_poses=(l.normal_poses||[]).filter(k=>!(k.parameter===driver&&(k.at>q.default)===(at>q.default)));
        l.normal_poses.push({parameter:driver,at,asset});
      });toast('Карта нормалей подключена к слою '+l.name);
    });
    const chooseEndpoint=()=>{
      const q=S.project.parameters.find(q=>q.id===$('#normal-driver').value);
      if(q){const input=$('#normal-at');input.min=q.min;input.max=q.max;input.value=q.default===q.max?q.min:q.max;}
      updateNormal();
    };
    $('#normal-driver').onchange=chooseEndpoint;$('#normal-at').oninput=updateNormal;
    $('#normal-layer').onchange=updateNormal;
    $('#normal-clear').onclick=()=>{const l=S.project.layers.find(l=>l.id===$('#normal-layer').value);if(!l)return;
      const q=S.project.parameters.find(q=>q.id===$('#normal-driver').value),at=$('#normal-at').valueAsNumber;
      change(()=>{if(q){l.normal_poses=(l.normal_poses||[]).filter(k=>!(k.parameter===q.id&&(k.at>q.default)===(at>q.default)));}else delete l.normal_asset;});};
  }
  function updateNormal(){
    const l=S.project.layers.find(l=>l.id===$('#normal-layer').value);
    const q=S.project.parameters.find(q=>q.id===$('#normal-driver').value),at=$('#normal-at').valueAsNumber;
    const bound=l?.normal_poses?.find(k=>k.parameter===q?.id&&(k.at>q.default)===(at>q.default));
    $('#normal-at-row').hidden=!q;$('#normal-file').disabled=!l;
    $('#normal-clear').disabled=q?!bound:!l?.normal_asset;
    $('#normal-clear').textContent=q?'Убрать карту состояния':'Вернуть автокарту';
    $('#normal-source').textContent=!l?'Добавьте слой':q?(bound?'Карта состояния при '+bound.at:'Состоянию можно назначить PNG'):(l.normal_asset?'Загружена PNG-карта':'Автоматический рельеф');
  }
  function showPreset(values){
    const match=Object.entries(presets).find(([,preset])=>Object.keys(preset)
      .every(key=>(selected&&key==='ambient')||values[key]===preset[key]));
    $('#light-preset').value=match?match[0]:'';
  }
  function paintMarkers(scene,light){
    const pad=$('#scene-directions'),chips=$('#scene-sources');
    if(!pad)return;
    const all=[{...light,enabled:scene.mainEnabled},...scene.lights];
    const current=$$('[data-source]',pad);
    if(current.length!==all.length){
      current.forEach(el=>el.remove());chips.replaceChildren();
      all.forEach((source,index)=>{
        const c=document.createElement('button'),dot=document.createElement('i');
        c.type='button';c.dataset.source=index;c.title=c.ariaLabel=index?'Свет '+(index+1):'Главный свет';
        c.textContent=index+1;
        c.onclick=()=>{selected=index;refreshScene();};
        chips.append(c);
        dot.dataset.source=index;dot.textContent=index+1;dot.setAttribute('aria-hidden','true');pad.append(dot);
      });
    }
    for(const node of $$('[data-source]',$('#lighting-controls'))){
      const idx=+node.dataset.source,src=all[idx];
      node.style.setProperty('--swatch',src.color);
      node.classList.toggle('muted',!light.enabled||!src.enabled);
      node.classList.toggle('active',idx===selected);
      if(node.tagName==='BUTTON')node.setAttribute('aria-pressed',String(idx===selected));
      else{
        const x=(src.azimuth+180)/360,y=(90-src.elevation)/180;
        node.style.left=`calc(${x*100}% + ${9-18*x}px)`;
        node.style.top=`calc(${y*100}% + ${9-18*y}px)`;
      }
    }
  }
  function updateLabels(){
    for(const i of $$('input[type=range]',$('#lighting-controls'))){
      const pos=100*(+i.value-i.min)/(i.max-i.min);
      i.style.setProperty('--amount',pos+'%');
      if(i.nextElementSibling?.tagName==='OUTPUT')
        i.nextElementSibling.textContent=['azimuth','elevation'].includes(i.dataset.light)?i.value+'°':Math.round(i.value*100)+'%';
    }
  }
  function refreshScene(){
    const p=S.project;if(!p||!$('#scene-sources'))return;
    const {scene:s,lighting:l}=state(p);
    if(selected>s.lights.length)selected=0;
    const source=s.lights[selected-1]||l;
    $('#scene-return').hidden=remote?.id!==p.id;
    $('#light-enabled').checked=l.enabled;
    $('#scene-active').checked=selected?source.enabled:s.mainEnabled;
    $('#scene-active-label').textContent=selected?'Свет '+(selected+1):'Главный свет';
    $('#scene-add').disabled=s.lights.length>=3;$('#scene-remove').hidden=!selected;
    $('#scene-character-normals').checked=s.characterNormals;
    if(!s.characterNormals)diagnostic=false;
    $('#normal-view').disabled=!s.characterNormals;
    $('#normal-view').checked=diagnostic;
    $('#scene-format').value=s.format;
    $('#scene-bg-mode').value=s.background;
    $('#scene-color-row').hidden=s.background!=='color';
    $('#scene-artwork').hidden=!s.asset;
    $('#scene-upload').textContent=s.asset?'Заменить фон…':'Загрузить фон…';
    $('#scene-obs').checked=s.obsBackground&&s.background!=='transparent';
    $('#scene-obs').disabled=s.background==='transparent';
    $('#scene-output-status').textContent=s.obsBackground&&s.background!=='transparent'
      ?'Фон виден и по ссылке, и в отдельном окне OBS.'
      :'По ссылке OBS фон прозрачный. В отдельном окне — зелёный.';
    $('#scene-bg-enabled').hidden=$('#scene-normal-clear').hidden=!s.normal_asset;
    $('#scene-bg-normals').checked=s.backgroundNormals;
    $('#scene-normal-upload').textContent=s.normal_asset?'Заменить карту фона…':'Карта нормалей фона…';
    const sample=$('#scene-sample');
    if(s.asset){
      const url='/assets/'+encodeURIComponent(s.asset);
      if(sample.getAttribute('src')!==url)sample.src=url;
    }else sample.removeAttribute('src');
    for(const input of $$('[data-scene-input]'))input.value=s[input.dataset.sceneInput];
    const values={...source,ambient:l.ambient};
    for(const el of $$('[data-light]'))el.value=values[el.dataset.light];
    paintMarkers(s,l);showPreset(values);updateLabels();
  }

  function panel(){
    const p=S.project,select=$('#normal-layer'),previous=select.value;
    select.replaceChildren(...p.layers.filter(l=>!l.mask_only).map(l=>new Option(l.name,l.id)));
    if([...select.options].some(o=>o.value===previous))select.value=previous;
    else if([...select.options].some(o=>o.value===S.layer))select.value=S.layer;
    const driver=$('#normal-driver'),stored=driver.value;
    driver.replaceChildren(new Option('Базовая поверхность',''),...p.parameters.filter(q=>q.min<q.max).map(q=>new Option(q.name,q.id)));
    if([...driver.options].some(o=>o.value===stored))driver.value=stored;
    refreshScene();jobs(p);updateNormal();
  }
  return {bake,validate:data=>checkedPatch(data,baseSettings(S.project)),getScene,applyScene,audition,preview,compose,hasOutput:()=>!!stream&&!stream.closed,frame,software,settings,init,panel,reset,present,direction,shading};
})();
