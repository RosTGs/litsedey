'use strict';
// GPU rasterization shares triangle edges exactly, avoiding Canvas2D clip seams.
class MeshRenderer {
  constructor(){
    this.canvas=document.createElement('canvas');
    const gl=this.gl=this.canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,preserveDrawingBuffer:true});
    if(!gl)throw Error('WebGL недоступен');
    const shader=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;};
    const program=this.program=gl.createProgram();
    gl.attachShader(program,shader(gl.VERTEX_SHADER,'attribute vec2 position; attribute vec2 uv; uniform vec2 resolution; varying vec2 texcoord; void main(){vec2 clip=position/resolution*2.0-1.0;gl_Position=vec4(clip.x,-clip.y,0.0,1.0);texcoord=uv;}'));
    const derivatives=!!gl.getExtension('OES_standard_derivatives');
    gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`
      ${derivatives?'#extension GL_OES_standard_derivatives : enable\n#define FILTER_ART':''}
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      varying vec2 texcoord;
      uniform vec2 artSize;
      uniform sampler2D image, normalMap, pose0, pose1, pose2, pose3;
      uniform vec4 poseWeights;
      uniform sampler2D clipMask;
      uniform highp vec2 resolution;
      uniform float clipMode;
      vec3 directionAt(vec4 t){return t.rgb*2.0-vec3(t.a)+vec3(0.0,0.0,1.0-t.a);}
      uniform float opacity, mode, ambient;
      uniform vec4 directionSoftness[4];
      uniform vec3 lightRGB[4];
      uniform int lampCount;
      // Most part textures are NPOT. Sample inside the footprint of a stage pixel
      // on minification without requiring mipmaps or blurring 1:1 atlas reads.
      vec4 sampleArt(){
        #ifdef FILTER_ART
          vec2 dx=dFdx(texcoord),dy=dFdy(texcoord);
          vec2 shrink=vec2(length(dx*artSize),length(dy*artSize));
          if(max(shrink.x,shrink.y)>1.05){
            vec2 amount=0.25*smoothstep(vec2(1.05),vec2(1.95),shrink);
            vec2 a=dx*amount.x, b=dy*amount.y;
            return 0.25*(texture2D(image,texcoord+a+b)+texture2D(image,texcoord-a+b)+
                         texture2D(image,texcoord+a-b)+texture2D(image,texcoord-a-b));
          }
        #endif
        return texture2D(image,texcoord);
      }
      void main(){
        vec4 art=sampleArt()*opacity;
        if(mode>0.5){
          vec4 tex=texture2D(normalMap,texcoord);
          vec3 raw=tex.rgb*2.0-vec3(tex.a)+vec3(0.0,0.0,1.0-tex.a);
          vec3 base=raw;
          if(poseWeights.x>0.0)raw+=(directionAt(texture2D(pose0,texcoord))-base)*poseWeights.x;
          if(poseWeights.y>0.0)raw+=(directionAt(texture2D(pose1,texcoord))-base)*poseWeights.y;
          if(poseWeights.z>0.0)raw+=(directionAt(texture2D(pose2,texcoord))-base)*poseWeights.z;
          if(poseWeights.w>0.0)raw+=(directionAt(texture2D(pose3,texcoord))-base)*poseWeights.w;
          vec3 n=raw/max(length(raw),0.0001);
          // Add the fill once. Each source shares this texel's deformed tangent frame.
          vec3 illumination=vec3(ambient);
          for(int i=0;i<4;i++){
            if(i<lampCount){
              float d=dot(n,directionSoftness[i].xyz);
              float diffuse=mix(clamp((d-0.17)*32.0+0.5,0.0,1.0),max(d,0.0),directionSoftness[i].w);
              illumination+=lightRGB[i]*diffuse;
            }
          }
          art.rgb=mode>1.5?(n*0.5+0.5)*art.a:min(vec3(art.a),art.rgb*illumination);
        }
        if(clipMode>0.5){
          float mask=texture2D(clipMask,gl_FragCoord.xy/resolution).a;
          art*=clipMode>1.5?1.0-mask:mask;
        }
        gl_FragColor=art;
      }`));
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Не удалось создать рендерер');
    gl.useProgram(program);this.position=gl.getAttribLocation(program,'position');this.uv=gl.getAttribLocation(program,'uv');this.resolution=gl.getUniformLocation(program,'resolution');this.opacity=gl.getUniformLocation(program,'opacity');
    this.buffer=gl.createBuffer();this.textures=new Map();this.normals=new Map();this.poseTextures=new Map();
    this.uniforms=Object.fromEntries(['artSize','clipMode','mode','ambient','lampCount','directionSoftness','lightRGB','poseWeights'].map(name=>[name,gl.getUniformLocation(program,name)]));
    gl.uniform1i(gl.getUniformLocation(program,'image'),0);gl.uniform1i(gl.getUniformLocation(program,'normalMap'),1);
    for(let i=0;i<4;i++)gl.uniform1i(gl.getUniformLocation(program,'pose'+i),i+2);
    gl.uniform1i(gl.getUniformLocation(program,'clipMask'),6);
    this.maskBuffer=gl.createFramebuffer();
    this.maskTexture=this.texture(new ImageData(1,1));
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    this.canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true;});
  }
  texture(source) {
    const gl=this.gl,t=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    return t;
  }
  render(project,images,deform,lighting,direct=false){
    if(this.lost)throw Error('Графический контекст потерян. Перезапустите окно редактора.');
    const gl=this.gl;
    if(this.canvas.width!==project.width||this.canvas.height!==project.height){this.canvas.width=project.width;this.canvas.height=project.height;}
    gl.viewport(0,0,project.width,project.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.useProgram(this.program);gl.uniform2f(this.resolution,project.width,project.height);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.enableVertexAttribArray(this.position);gl.enableVertexAttribArray(this.uv);gl.vertexAttribPointer(this.position,2,gl.FLOAT,false,16,0);gl.vertexAttribPointer(this.uv,2,gl.FLOAT,false,16,8);
    const u=this.uniforms;
    gl.uniform1f(u.mode,lighting?(lighting.diagnostic?2:1):0);
    if(lighting){
      gl.uniform1f(u.ambient,lighting.light.ambient);
      gl.uniform1i(u.lampCount,lighting.sources.length);
      if(lighting.sources.length)gl.uniform3fv(u.lightRGB,lighting.radiance);
    }
    // One scratch attachment per renderer, reused for consecutive siblings.
    // Avoid a full GPU → canvas → GPU round-trip for every masked drawable.
    const draw=(l,mask=null,asMask=false)=>{
      if(!images.has(l.asset))return;
      const opacity=Rig.opacity(l,project.parameters);if(opacity===0)return;
      gl.uniform1f(u.mode,!asMask&&lighting?(lighting.diagnostic?2:1):0);
      gl.uniform1f(u.clipMode,mask?(l.mask_invert?2:1):0);
      gl.activeTexture(gl.TEXTURE0);
      const source=images.get(l.asset);
      gl.uniform2f(u.artSize,source.naturalWidth||source.width,source.naturalHeight||source.height);
      let texture=this.textures.get(l.asset);
      if(!texture){texture=this.texture(source);this.textures.set(l.asset,texture);}
      gl.bindTexture(gl.TEXTURE_2D,texture);gl.uniform1f(this.opacity,opacity);
      gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,mask||texture);
      const vertices=deform(l);
      gl.activeTexture(gl.TEXTURE1);
      if(lighting&&!asMask){
        const material=lighting.material(l,vertices);
        const {map,directions,detailMaps=[],weights=[]}=material;
        let entry=this.normals.get(l.id);
        if(entry?.source!==map){
          if(entry)gl.deleteTexture(entry.texture);
          entry={source:map,texture:this.texture(map)};this.normals.set(l.id,entry);
        }
        gl.bindTexture(gl.TEXTURE_2D,entry.texture);
        if(directions.length)gl.uniform4fv(u.directionSoftness,directions);
        const slots=[0,0,0,0];
        for(let i=0;i<4;i++){
          gl.activeTexture(gl.TEXTURE0+i+2);
          const source=detailMaps[i];
          let target=entry.texture;
          if(source){
            target=this.poseTextures.get(source);
            if(!target){target=this.texture(source);this.poseTextures.set(source,target);}
            slots[i]=weights[i];
          }
          gl.bindTexture(gl.TEXTURE_2D,target);
        }
        gl.uniform4fv(u.poseWeights,slots);
      }else{
        // All sampler units must be complete even in the unlit shader branch.
        for(let unit=1;unit<=5;unit++){
          gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture);
        }
      }
      const data=[];for(const tri of l.triangles)for(const i of tri)data.push(...vertices[i],...l.uv[i]);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/4);
    };
    const byId=direct&&new Map(project.layers.map(l=>[l.id,l]));
    let current=null;
    for(const l of project.layers){
      if(!l.visible||(direct&&l.mask_only))continue;
      if(!direct||!l.masks?.length){draw(l);continue;}
      const id=l.masks[0];
      if(current!==id){
        gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,this.maskTexture);
        const size=project.width+'x'+project.height;
        if(size!==this.maskSize){
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,project.width,project.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
          this.maskSize=size;
        }
        gl.bindTexture(gl.TEXTURE_2D,null);gl.bindFramebuffer(gl.FRAMEBUFFER,this.maskBuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.maskTexture,0);
        try{gl.clear(gl.COLOR_BUFFER_BIT);draw(byId.get(id),null,true);}
        finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);}
        current=id;
      }
      draw(l,this.maskTexture);
    }
    return this.canvas;
  }
}

// Both renderers feed the same mask compositor, including the non-WebGL fallback.
class SoftwareMeshRenderer {
  constructor(){this.canvas=document.createElement('canvas');}
  render(p,images,deform,lighting){
    const c=this.canvas;if(c.width!==p.width||c.height!==p.height){c.width=p.width;c.height=p.height;}
    const g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);
    for(const l of p.layers){if(!l.visible||!images.has(l.asset))continue;const vs=deform(l),source=images.get(l.asset),image=lighting?StageLight.software(l,source,lighting.material(l,vs),lighting):source;g.globalAlpha=Rig.opacity(l,p.parameters);
      for(const tri of l.triangles){const src=tri.map(i=>[l.uv[i][0]*(image.naturalWidth||image.width),l.uv[i][1]*(image.naturalHeight||image.height)]),dst=tri.map(i=>vs[i]);
        const [[u0,v0],[u1,v1],[u2,v2]]=src,det=u0*(v1-v2)+u1*(v2-v0)+u2*(v0-v1);if(Math.abs(det)<1e-8)continue;
        const coeff=a=>[(a[0]*(v1-v2)+a[1]*(v2-v0)+a[2]*(v0-v1))/det,(a[0]*(u2-u1)+a[1]*(u0-u2)+a[2]*(u1-u0))/det,(a[0]*(u1*v2-u2*v1)+a[1]*(u2*v0-u0*v2)+a[2]*(u0*v1-u1*v0))/det];
        const [a,c,e]=coeff(dst.map(v=>v[0])),[b,d,f]=coeff(dst.map(v=>v[1]));g.save();g.beginPath();dst.forEach((v,i)=>i?g.lineTo(...v):g.moveTo(...v));g.closePath();g.clip();g.transform(a,b,c,d,e,f);g.drawImage(image,0,0);g.restore();}
    }g.globalAlpha=1;return c;
  }
}
class SceneRenderer {
  constructor(){try{this.mesh=new MeshRenderer();}catch(e){this.mesh=new SoftwareMeshRenderer();}this.canvas=document.createElement('canvas');this.surfaces=[];}
  render(p,images,deform,lighting){
    if(this.mesh.lost)this.mesh=new SoftwareMeshRenderer();
    if(this.mesh.poseTextures?.size){
      const used=new Set(p.layers.flatMap(l=>(l.normal_poses||[]).map(k=>images.get(k.asset))));
      for(const [source,t] of this.mesh.poseTextures)if(!used.has(source)&&!lighting?.relief?.has(source)){this.mesh.gl.deleteTexture(t);this.mesh.poseTextures.delete(source);}
    }
    if(this.mesh.textures){const used=new Set(p.layers.map(l=>l.asset));for(const [id,t] of this.mesh.textures)if(!used.has(id)){this.mesh.gl.deleteTexture(t);this.mesh.textures.delete(id);}}
    if(this.mesh.normals){
      const ids=new Set(p.layers.map(l=>l.id));
      for(const [id,entry] of this.mesh.normals)if(!ids.has(id)){this.mesh.gl.deleteTexture(entry.texture);this.mesh.normals.delete(id);}
    }
    if(this.mesh.maskTexture&&p.layers.some(l=>l.masks?.length)){
      const flat=new Set(p.layers.filter(l=>!l.masks?.length).map(l=>l.id));
      if(p.layers.every(l=>!l.masks?.length||(l.masks.length===1&&flat.has(l.masks[0]))))
        return this.mesh.render(p,images,deform,lighting,true);
    }
    if(!p.layers.some(l=>l.masks?.length)){for(const c of this.surfaces){c.width=0;c.height=0;}this.surfaces=[];return this.mesh.render({...p,layers:p.layers.filter(l=>!l.mask_only)},images,deform,lighting);}
    const free=[...this.surfaces],busy=new Set(),surface=()=>{const c=free.pop()||document.createElement('canvas');if(!this.surfaces.includes(c))this.surfaces.push(c);busy.add(c);if(c.width!==p.width||c.height!==p.height){c.width=p.width;c.height=p.height;}else c.getContext('2d').clearRect(0,0,c.width,c.height);return c;};
    const release=c=>{if(busy.delete(c))free.push(c);};
    if(this.canvas.width!==p.width||this.canvas.height!==p.height){this.canvas.width=p.width;this.canvas.height=p.height;}
    const ctx=this.canvas.getContext('2d');ctx.clearRect(0,0,p.width,p.height);
    const lookup=new Map(p.layers.map(l=>[l.id,l])),refs=new Map(),seen=new Set(),cache=new Map();
    const reference=id=>refs.set(id,(refs.get(id)||0)+1);
    const visit=l=>{if(seen.has(l.id))return;seen.add(l.id);for(const id of l.masks||[]){reference(id);visit(lookup.get(id));}};
    for(const l of p.layers)if(l.visible&&!l.mask_only&&l.masks?.length){reference(l.id);visit(l);}
    const consume=(id,c)=>{const count=(refs.get(id)||1)-1;refs.set(id,count);if(count===0){cache.delete(id);release(c);}};
    const raster=l=>{
      if(cache.has(l.id))return cache.get(l.id);
      const c=surface(),g=c.getContext('2d');g.drawImage(this.mesh.render({...p,layers:[{...l,visible:true}]},images,deform,lighting),0,0);
      if(l.masks?.length){const m=surface(),mg=m.getContext('2d');for(const id of l.masks){const src=raster(lookup.get(id));mg.drawImage(src,0,0);consume(id,src);}g.globalCompositeOperation=l.mask_invert?'destination-out':'destination-in';g.drawImage(m,0,0);g.globalCompositeOperation='source-over';release(m);}
      cache.set(l.id,c);return c;
    };
    let batch=[];const flush=()=>{if(batch.length){ctx.drawImage(this.mesh.render({...p,layers:batch},images,deform,lighting),0,0);batch=[];}};
    for(const l of p.layers)if(l.visible&&!l.mask_only){if(l.masks?.length){flush();const c=raster(l);ctx.drawImage(c,0,0);consume(l.id,c);}else batch.push(l);}flush();
    return this.canvas;
  }
}
