(() => {
  const byId = id => document.getElementById(id);
  const dialogo = byId("presupuesto-dialogo");
  const lista = byId("presupuesto-articulos");
  const generar = byId("presupuesto-generar");
  const descargar = byId("presupuesto-descargar");
  const compartir = byId("presupuesto-whatsapp");
  const mensaje = byId("presupuesto-mensaje");
  let planilla, archivo, operacion;

  function cambiarSeleccion() {
    archivo = null;
    descargar.disabled = compartir.disabled = true;
    generar.disabled = !lista.querySelector("input:checked") || !!operacion;
    mensaje.textContent = "";
  }

  byId("pedir-presupuesto").onclick = () => {
    if (!planillaActual) return;
    planilla = planillaActual.id;
    lista.replaceChildren();
    for (const fila of planillaActual.solicitudes) {
      if (String(fila.estado || "").toUpperCase() === "CANCELADA") continue;
      const etiqueta = document.createElement("label");
      etiqueta.style.display = "flex";
      etiqueta.style.alignItems = "flex-start";
      etiqueta.style.gap = "8px";
      const entrada = document.createElement("input");
      entrada.type = "checkbox";
      entrada.value = String(fila.id);
      entrada.style.width = "auto";
      const cantidad = new Intl.NumberFormat("es-AR", {maximumFractionDigits: 10}).format(fila.cantidad);
      etiqueta.append(entrada, document.createTextNode(`${fila.producto} · ${cantidad}${fila.unidad ? " " + fila.unidad : ""}`));
      lista.append(etiqueta);
    }
    byId("presupuesto-todos").disabled = byId("presupuesto-ninguno").disabled = !lista.children.length;
    cambiarSeleccion();
    if (!lista.children.length) mensaje.textContent = "No hay artículos para cotizar en esta planilla.";
    dialogo.showModal();
  };

  lista.onchange = cambiarSeleccion;
  for (const [id, valor] of [["presupuesto-todos", true], ["presupuesto-ninguno", false]]) {
    byId(id).onclick = () => {
      for (const control of lista.querySelectorAll("input")) control.checked = valor;
      cambiarSeleccion();
    };
  }

  dialogo.addEventListener("close", () => {
    operacion?.abort();
    operacion = archivo = null;
  });

  generar.onclick = async () => {
    const ids = Array.from(lista.querySelectorAll("input:checked"), input => Number(input.value));
    if (!ids.length || operacion) return;
    const peticion = new AbortController();
    operacion = peticion;
    generar.disabled = descargar.disabled = compartir.disabled = true;
    for (const control of lista.querySelectorAll("input")) control.disabled = true;
    byId("presupuesto-todos").disabled = byId("presupuesto-ninguno").disabled = true;
    mensaje.textContent = "Generando PDF…";
    try {
      const respuesta = await fetch(`/planillas/${planilla}/presupuesto`, {
        method: "POST",
        headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
        body: JSON.stringify({solicitudes: ids}),
        signal: peticion.signal
      });
      if (!respuesta.ok) {
        const error = await respuesta.json().catch(() => ({}));
        throw new Error(typeof error.detail === "string" ? error.detail : "No se pudo generar el PDF.");
      }
      const pdf = await respuesta.blob();
      if (operacion !== peticion || !dialogo.open) return;
      archivo = new File([pdf], `Pedido de presupuesto - Planilla ${planilla}.pdf`, {type: "application/pdf"});
      descargar.disabled = compartir.disabled = false;
      mensaje.textContent = "PDF listo para descargar o compartir.";
    } catch (error) {
      if (operacion === peticion) mensaje.textContent = error.message;
    } finally {
      if (operacion === peticion) {
        operacion = null;
        generar.disabled = false;
        for (const control of lista.querySelectorAll("input")) control.disabled = false;
        byId("presupuesto-todos").disabled = byId("presupuesto-ninguno").disabled = false;
      }
    }
  };

  function bajarPdf() {
    const enlace = document.createElement("a");
    const url = URL.createObjectURL(archivo);
    enlace.href = url;
    enlace.download = archivo.name;
    document.body.append(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  descargar.onclick = () => { if (archivo) bajarPdf(); };
  compartir.onclick = async () => {
    if (!archivo) return;
    if (navigator.canShare?.({files: [archivo]})) {
      try {
        await navigator.share({files: [archivo], title: "Pedido de presupuesto"});
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
        mensaje.textContent = "El navegador no pudo compartir el archivo. Podés descargarlo y adjuntarlo en WhatsApp.";
        return;
      }
    }
    bajarPdf();
    const texto = `Hola, ¿me podrían cotizar los artículos de la planilla ${planilla}? Les adjunto el PDF. Gracias.`;
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener,noreferrer");
    mensaje.textContent = "Adjuntá el PDF descargado en el chat de WhatsApp que elijas.";
  };
})();
