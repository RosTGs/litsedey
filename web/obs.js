'use strict';
const canvas=document.querySelector('canvas'),g=canvas.getContext('2d');
async function poll(){
  const key=location.hash.slice(1);
  if(!/^[a-f0-9-]{36}$/.test(key))return;
  try{
    const response=await fetch('/api/stage/'+key);
    if(response.status!==200)throw Error();
    const frame=await createImageBitmap(await response.blob());
    canvas.width=frame.width;canvas.height=frame.height;g.drawImage(frame,0,0);frame.close();
    setTimeout(poll,45);
  }catch{g.clearRect(0,0,canvas.width,canvas.height);setTimeout(poll,400);}
}
poll();
