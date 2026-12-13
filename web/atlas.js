'use strict';
// A single image request produces the underpaint and the visible parts together.
// Rigging coordinates below are in the same 1000 × 1160 stage for every design.
const Atlas = (() => {
  const example='Вега, ведущая ночного радио. Тёмно-синие волосы с бирюзовыми кончиками, янтарные глаза, белый китель со звёздами.';
  const prompt=brief=>`A professional 2D VTuber animation cutout sprite atlas for ${brief}
Square image, completely solid flat pure white background. Exactly NINE isolated game sprites in a strict invisible THREE COLUMN by THREE ROW square grid. In every cell center just one self-contained object filling 82% of its cell, generous equal white gutters separating every sprite. Each piece illustrated from direct front view, straight on, perfectly level. Meticulously finished high-end Japanese anime game art, elegant fine dark tapered ink, beautiful luminous highlights, subtle smooth gradient shadows and graphic cel shading, delicate reflected rim light, saturated jewel tones, clean sharp silhouette. Each sprite in this list once. No assembled character.
TOP ROW left to right:
1 a solid complete BACK HAIR mass for the bob, backside view, closed solid hair-colored center and layered wavy curling tufts at the sides and ends matching the description. No face opening. 
2 a bald, BLANK warm peach anime oval head shape, rounded forehead, softly pointed chin, delicate blush on cheeks, NO facial features whatsoever, no eyes no nose no mouth no brows no hair no ears no neck. Completely smooth.
3 FRONT BANGS HAIR CAP ONLY. Domed round crown with shiny curved parted layered angular wispy bangs, arcing up in middle and sweeping down at sides. Same hair color and streaks as specified. This is just the top of hair and fringe with pointed ends, NO head, no face.
MIDDLE ROW left to right:
4 a single long loose flowing tapered S shaped lock of hair with matching ends, isolated vertical curving strand group, with pointed tips.
5 ONE front-view headless symmetrical upper torso from shoulders to waist wearing the described clothing with sleeves at rest, coordinated details, NO head, NO neck skin, NO hands, flat bottom cropped waist edge.
6 one large detailed round anime IRIS in the specified eye color, glossy dark pupil, gold sparkling light reflections, exquisite jewel gradients and fine star flecks, perfectly round disk. Just the iris without eyelid, lashes or sclera.
BOTTOM ROW left to right:
7 a raised right hand giving a hello wave, palm facing viewer, five fingers, thumb on image-right, with a coordinated cuff and vertical long forearm sleeve pointing down. Only the hand and forearm.
8 a single elegant gold and teal gemstone four-point compass star pin for the hair, no background. 
9 a second raised right hand doing the V peace sign, palm facing viewer, same cuff and long vertical forearm sleeve pointing down. Only the hand and forearm.
No lettering, no icons besides the specified pin, no labels, no border, no grid lines, no backdrop or shadows. All nine pieces fully separated.`;
  const bodyPrompt=brief=>`Design: ${brief}. A separate matching square animation sprite sheet, strict invisible 3 by 3 equal grid of nine isolated pieces, front view, adult anime VTuber uniform design. Same style, palette, materials and garments. Solid pure white background. Leave white gutters between sprites. No head, no complete character, no text, no lines or borders.
Row 1: LEFT a sleeveless torso of the jacket from high collar down to waist, without arms or head. CENTER only a single upper arm jacket sleeve from rounded shoulder to elbow, vertically down. RIGHT only one forearm sleeve from elbow to wrist, vertically down, decorated cuff, no hand.
Row 2: LEFT one bare right hand, relaxed, fingers pointing down. CENTER one elegant matching flared pleated uniform skirt with belt and decorative hem. RIGHT one fully clothed thigh, dark opaque fabric from hip to knee, vertically down.
Row 3: LEFT one dark stocking covering lower leg from knee to ankle, vertically down. CENTER one single matching ankle boot from front, no leg. RIGHT a single closed right fist with wrist pointing up. Anime cel shading, elegant tapered ink. No other objects.`;
  const slots=['затылок','лицо','чёлка','прядь','корпус','радужка','ладонь','украшение','жест V'];
  const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(v,b));
  // Local edition is deliberately finite. Palette changes keep the ink and highlights.
  const colours=[
    [/бирюз|turquoise|teal|mint|мятн/,171],[/голуб|лазур|cyan|sky blue/,195],
    [/син(и|е|я|ю)|blue|navy/,228],[/фиолет|сирен|лаванд|purple|violet|lilac/,266],
    [/розов|pink|rose/,331],[/красн|рубинов|рыж|red|copper/,9],[/зел[её]н|green|изумруд/,148],
    [/золот|ж[её]лт|янтар|медов|gold|amber|yellow/,35],
    [/бел(ы|о|ая)|сед(ы|ая)|серебр|светл|блонд|white|platinum|silver|blond/,-1],
    [/ч[её]рн|ворон|black/,-2]];
  function style(text){
    const t=text.toLowerCase(),tones={};
    const specs=[['hair',/волос|кос[ыау]|каре|hair|локон/],['iris',/глаз|радуж|оч[иь]|eyes?|iris/],['suit',/форм[аеуы]|жакет|ки[тм]ел|костюм|куртк|одежд|coat|suit|jacket|мундир/]];
    for(const phrase of t.split(/[,.;!\n]/)){
      const words=phrase.trim().split(/\s+/);
      for(const [key,re] of specs){
        const index=words.findIndex(w=>re.test(w));if(index<0)continue;
        for(const i of [index,index-1,index+1,index-2,index+2]){
          if(!words[i])continue;
          const val=colours.find(([regex])=>regex.test(words[i]));
          if(val){tones[key]=val[1];break;}
        }
      }
    }
    return {tones,short:/коротк|short hair/.test(t),long:/длинн|long hair/.test(t),
      pin:!/без (брош|украш|зв[её]зд|закол)|no (pin|star)/.test(t),
      freckles:/веснуш|freckles/.test(t),cat:/кошач|неко|cat ears|catgirl/.test(t)};
  }
  function recolour(data,slot,hue){
    if(hue==null||(slot===4&&hue===-1)||(slot===5&&hue===35)||(slot!==4&&slot!==5&&hue===228))return;
    const c=[0,8,4].map(n=>{const k=(n+hue/30)%12;return .5-.5*clamp(Math.min(k-3,9-k),-1,1);});
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      const r=data[i],g=data[i+1],b=data[i+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b),s=hi-lo;
      if(slot===4&&(hi<118||s>87||b>r+15))continue;
      const v=(r*.3+g*.55+b*.15)/255;
      const t=slot===4?clamp((hi-108)/70)*clamp((90-s)/45):slot===5?clamp(s/20):clamp((b-r+2)/12);
      if(!t)continue;
      const l=hue===-1?Math.pow(v,.36):hue===-2?v*.39:slot===4?v*.75:Math.pow(v,.83);
      const chroma=hue<0?.045:Math.min(.94,slot===4?.65:s/hi+.28);
      for(let j=0;j<3;j++){
        const rgb=l+(hue<0?(j-1)*.025:(2*c[j]-1)*chroma)*Math.min(l,1-l);
        data[i+j]+=(255*rgb-data[i+j])*t;
      }
    }
  }
  // Estimate gutters from occupied rows and columns. Never cut the image into
  // literal thirds: a long sleeve or the crown can easily cross a nominal edge.
  function split(img,tones={},body=false){
    const {canvas,matte}=Portrait;
    const k=Math.min(1,2400/Math.max(img.width,img.height)),c=canvas(img.width*k,img.height*k);
    const w=c.width,h=c.height,g=c.getContext('2d',{willReadFrequently:true});
    if(w<480||h<480||Math.abs(w/h-1)>.14)throw Error('Нужен квадратный лист 3 × 3 от 480 пикселей.');
    g.drawImage(img,0,0,w,h);matte(c);
    const data=g.getImageData(0,0,w,h).data;
    const xHist=new Uint32Array(w),yHist=new Uint32Array(h);
    for(let i=0;i<w*h;i++)if(data[i*4+3]>100){xHist[i%w]++;yHist[Math.floor(i/w)]++;}
    function cuts(a){
      const size=a.length;
      return [0,...[1,2].map(n=>{
        const target=Math.round(size*n/3),r=Math.floor(size*.075);
        let best=Infinity,idx=target;
        for(let i=target-r;i<=target+r;i++){
          const cost=a[i]+a[i-1]+a[i+1]+.05*Math.abs(i-target);
          if(cost<best){best=cost;idx=i;}
        }
        if(a[idx]>.025*size)throw Error('Детали слились или фон неоднородный. Нужен лист 3 × 3 с просветами, на белом или прозрачном фоне.');
        return idx;
      }),size];
    }
    const xs=cuts(xHist),ys=cuts(yHist);
    const names=body?['жакет','плечо','рукав','кисть','юбка','бедро','голень','ботинок','кулак']:slots;
    return names.map((label,j)=>{
      const x0=xs[j%3],x1=xs[j%3+1],y0=ys[Math.floor(j/3)],y1=ys[Math.floor(j/3)+1];
      let l=x1,r=x0,t=y1,b=y0,count=0;
      // Select connected artwork rather than isolated specks, signatures or border noise.
      const W=x1-x0,H=y1-y0,seen=new Uint8Array(W*H),q=new Int32Array(W*H),components=[];
      function visit(i,tail){
        if(!seen[i]){
          seen[i]=1;
          if(data[4*((y0+Math.floor(i/W))*w+x0+i%W)+3]>75)q[tail++]=i;
        }
        return tail;
      }
      for(let i=0;i<seen.length;i++){
        if(seen[i])continue;
        let n=visit(i,0);
        if(!n)continue;
        let a=W,z=0,u=H,v=0;
        for(let k=0;k<n;k++){
          const p=q[k],x=p%W,y=Math.floor(p/W);
          a=Math.min(a,x);z=Math.max(z,x);u=Math.min(u,y);v=Math.max(v,y);
          if(x)n=visit(p-1,n);if(x<W-1)n=visit(p+1,n);
          if(y)n=visit(p-W,n);if(y<H-1)n=visit(p+W,n);
        }
        if(n>W*H*.001)components.push({a,z,u,v,n});
      }
      components.sort((a,b)=>b.n-a.n);
      for(const obj of components){
        if(obj.n<components[0].n*.025)continue;
        l=Math.min(l,x0+obj.a);r=Math.max(r,x0+obj.z);t=Math.min(t,y0+obj.u);b=Math.max(b,y0+obj.v);count+=obj.n;
      }
      const ratio=(r-l+1)/(b-t+1);
      const ranges=body?[[.4,1.3],[.17,.9],[.11,.8],[.16,.85],[.62,2],[.16,.9],[.1,.78],[.22,.95],[.28,1]]:[[.58,1.9],[.58,1.21],[.61,2.4],[.09,1.02],[.58,1.75],[.66,1.38],[.13,.91],[.24,2.1],[.12,.91]];
      if(count<W*H*.038||count>W*H*.89||ratio<ranges[j][0]||ratio>ranges[j][1])
        throw Error('Проверьте ячейку '+(j+1)+' «'+label+'». Не удалось выделить деталь нужной формы. Можно загрузить исправленный лист без повторного заказа.');
      l=Math.max(x0,l-2);t=Math.max(y0,t-2);r=Math.min(x1-1,r+2);b=Math.min(y1-1,b+2);
      const out=canvas(r-l+1,b-t+1),pix=g.getImageData(l,t,out.width,out.height);
      for(let i=3;i<pix.data.length;i+=4){
        const alpha=pix.data[i];
        pix.data[i]=alpha<15?0:alpha>230?255:(alpha-15)*255/215;
      }
      if(body&&j<=2)recolour(pix.data,4,tones.suit);
      if(!body&&[0,2,3,4,5].includes(j))recolour(pix.data,j,j===4?tones.suit:j===5?tones.iris:tones.hair);
      out.getContext('2d').putImageData(pix,0,0);
      return out;
    });
  }
  async function assemble(img,brief,name,local=false,body=null){
    const prefs=style(brief),sprites=split(img,local?prefs.tones:{});
    if(body)sprites.push(...split(body,local?prefs.tones:{},true));
    const p=await api('template',{name:name.slice(0,100),width:1000,height:1160});
    const {canvas,asset,mesh}=Portrait, jobs=[];
    const col=(s,u,v)=>{
      const pixel=sprites[s].getContext('2d').getImageData(Math.floor(u*sprites[s].width),Math.floor(v*sprites[s].height),1,1).data;
      return pixel[3]>160?[...pixel.slice(0,3)]:null;
    };
    const skin=col(1,.5,.5)||[251,212,190],ink=col(0,.57,.31)||[40,35,58];
    const tone=(d=0,a=1)=>'rgba('+skin.map((v,i)=>Math.round(v*clamp(1+d*(1+i*.36),0,1.3))).join(',')+','+a+')';
    const hair='rgb('+ink.join(',')+')';
    const dark='#311e30',line='#4c2b39';
    const shade=(g,a,b,...colors)=>{
      const f=g.createLinearGradient(0,a,0,b);colors.forEach((v,i)=>f.addColorStop(i/(colors.length-1),v));return f;
    };
    function part(id,label,role,box,draw,n=5,mirror=false){
      const [x,y,w,h]=box,s=typeof draw==='number'?1:2;
      const c=canvas(s*w,s*h),g=c.getContext('2d');
      g.scale(c.width/w,c.height/h);
      if(mirror){g.translate(w,0);g.scale(-1,1);}
      g.lineCap='round';g.lineJoin='round';g.imageSmoothingQuality='high';
      const path=(d,fill,color,width=1)=>{
        const curve=new Path2D(d);
        if(fill){g.fillStyle=fill;g.fill(curve);}
        if(color){g.lineWidth=width;g.strokeStyle=color;g.stroke(curve);}
      };
      const dot=(x,y,r,f,ry=r)=>{g.fillStyle=f;g.beginPath();g.ellipse(x,y,r,ry,0,0,Math.PI*2);g.fill();};
      if(typeof draw==='number')g.drawImage(sprites[draw],0,0,w,h);
      else draw(g,path,dot);
      const l=mesh(label,'',role,box,n);l.part=id;
      jobs.push([l,c]);p.layers.push(l);return l;
    }
    const sides=[['R',-1,'Правая'],['L',1,'Левая']];
    const sym=(cx,y,w,h)=>[cx-w/2,y,w,h];
    if(prefs.cat)for(const [s,k] of sides)part('tuft'+s,'Ушко '+s,'back',sym(500+183*k,6,155,198),(g,path)=>{
      path('M7 155 Q8 39 28 5 Q110 36 151 123 L101 189Z',hair,'#211926',3);
      path('M26 112 L34 30 Q89 64 105 102 L60 132Z',shade(g,26,123,'#d58084','#f6cbbd'));
    },6,k===1);
    // Hair, nape and temples have real underneath surfaces as the face turns.
    const extra=prefs.long?228:prefs.short?-62:0;
    part('nape','Затылок · объём','back',[209,57,582,567+extra],0,14);
    for(const [s,k] of sides)part('tail'+s,'Затылок · прядь '+s,'back',sym(500+198*k,163,145,482+extra),(g)=>{
      g.drawImage(sprites[3],0,0,145,482+extra);g.globalCompositeOperation='destination-in';
      g.fillStyle=shade(g,0,100,'#0000','#000');g.fillRect(0,0,145,482+extra);
    },9,k>0);
    part('neck','Шея','neck',[418,422,164,218],(g,path)=>{
      path('M22 8 L142 8 C125 79 131 151 144 187 Q84 227 20 187 C30 147 35 64 22 8Z',shade(g,92,190,tone(-.37),tone(-.18),tone(.015)),'#7c3d38',2);
    },8);
    part('shade','Тень подбородка','neck',[397,448,206,144],(g,path)=>{
      path('M0 0H206V57 Q103 158 0 57Z',shade(g,51,106,'#76283874','#76283828'));
    },8);
    if(body){
      for(const [s,k] of sides){
        const x=500+99*k;
        part('thigh'+s,'Бедро '+s,s+'.leg',sym(x,1210,189,486),14,9,k>0);
        part('shin'+s,'Голень '+s,s+'.leg',sym(x,1632,124,475),(g,path)=>{
          g.drawImage(sprites[15],0,0,124,475);g.globalCompositeOperation='destination-in';
          g.fillStyle=shade(g,0,39,'#0000','#000');g.fillRect(0,0,124,475);
        },9,k>0);
        part('boot'+s,'Ботинок '+s,s+'.leg',sym(x,1992,137,281),16,8,k>0);
        part('sleeve'+s,'Плечо '+s,s+'.arm',sym(500+231*k,621,148,362),10,8,k>0);
      }
      part('body','Торс · жакет','body',[279,563,442,607],(g,path)=>{
        g.save();g.beginPath();g.moveTo(0,0);g.lineTo(442,0);g.lineTo(442,306);g.lineTo(358,567);g.lineTo(84,567);g.lineTo(0,306);g.clip();
        g.drawImage(sprites[9],0,0,442,607);g.restore();
      },15);
      part('skirt','Юбка','body',[153,1100,694,510],13,12);
      for(const [s,k] of sides){
        const x=500+257*k;
        part('rest'+s,'Кисть '+s,s+'.arm',sym(x,1221,87,185),12,7,k>0);
        part('fist'+s,'Кулак '+s,s+'.arm',sym(x,1220,104,144),17,7,k>0);
        part('fore'+s,'Предплечье '+s,s+'.arm',sym(x,931,109,339),(g,path)=>{
          // Fade inside the overlap only; keep the outer sleeve silhouette opaque.
          g.drawImage(sprites[11],0,0,109,339);g.globalCompositeOperation='destination-in';
          g.fillStyle=shade(g,0,39,'#0000','#000');g.fillRect(0,0,109,339);
        },9,k>0);
      }
    }else part('body','Торс · костюм','body',[158,563,684,650],4,15);
    for(const [s,k] of sides){
      part('ear'+s,'Ухо '+s,s+'.ear',sym(500+152*k,345,155,105),(g,path)=>{
        // The root curves under the cheek. The lobe alone can drift away on the upward diagonal.
        path('M61 31 C25 -19 -8 12 6 62 C14 88 30 111 53 99 Q82 65 150 54 L142 9 Q84 37 61 31Z',shade(g,13,100,tone(.05),tone(-.19),tone()),'#753c40',2);
        path('M44 50 Q21 8 15 38 Q34 27 26 64 Q26 88 46 79 Q36 59 44 50Z',tone(-.29));
      },6,k>0);
      part('drop'+s,'Серьга '+s,s+'.ear',sym(500+195*k,431,34,81),(g,path,dot)=>{
        dot(17,8,7,'#92612d');dot(17,7,5,'#ffec9b');path('M17 12 L17 47',null,'#f4b740',3);
        g.drawImage(sprites[7],0,40,34,39);
      },5);
    }
    part('face','Лицо · овал','face',[288,94,424,464],1,18);
    for(const [s,k] of sides){
      part('blush'+s,'Румянец '+s,s+'.cheek',sym(500+125*k,385,110,60),(g,path)=>{
        g.save();g.scale(1,.53);const f=g.createRadialGradient(55,56,1,55,56,55);
        f.addColorStop(0,'#ff526aa6');f.addColorStop(1,'#ff6f7200');g.fillStyle=f;g.fillRect(0,0,110,112);g.restore();
        for(let i=0;i<4;i++)path('M'+(39+11*i)+' 24 l-6 10',null,'#c04c5388',1.8);
      },7);
      if(prefs.freckles)part('freckles'+s,'Веснушки '+s,s+'.cheek',sym(500+97*k,404,103,23),(g,path,dot)=>{
        for(let i=0;i<9;i++)dot(i*12+4,10+Math.sin(i*2.7)*7,i%3*.45+1,'#a85b3f99');
      },4,k>0);
    }
    // Eye contours share endpoints. Lids follow the opening; the iris never scales with the blink.
    for(const [s,k] of sides){
      const cx=500+k*95,y=362;
      const eye=(id,label,r,dy,w,h,fn,n=7)=>part(id+s,label+' '+s,s+'.'+r,sym(cx,y+dy,w,h),fn,n,k>0);
      eye('white','Белок','white',-44,134,88,(g,path)=>{
        path('M5 38 C19 -6 106 -7 129 51 Q96 86 37 74 Q11 68 5 38Z',shade(g,6,74,'#a4889d','#faf3f6','#fffafa'));
      },10);
      eye('iris','Радужка','iris',-41,80,87,5,8);
      eye('glint','Блики','glint',-41,80,87,(g,path,dot)=>{
        dot(19,22,6.1,'#fff');dot(28,16,2.1,'#fff');dot(62,64,3.8,'#fff8dfef');dot(57,69,1.5,'white');
      });
      eye('lower','Нижнее веко','lower',9,134,40,(g,path)=>{
        path('M5 5 Q17 22 40 22 Q27 22 19 25 L22 21 Q10 19 5 5Z',line);
        path('M37 24 Q65 32 91 23',null,'#a3555090',1.3);
      });
      eye('upper','Ресницы','upper',-64,168,91,(g,path)=>{
        path('M145 73 C119 15 39 15 22 60 L14 73 Q15 60 17 52 L4 41 L17 43 Q7 35 4 25 Q21 36 32 30 C65 7 125 15 145 73Z',shade(g,12,71,'#472737','#271b2a','#7f4645'));
        path('M32 34 Q21 30 16 15 Q26 25 42 27 M27 47 Q12 45 4 36 Q13 52 21 55',dark);
        path('M46 12 Q92 -7 124 29 Q89 2 46 12Z','#924846ac');
        path('M28 34 Q45 20 57 23',null,'#91545c88',2);
      },10);
      eye('closed','Закрытое веко','closed',-7,158,46,(g,path)=>{
        path('M5 8 Q27 20 41 18 Q89 29 141 11 Q93 38 42 27 L22 28 L31 23 Q11 21 5 8Z',dark);
        path('M20 14 L11 4 L36 18 M26 23 L14 30 L43 26',dark);
      },9);
      eye('brow','Бровь','brow',-96,123,36,(g,path)=>{
        path('M3 27 Q34 -2 69 8 Q111 19 118 17 Q124 26 115 26 Q103 27 68 17 Q40 7 3 27Z',hair,'#4c2832',.8);
      },7);
      eye('tear','Слеза','lower',28,114,74,(g,path,dot)=>{
        path('M21 5 Q26 18 32 35 Q43 54 28 60 Q9 64 13 40Z','#96dbffb3','#eafaff',2);
        dot(20,40,3,'white',5);
      },5);
    }
    part('nose','Нос','nose',[484,394,32,35],(g,path,dot)=>{
      path('M16 9 L9 23 L17 27 Q25 26 26 22Z',tone(-.19,.75));path('M11 23 L14 25',null,'#884831',2.2);dot(16,12,3,'#fff8ed');
    });
    const mouth=(id,title,role,fn)=>part(id,title,role,[434,443,132,82],fn,10);
    mouth('inside','Полость рта','inside',(g,path)=>{
      path('M7 19 C16 8 38 7 66 8 C100 6 119 11 125 19 C110 95 25 95 7 19Z',shade(g,9,70,'#43182a','#91384b','#bf545d'),'#6a303b',3);
    });
    mouth('tongue','Язык','tongue',(g,path)=>{
      path('M12 63 Q50 27 107 52 L117 65 L66 85 L25 75Z',shade(g,45,75,'#fe9197','#f17172'));
    });
    mouth('teeth','Зубы','teeth',(g,path)=>{
      path('M11 10 Q37 30 120 18 L123 1 L15 1Z','#fffaf1');
    });
    mouth('lip','Нижняя губа','lip',(g,path)=>{
      path('M43 69 Q65 82 90 68 Q69 90 43 69Z','#df797587');path('M62 75 L70 75',null,'#fffbf6',2);
    });
    mouth('mouth','Сомкнутые губы','mouth',(g,path)=>{
      path('M18 16 Q44 22 64 17 Q79 22 114 15 Q84 26 64 20 Q47 25 18 16Z','#84383d');
      path('M15 16 L22 17 M112 16 L115 15',null,'#84383d',2.2);
      path('M55 29 Q64 31 73 28',null,'#fff4ec',2.8);
    });
    for(const [s,k] of sides){
      part('strand'+s,'Боковая прядь '+s,'fringe',sym(500+222*k,196,108,387+extra*.63),3,9,k>0);
      part('curl'+s,'Висок · локон '+s,'fringe',sym(500+215*k,158,68,335+(k>0?14:0)),3,8,k<0);
    }
    part('cap','Чёлка · свод','fringe',[209,40,582,302],2,16);
    if(prefs.pin)part('pin','Звёздная заколка','fringe',[260,208,92,99],7,5);
    for(const [s,k] of sides){
      for(const [j,id,label] of [[6,'wave','Ладонь'],[8,'peace','Жест V']]){
        const height=body?566:670,w=clamp(sprites[j].width/sprites[j].height,.25,.52)*height;
        part(id+s,label+' '+s,s+'.arm',sym(500+k*(body?266:286),body?404:546,w,height),j,7,k>0);
      }
    }
    p.lighting={enabled:true,azimuth:-22,elevation:16,color:'#fff3ee',ambient:.76,intensity:.34,softness:.84};
    p.atlas={layout:body?'full-3x3':'bust-3x3',description:brief,source:local?'local':'sheet'};
    StreamRig.build(p);
    if(body){
      // Uniform stage transform keeps every joint, mask and rest point in sync.
      const root=Rig.deformer('warp','Сцена · полный рост',[0,0,1000,2320]);
      root.bind=[.64,0,0,.64,160,20];
      for(const l of [...p.layers,...p.deformers])if(!l.parent)l.parent=root.id;
      p.deformers.push(root);p.width=960;p.height=1504;
    }
    // Keep bad assemblies out of the asset store.
    checkJoints(p,new Map(jobs));
    for(let i=0;i<jobs.length;i+=5)await Promise.all(jobs.slice(i,i+5).map(async([l,c])=>l.asset=await asset(c)));
    // Store normal textures in the project for inspection, edits and portable exports.
    const normalJobs=StageLight.bake(p,new Map(jobs.map(([l,c])=>[l.asset,c])));
    for(let i=0;i<normalJobs.length;i+=6)await Promise.all(normalJobs.slice(i,i+6).map(async job=>{
      const id=await asset(job.map);
      if(job.parameter)(job.layer.normal_poses??=[]).push({asset:id,parameter:job.parameter,at:1});
      else job.layer.normal_asset=id;
    }));
    return p;
  }
  // Compare actual opaque pixels after both mesh and parent deformation.
  // Rectangles intersect even when two tapered sleeves have separated.
  function checkJoints(p,images){
    const layers=Object.fromEntries(p.layers.map(t=>[t.part,t]));
    const alpha=new Map(),full=p.atlas.layout==='full-3x3';
    const scale=.33, stride=Math.ceil(p.width*scale),height=Math.ceil(p.height*scale);
    const marks=new Uint32Array(stride*height);
    let pass=0;
    function pixels(l,world,read){
      if(!alpha.has(l)){
        const src=images.get(l);
        const c=Portrait.canvas(src.width,src.height),g=c.getContext('2d');
        g.drawImage(src,0,0);
        alpha.set(l,{data:g.getImageData(0,0,c.width,c.height).data,w:c.width,h:c.height});
      }
      const {data,w,h}=alpha.get(l);
      const points=world(l).map(([x,y])=>[x*scale,y*scale]);
      for(const [a,b,c] of l.triangles){
        const [x,y]=points[a],[x1,y1]=points[b],[x2,y2]=points[c];
        const dx=x1-x,dy=y1-y,ex=x2-x,ey=y2-y,det=dx*ey-dy*ex;
        if(Math.abs(det)<1e-6)continue;
        const [u,v]=l.uv[a],[u1,v1]=l.uv[b],[u2,v2]=l.uv[c];
        const left=Math.max(0,Math.ceil(Math.min(x,x1,x2))),right=Math.min(stride-1,Math.max(x,x1,x2));
        const top=Math.max(0,Math.ceil(Math.min(y,y1,y2))),bottom=Math.min(height-1,Math.max(y,y1,y2));
        for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
          const index=j*stride+i;
          if(read&&marks[index]!==pass)continue;
          const s=((i-x)*ey-(j-y)*ex)/det,t=(dx*(j-y)-dy*(i-x))/det;
          if(s<0||t<0||s+t>1)continue;
          const col=Math.min(w-1,Math.floor(w*(u+(u1-u)*s+(u2-u)*t)));
          const row=Math.min(h-1,Math.floor(h*(v+(v1-v)*s+(v2-v)*t)));
          if(data[4*(row*w+col)+3]>127){
            if(read)return true;
            marks[index]=pass;
          }
        }
      }
      return false;
    }
    const pairs=[['face','neck'],['neck','body'],['earR','face'],['earL','face']];
    if(full)for(const side of ['L','R']){
      for(const [a,b] of [['sleeve','body'],['sleeve','fore'],['thigh','skirt'],['thigh','shin'],['shin','boot'],
        ['fore','rest'],['fore','fist'],['fore','wave'],['fore','peace']])
        pairs.push([a+side,['body','skirt'].includes(b)?b:b+side]);
    }
    function check(values,label,headOnly){
      const parameters=p.parameters.map(q=>({...q,value:values[q.id]??q.default}));
      const world=Rig.evaluator({...p,parameters});
      for(const [a,b] of headOnly?pairs.slice(0,4):pairs){
        const l=layers[a],r=layers[b];
        if(Rig.opacity(l,parameters)<.01||Rig.opacity(r,parameters)<.01)continue;
        pass++;
        pixels(l,world,false);
        if(!pixels(r,world,true))throw Error('Разрыв · '+l.name+' / '+r.name+' · '+label+'. Проверьте поля и форму деталей на листах.');
      }
    }
    for(const x of [-30,-15,0,15,30])for(const y of [-30,-15,0,15,30])
      check({ParamAngleX:x,ParamAngleY:y},'X '+x+'° Y '+y+'°',x!==0||y!==0);
    if(full)for(const name of ['Танец','В эфире','Две руки']){
      const clip=p.clips[name];
      for(let i=0;i<13;i++){
        const t=i*clip.duration/13;
        const values=Object.fromEntries(p.parameters.map(q=>[q.id,Rig.sample(clip.tracks[q.id],t,q.default)]));
        check(values,name+' · '+t.toFixed(2)+' с',false);
      }
    }
  }
  return {assemble,style,split,prompt,bodyPrompt,example,checkJoints};
})();
