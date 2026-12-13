'use strict';
// All segmentation is local. Source pixels remain available on a hidden reference layer.
const Portrait=(()=>{
  function canvas(w,h){
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c;
  }
  async function asset(c){
    return (await api('asset',{content:c.toDataURL('image/png').split(',')[1]})).asset;
  }
  function mesh(name,asset,role,[x,y,w,h],n=5){
    const vertices=[],uv=[],triangles=[];
    for(let r=0;r<=n;r++)for(let k=0;k<=n;k++){
      vertices.push([x+w*k/n,y+h*r/n]);uv.push([k/n,r/n]);
      const i=r*(n+1)+k;
      if(r<n&&k<n)triangles.push([i,i+1,i+n+1],[i+1,i+n+2,i+n+1]);
    }
    return {name,id:crypto.randomUUID(),asset,role,vertices,uv,triangles,keys:{},opacity:1,visible:true};
  }
  function prepare(img){
    const scale=Math.min(1,1536/Math.max(img.width,img.height));
    const c=canvas(img.width*scale,img.height*scale);
    if(Math.min(c.width,c.height)<96)throw Error('Нужен портрет от 96 пикселей по каждой стороне.');
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);
    return c;
  }
  async function detect(c){
    let worker,timer;
    try{
      const image=await createImageBitmap(c);
      worker=new Worker('/capture-worker.js');
      const points=await new Promise((resolve,reject)=>{
        timer=setTimeout(reject,7500);
        worker.onerror=reject;
        worker.onmessage=({data})=>{
          if(data.type==='ready')worker.postMessage({type:'frame',image,time:performance.now()},[image]);
          else if(data.type==='result')resolve(data.result.faceLandmarks[0]);
          else reject();
        };
        worker.postMessage({type:'init'});
      });
      if(points){
        const center=(i,j)=>[(points[i].x+points[j].x)*c.width/2,(points[i].y+points[j].y)*c.height/2];
        const eyes=[center(33,133),center(362,263)].sort((a,b)=>a[0]-b[0]);
        if(eyes[1][0]-eyes[0][0]>.09*c.width)return {anchors:[...eyes,center(13,14)],detected:true};
      }
    }catch{}finally{clearTimeout(timer);worker?.terminate();}
    const d=Math.min(.30*c.width,.245*c.height);
    return {anchors:[[c.width/2-d/2,.42*c.height],[c.width/2+d/2,.42*c.height],[c.width/2,.42*c.height+.64*d]],detected:false};
  }
  // Flood from the border only. Interior highlights and sclera keep their original colour.
  function matte(c){
    const w=c.width,h=c.height,g=c.getContext('2d'),im=g.getImageData(0,0,w,h),a=im.data;
    const pixels=[0,w-1,w*(h-1),w*h-1].map(i=>a.slice(i*4,i*4+4));
    const similar=(p,q)=>p[3]>235&&q[3]>235&&Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])<30;
    const bg=pixels.find(p=>pixels.filter(q=>similar(p,q)).length>=3);
    if(!bg)return;
    const queue=new Int32Array(w*h);let n=0;
    function add(i){
      if(a[i*4+3]>235&&Math.hypot(a[i*4]-bg[0],a[i*4+1]-bg[1],a[i*4+2]-bg[2])<32){
        a[i*4+3]=0;queue[n++]=i;
      }
    }
    for(let i=0;i<w;i++){add(i);add(w*(h-1)+i);}
    for(let i=0;i<h;i++){add(i*w);add(i*w+w-1);}
    for(let k=0;k<n;k++){
      const i=queue[k];if(i%w)add(i-1);if((i+1)%w)add(i+1);if(i>=w)add(i-w);if(i<w*(h-1))add(i+w);
    }
    if(n<w*h*.78)g.putImageData(im,0,0);
  }
  function ellipse(g,x,y,w,h){
    g.beginPath();g.ellipse(x,y,w,h,0,0,Math.PI*2);g.closePath();
  }
  async function separate(source,anchors,name,remove=true){
    const [[ax,ay],[bx,by],[mx,my]]=anchors,d=bx-ax,cx=(ax+bx)/2,cy=(ay+by)/2;
    if(d<20||d*3.52>4095||my<cy+d*.2||Math.abs(ay-by)>d*.35||mx<ax||mx>bx)throw Error('Нужен анфас. Слева и справа отметьте зрачки, ниже — центр рта.');
    const w=source.width,h=source.height;
    const p=await api('template',{name:name.slice(0,95)||'Портрет',width:w,height:h});
    const base=prepare(source);if(remove)matte(base);
    const g=base.getContext('2d',{willReadFrequently:true});
    const skin=(x,y)=>{
      const pixel=g.getImageData(Math.round(x),Math.round(y),1,1).data;
      return pixel[3]>128?'rgb('+[...pixel.slice(0,3)].join(',')+')':'#f7c7b2';
    };
    const jobs=[];
    function part(role,name,x,y,r,s,paint,visible=true){
      const left=Math.floor(x-r),top=Math.floor(y-s),c=canvas(2*r,2*s);
      const b=c.getContext('2d');b.translate(-left,-top);paint(b);
      jobs.push([c,{...mesh(name,'',role,[left,top,c.width,c.height],role==='face'?10:5),visible}]);
    }
    part('','Оригинал',w/2,h/2,w/2,h/2,b=>b.drawImage(source,0,0),false);
    const chin=my+d*.49,head=b=>ellipse(b,cx,chin-1.52*d,1.76*d,1.52*d);
    part('body','Корпус',w/2,h/2,w/2,h/2,b=>{
      b.drawImage(base,0,0);b.globalCompositeOperation='destination-out';head(b);b.fill();
      b.globalCompositeOperation='destination-over';b.fillStyle=skin(cx,my+.23*d);
      ellipse(b,cx,chin,.26*d,.20*d);b.fill();
    });
    const eyes=[[ax,ay,'R','Правый'],[bx,by,'L','Левый']];
    part('face','Лицо и волосы',cx,chin-1.52*d,1.76*d,1.52*d,b=>{
      head(b);b.clip();b.drawImage(base,0,0);b.globalCompositeOperation='source-atop';
      const cover=(x,y,r,s,color)=>{
        b.save();b.translate(x,y);b.scale(r,s);
        const f=b.createRadialGradient(0,0,.69,0,0,1);f.addColorStop(0,color);f.addColorStop(1,color.replace('rgb(','rgba(').replace(')',',0)').replace('#f7c7b2','#f7c7b200'));
        b.fillStyle=f;b.fillRect(-1,-1,2,2);b.restore();
      };
      for(const [x,y] of eyes){
        const tone=skin(x,y+.31*d);cover(x,y,.435*d,.354*d,tone);cover(x,y-.32*d,.368*d,.17*d,tone);
      }
      cover(mx,my,.37*d,.22*d,skin(mx+.33*d,my));
    });
    function stroke(b,x,y,width,curve,thick){
      b.lineCap='round';b.strokeStyle='#361f27';b.lineWidth=d*thick;
      b.beginPath();b.moveTo(x-d*width,y);b.quadraticCurveTo(x,y+curve*d,x+d*width,y);b.stroke();
    }
    for(const [x,y,s,label] of eyes){
      const add=(role,title,dy,r,h,fn)=>part(s+'.'+role,label+' · '+title,x,y+d*dy,d*r,d*h,fn);
      add('white','Белок',0,.31,.21,b=>{ellipse(b,x,y,.299*d,.169*d);b.fillStyle='#fff8f4';b.fill();});
      add('iris','Радужка',0,.17,.21,b=>{ellipse(b,x,y,d*.155,d*.175);b.clip();b.drawImage(base,0,0);});
      add('upper','Верхнее веко',-.09,.32,.13,b=>stroke(b,x,y,.299,-.35,.033));
      add('lower','Нижнее веко',.115,.31,.105,b=>stroke(b,x,y+.025*d,.26,.266,.008));
      add('closed','Закрытое веко',.055,.32,.11,b=>stroke(b,x,y+.04*d,.288,.105,.034));
      add('brow','Бровь',-.33,.26,.085,b=>stroke(b,x,y-.302*d,.213,-.1,.033));
    }
    part('mouth','Линия губ',mx,my,.22*d,.08*d,b=>stroke(b,mx,my,.18,.056,.019));
    part('inside','Полость рта',mx,my+.094*d,.23*d,.16*d,b=>{ellipse(b,mx,my+.094*d,.226*d,.157*d);b.fillStyle='#692b35';b.fill();});
    part('teeth','Зубы',mx,my-.036*d,.17*d,.038*d,b=>{ellipse(b,mx,my-.036*d,.17*d,.038*d);b.fillStyle='#fff6ee';b.fill();});
    part('tongue','Язык',mx,my+.203*d,.169*d,.07*d,b=>{ellipse(b,mx,my+.203*d,.169*d,.07*d);b.fillStyle='#eb7979';b.fill();});
    for(const [c,l] of jobs){l.asset=await asset(c);p.layers.push(l);}
    return p;
  }
  function mask(img,points,strokes){
    const c=canvas(img.width,img.height),g=c.getContext('2d');
    g.fillStyle=g.strokeStyle='#caabff';g.lineCap=g.lineJoin='round';
    g.beginPath();for(const p of points)g.lineTo(...p);g.closePath();g.fill();
    for(const s of strokes){
      g.globalCompositeOperation=s.erase?'destination-out':'source-over';
      g.lineWidth=s.size;g.beginPath();g.moveTo(...s.points[0]);
      for(const p of s.points)g.lineTo(...p);
      g.stroke();g.beginPath();g.arc(...s.points[0],s.size/2,0,Math.PI*2);g.fill();
    }
    return c;
  }
  async function cut(l,img,points,keep,name,strokes=[],edge=0){
    if(points.length<3&&!strokes.length)throw Error('Выделите контур хотя бы тремя точками.');
    if(Avatar.protect(l,S.project)||l.masks?.length||l.normal_poses?.length||l.normal_asset||l.mask_only||S.project.layers.some(n=>n.masks?.includes(l.id)))throw Error('Для вырезания выберите исходный слой без привязок и масок.');
    const [x,y,w,h]=HeadTurn.bounds(l.vertices);
    if(l.uv.some(([u,v],i)=>Math.hypot(x+u*w-l.vertices[i][0],y+v*h-l.vertices[i][1])>.01))throw Error('Сначала вырежьте деталь на исходной прямоугольной сетке.');
    const c=canvas(img.width,img.height),b=c.getContext('2d');
    const radius=Math.max(0,Math.min(24,edge));
    const selection=mask(img,points,strokes);
    if(radius)b.filter='blur('+radius+'px)';
    b.drawImage(selection,0,0);b.filter='none';
    b.globalCompositeOperation='source-in';b.drawImage(img,0,0);
    const rgba=b.getImageData(0,0,c.width,c.height).data;
    let u=c.width,v=c.height,right=0,bottom=0;
    for(let i=3;i<rgba.length;i+=4)if(rgba[i]){
      const x=(i>>>2)%c.width,y=Math.floor((i>>>2)/c.width);
      u=Math.min(u,x);v=Math.min(v,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);
    }
    const r=right-u,s=bottom-v;
    if(r<2||s<2)throw Error('Слишком маленькая область.');
    const crop=canvas(r,s),ctx=crop.getContext('2d');ctx.drawImage(c,-u,-v);
    if(!ctx.getImageData(0,0,r,s).data.some((n,i)=>i%4===3&&n))throw Error('В области нет рисунка.');
    const part=mesh(name.slice(0,110)||'Деталь',await asset(crop),'',[x+w*u/img.width,y+h*v/img.height,w*r/img.width,h*s/img.height]);
    delete part.role;
    let original=l.asset;
    if(!keep){
      b.globalCompositeOperation='source-over';b.clearRect(0,0,c.width,c.height);b.drawImage(img,0,0);
      b.globalCompositeOperation='destination-out';if(radius)b.filter='blur('+radius+'px)';b.drawImage(selection,0,0);original=await asset(c);
    }
    return {part,original};
  }
  return {detect,prepare,separate,cut,mask,mesh,asset,canvas,matte};
})();
