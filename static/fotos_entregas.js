(() => {
  const $=id=>document.getElementById(id);
  const esSolicitud=document.body.dataset.fotosTipo==='solicitud';
  const rutaFotos=id=>`/${esSolicitud?'solicitudes':'entregas'}/${id}/fotos`;
  const prefijoBorrador=esSolicitud?'borrador-foto-solicitud':'borrador-foto';
  let pid=null,generacion=0,pendientes=[],urls=[],subiendo=false;
  const sesion=sessionStorage.getItem('token');
  function aviso(texto){$('mensaje-fotos').textContent=texto;}
  async function api(ruta,op={}){
    return window.offline100t[esSolicitud?'fotosSolicitudApi':'fotosApi'](ruta,op);
  }
  const usuarioId=()=>JSON.parse(sessionStorage.getItem('usuario') || '{}').id;
  const claveBorrador=id=>`${prefijoBorrador}:${pid}:${id}`;

  function liberar(){urls.forEach(URL.revokeObjectURL);urls=[];}
  function pintarPendientes(){
    $('fotos-pendientes').replaceChildren();
    pendientes.forEach(f=>{
      const caja=document.createElement('figure'),img=document.createElement('img'),quitar=document.createElement('button');
      img.src=f.url;img.alt='Foto lista para subir';
      quitar.type='button';quitar.textContent='Quitar';quitar.onclick=async()=>{if(subiendo)return;try{await window.offline100t.quitarDato(claveBorrador(f.id),usuarioId());URL.revokeObjectURL(f.url);pendientes=pendientes.filter(x=>x!==f);pintarPendientes();}catch(e){aviso(e.message);}};
      caja.append(img,quitar);$('fotos-pendientes').append(caja);
    });
    $('subir-fotos').disabled=!pendientes.length||subiendo;
    $('subir-fotos').textContent=`Guardar fotos (${pendientes.length})`;
  }
  async function comprimir(file){
    if(file.size>40*1024*1024)throw Error('La imagen original supera 40 MB. Elegí una más pequeña.');
    let imagen;
    try{imagen=await createImageBitmap(file,{imageOrientation:'from-image'});}
    catch{
      const u=URL.createObjectURL(file);
      try{imagen=await new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=()=>rej(Error('No se pudo leer esta foto. Usá JPG, PNG o WebP.'));i.src=u;});}
      finally{URL.revokeObjectURL(u);}
    }
    const w=imagen.width,h=imagen.height,escala=Math.min(1,1280/Math.max(w,h));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(w*escala));canvas.height=Math.max(1,Math.round(h*escala));
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(imagen,0,0,canvas.width,canvas.height);imagen.close?.();
    let blob;
    for(const calidad of [.78,.68,.58,.48]){blob=await new Promise(res=>canvas.toBlob(res,'image/jpeg',calidad));if(blob&&blob.size<=450*1024)break;}
    if(!blob||blob.size>450*1024)throw Error('No se pudo reducir esta imagen. Elegí otra foto.');
    canvas.width=canvas.height=1;
    return blob;
  }
  async function seleccionar(evento){
    const archivos=[...evento.target.files];evento.target.value='';if(!pid||subiendo)return;
    const actual=generacion;aviso('Preparando fotos...');
    for(const archivo of archivos){
      try{const blob=await comprimir(archivo);if(actual!==generacion)return;const id=crypto.randomUUID();await window.offline100t.guardarDato(claveBorrador(id),{id,blob},usuarioId());pendientes.push({id,blob,url:URL.createObjectURL(blob)});pintarPendientes();}
      catch(e){aviso(e.message);return;}
    }
    aviso('Fotos conservadas en este teléfono. Revisalas y tocá Guardar fotos para enviarlas cuando haya conexión.');
  }
  async function cargar(){
    const actual=generacion,planilla=pid;liberar();$('fotos-guardadas').replaceChildren();
    const listado=await (await api(rutaFotos(planilla))).json();
    if(actual!==generacion)return;
    if(!listado.length){$('fotos-guardadas').textContent=(esSolicitud?'Todavía no hay fotos de esta solicitud.':'Todavía no hay fotos de esta planilla.');return;}
    for(const f of listado){
      if(actual!==generacion)return;
      const caja=document.createElement('figure'),boton=document.createElement('button'),img=document.createElement('img'),pie=document.createElement('figcaption');
      boton.type='button';boton.className='foto-abrir';boton.setAttribute('aria-label','Ampliar foto de entrega');
      img.alt='Foto de entrega';
      const fecha=new Date(f.creada_en.replace(' ','T'));pie.textContent=`${f.pendiente?'Pendiente de sincronizar · ':''}${f.usuario} · ${Number.isNaN(fecha.getTime())?f.creada_en:fecha.toLocaleString('es-AR')}`;
      boton.append(img);caja.append(boton,pie);$('fotos-guardadas').append(caja);
      try{const blob=await (await api(`${rutaFotos(planilla)}/${f.id}?miniatura=true`)).blob();if(actual!==generacion)return;const u=URL.createObjectURL(blob);urls.push(u);img.src=u;}
      catch{img.alt='No se pudo cargar la vista previa';}
      boton.onclick=async()=>{
        try{const blob=await (await api(`${rutaFotos(planilla)}/${f.id}`)).blob();const u=URL.createObjectURL(blob);$('foto-ampliada').src=u;$('foto-datos').textContent=pie.textContent;$('dialogo-foto').showModal();$('dialogo-foto').addEventListener('close',()=>{URL.revokeObjectURL(u);$('foto-ampliada').removeAttribute('src');},{once:true});}
        catch(e){aviso(e.message);}
      };
    }
  }
  window.fotosEntrega={
    async abrir(id){
      if(subiendo||(pid===id&&pendientes.length))return;
      generacion++;pid=id;const actual=generacion;
      pendientes.forEach(f=>URL.revokeObjectURL(f.url));pendientes=[];
      try{
        const guardadas=await window.offline100t.listarDatos(`${prefijoBorrador}:${pid}:`,usuarioId());
        if(actual!==generacion)return;
        pendientes=guardadas.map(f=>({...f.valor,url:URL.createObjectURL(f.valor.blob)}));pintarPendientes();
        aviso('Cargando fotos...');await cargar();aviso(pendientes.length?'Tenés fotos guardadas en el teléfono. Tocá Guardar fotos para enviarlas.':'');
      }catch(e){aviso(e.message);}
    }
  };
  $('camara-foto').onchange=seleccionar;$('galeria-foto').onchange=seleccionar;
  $('abrir-camara').onclick=()=>$('camara-foto').click();$('abrir-galeria').onclick=()=>$('galeria-foto').click();
  const visor=$('foto-visor'), ampliada=$('foto-ampliada'), dialogo=$('dialogo-foto');
  let aumento=1, arrastre=null;
  function encuadrar() {
    if (!dialogo.open || !ampliada.naturalWidth) return;
    const escala=Math.min(visor.clientWidth/ampliada.naturalWidth,visor.clientHeight/ampliada.naturalHeight,1)*aumento;
    ampliada.style.width=Math.max(1, Math.round(ampliada.naturalWidth*escala))+'px';
    ampliada.style.height=Math.max(1, Math.round(ampliada.naturalHeight*escala))+'px';
    $('foto-menos').disabled=aumento<=1;
    $('foto-mas').disabled=aumento>=4;
    visor.style.cursor=aumento>1?'grab':'default';
  }
  function zoom(nivel) {
    aumento=Math.max(1,Math.min(4,nivel));
    encuadrar();
    if (aumento===1) visor.scrollTo(0,0);
  }
  ampliada.addEventListener('load',()=>zoom(1));
  window.addEventListener('resize',encuadrar);
  $('foto-menos').onclick=()=>zoom(aumento/1.25);
  $('foto-mas').onclick=()=>zoom(aumento*1.25);
  $('foto-ajustar').onclick=()=>zoom(1);
  visor.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='mouse'||e.button!==0||aumento<=1||e.target!==ampliada)return;
    arrastre={x:e.clientX,y:e.clientY,izq:visor.scrollLeft,tope:visor.scrollTop};
    visor.setPointerCapture(e.pointerId);
  });
  visor.addEventListener('pointermove',e=>{
    if(!arrastre)return;
    visor.scrollTo(arrastre.izq+arrastre.x-e.clientX,arrastre.tope+arrastre.y-e.clientY);
  });
  visor.addEventListener('lostpointercapture',()=>{arrastre=null;});
  $('cerrar-foto').onclick=()=>$('dialogo-foto').close();
  $('subir-fotos').onclick=async()=>{
    if(subiendo||!pendientes.length)return;
    subiendo=true;pintarPendientes();
    const controles=[...document.querySelectorAll('main button,main input')].map(e=>[e,e.disabled]);controles.forEach(([e])=>e.disabled=true);
    let cantidad=0;
    try{
      for(const f of [...pendientes]){
        aviso(`Subiendo foto ${cantidad+1}...`);
        await api(`${rutaFotos(pid)}/${f.id}`,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:f.blob});
        pendientes=pendientes.filter(x=>x!==f);URL.revokeObjectURL(f.url);cantidad++;
      }
      await cargar();aviso(`${cantidad} foto(s) guardada(s) en este teléfono. Se sincronizan al tener conexión.`);
    }catch(e){aviso(`${cantidad} foto(s) confirmada(s). ${e.message} Las pendientes quedan disponibles para reintentar sin duplicarlas.`);}
    finally{subiendo=false;controles.forEach(([e,valor])=>e.disabled=valor);pintarPendientes();}
  };
  window.addEventListener('100t:identificador-sincronizado',e=>{if(String(pid)===e.detail.localId)pid=e.detail.realId;});
  window.addEventListener('100t:sincronizado',()=>{if(pid&&!subiendo)cargar().catch(e=>aviso(e.message));});
  function alSalir(e){
    if(subiendo){e.preventDefault();e.stopImmediatePropagation();return;}
    generacion++;pendientes.forEach(f=>URL.revokeObjectURL(f.url));pendientes=[];liberar();
  }
  $('volver-planillas')?.addEventListener('click',alSalir,true);
  $('volver-fotos')?.addEventListener('click',alSalir,true);
  window.addEventListener('beforeunload',e=>{if(subiendo){e.preventDefault();e.returnValue='';}});
})();
