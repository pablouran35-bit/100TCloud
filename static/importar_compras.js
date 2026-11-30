function ultimosPreciosCaja(filas, decisiones) {
  const grupos = new Map();
  const resultado = new Map();
  for (const fila of filas) {
    const decision = decisiones.get(fila.id);
    if (fila.estado !== "candidata" || !(Number(fila.precio) > 0) || !fila.moneda
      || ["Omitir", "Revisar"].includes(decision?.decision)) continue;
    const producto = decision?.nuevo ? "nuevo:" + decision.nuevo.trim().toLowerCase() : decision ? decision.producto : fila.producto_id;
    if (!producto) continue;
    const fecha = fila.fecha_factura || fila.fecha;
    const unidad = decision?.unidad || fila.unidad;
    if (!fecha || !unidad) continue;
    const vigente = grupos.get(producto);
    const dato = {fila, decision, unidad};
    if (!vigente || fecha > vigente.fecha) grupos.set(producto, {fecha, datos: [dato]});
    else if (fecha === vigente.fecha) vigente.datos.push(dato);
  }
  for (const {fecha, datos} of grupos.values()) {
    const precios = new Set(datos.map(({fila, unidad}) =>
      JSON.stringify([Number(fila.precio), fila.moneda, unidad.trim().toLowerCase()])));
    if (precios.size > 1) {
      for (const {fila} of datos) resultado.set(fila.id, {fecha, texto: "Revisar empate"});
      continue;
    }
    const {fila, decision} = datos.reduce((mejor, actual) => {
      const orden = (d) => [d.decision?.decision === "Importar" ? 1 : 0, d.fila.fecha, Number(d.fila.id)];
      const [a, b, c] = orden(actual);
      const [x, y, z] = orden(mejor);
      return a > x || (a === x && (b > y || (b === y && c > z))) ? actual : mejor;
    });
    resultado.set(fila.id, {fecha, texto: ["Importar", "Guardada"].includes(decision?.decision) ? "Último confirmado" : "Último candidato"});
  }
  return resultado;
}

(() => {
  const $ = (id) => document.getElementById(id);
  const token = sessionStorage.getItem("token");
  const roles = JSON.parse(sessionStorage.getItem("usuario") || "{}").roles || [];
  if (!token) { location.replace("/app/"); return; }
  if (!roles.includes("ADMINISTRADOR")) { $("estado").textContent = "Esta sección requiere acceso de administración."; return; }
  $("carga").hidden = false;
  const estado = $("estado");
  const etiquetas = {candidata: "Candidata", revisar: "Para revisar", movimiento: "Otro movimiento"};
  const tamanio = 40;
  const numero = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 6 });
  const fecha = (s) => s ? s.split("-").reverse().join("/") : "—";
  const valor = (s) => s && Number.isFinite(Number(s)) ? numero.format(Number(s)) : "—";
  const quitaAcento = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let datos, pagina = 0, seleccionada, archivoActual;
  const decisiones = new Map();
  let productos = new Map();
  let nombres = new Map();
  let precios = new Map();
  const editor = $("revision");
  const pendientes = () => [...decisiones.values()].filter((d) => d.decision === "Importar");

  function sumarCatalogo(lista) {
    for (const p of lista) {
      productos.set(p.id, p);
      nombres.set(p.id, p.nombre + " · " + (p.unidad || "sin unidad") + " · #" + p.id);
    }
    $("catalogo-productos").replaceChildren(...[...nombres.values()].map((nombre) => new Option(nombre)));
  }

  function mostrarAlta() {
    const {crear, nuevo, producto} = editor.elements;
    $("nuevo-articulo").hidden = !crear.checked;
    producto.disabled = crear.checked;
    const palabras = quitaAcento(nuevo.value).split(/\s+/).filter((v) => v.length > 2);
    const parecidos = palabras.length ? [...productos.values()].filter((p) =>
      palabras.every((v) => quitaAcento(p.nombre).includes(v))).slice(0, 4) : [];
    $("parecidos").textContent = crear.checked && parecidos.length
      ? "Artículos similares en catálogo: " + parecidos.map((p) => p.nombre).join(" · ") : "";
  }

  function mostrar() {
    const consulta = quitaAcento($("buscar").value.trim());
    const filtro = $("filtro").value;
    const visibles = datos.filas.filter((f) =>
      (!filtro || (filtro === "decidida" ? decisiones.get(f.id)?.decision
        : filtro === "ultimo-precio" ? precios.has(f.id) : f.estado === filtro))
      && quitaAcento([f.id, f.proveedor, f.material, f.original, f.obra].join(" ")).includes(consulta));
    const inicio = pagina * tamanio;
    $("filas").replaceChildren();
    for (const fila of visibles.slice(inicio, inicio + tamanio)) {
      const decision = decisiones.get(fila.id);
      const articulo = productos.get(decision ? decision.producto : fila.producto_id);
      const ultimo = precios.get(fila.id);
      const tr = $("filas").insertRow();
      for (const [indice, texto] of [fila.id, fecha(fila.fecha), fila.proveedor, [fila.obra, fila.area].filter(Boolean).join(" / "),
        fila.original, [valor(fila.cantidad), fila.unidad].join(" ").trim(),
        fila.precio ? [fila.moneda, valor(fila.precio)].join(" ") : "—",
        ultimo ? ultimo.texto + " · " + fecha(ultimo.fecha) : "—",
        decision?.nuevo ? decision.nuevo + " (nuevo)" : articulo ? articulo.nombre : fila.candidatos.length > 1 ? "Varias opciones" : "—",
        decision?.decision || etiquetas[fila.estado]].entries()) {
        const celda = tr.insertCell();
        celda.textContent = texto;
        if (indice === 5 || indice === 6) celda.className = "numero";
        if (indice === 7 && ultimo) celda.className = ultimo.texto === "Revisar empate" ? "avisos" : "precio-actual";
      }
      const boton = document.createElement("button");
      boton.type = "button";
      boton.textContent = "Revisar";
      boton.setAttribute("aria-label", "Revisar renglón " + fila.id);
      boton.addEventListener("click", () => abrir(fila));
      tr.insertCell().append(boton);
    }
    $("pagina").textContent = visibles.length ? (inicio + 1) + "–" + Math.min(inicio + tamanio, visibles.length)
      + " de " + visibles.length : "Sin resultados";
    $("anterior").disabled = pagina === 0;
    $("siguiente").disabled = inicio + tamanio >= visibles.length;
    const cantidad = pendientes().length;
    $("confirmar").disabled = cantidad === 0;
    $("confirmar").textContent = cantidad ? "Confirmar importación (" + cantidad + ")" : "Confirmar importación";
  }

  function abrir(fila) {
    seleccionada = fila;
    const decision = decisiones.get(fila.id);
    editor.reset();
    $("titulo-detalle").textContent = "ID Caja " + fila.id + " · " + fila.material;
    $("original").textContent = fila.original;
    $("datos-fila").textContent = [fila.tipo, fila.proveedor, fila.obra, fila.area, fecha(fila.fecha), valor(fila.cantidad) + " " + fila.unidad,
      fila.precio && fila.moneda + " " + valor(fila.precio), fila.factura && "Factura " + fila.factura,
      fila.fecha_factura && "Fecha de factura " + fecha(fila.fecha_factura)].filter(Boolean).join(" · ");
    $("motivos").textContent = [...fila.motivos, fila.origen_sugerencia && "Sugerencia por " + fila.origen_sugerencia.toLowerCase() + "."].filter(Boolean).join(" ");
    $("error-fila").textContent = "";
    const productoId = decision ? decision.producto : fila.producto_id;
    editor.elements.decision.value = decision?.decision || "";
    editor.elements.proveedor.value = decision ? decision.proveedor : fila.proveedor_id || "";
    editor.elements.producto.value = nombres.get(productoId) || "";
    editor.elements.crear.checked = Boolean(decision?.nuevo);
    editor.elements.nuevo.value = decision?.nuevo || "";
    editor.elements.unidad.value = decision?.unidad ?? "";
    editor.elements.alias.value = decision?.alias || "";
    mostrarAlta();
    $("detalle").showModal();
  }

  editor.elements.crear.addEventListener("change", () => {
    if (editor.elements.crear.checked && !editor.elements.nuevo.value) editor.elements.nuevo.value = seleccionada.material;
    mostrarAlta();
  });
  editor.elements.nuevo.addEventListener("input", mostrarAlta);
  editor.addEventListener("submit", (evento) => {
    evento.preventDefault();
    const {decision, proveedor, producto, unidad, alias, crear, nuevo} = editor.elements;
    const nuevoNombre = crear.checked ? nuevo.value.trim() : "";
    const articulo = crear.checked ? null : [...nombres].find(([, nombre]) => nombre === producto.value)?.[0] || null;
    if ((!crear.checked && producto.value && !articulo) || (crear.checked && (!nuevoNombre || !unidad.value.trim()))
      || (decision.value === "Importar" && seleccionada.estado !== "movimiento"
        && (!(articulo || nuevoNombre) || !proveedor.value || !unidad.value.trim()))) {
      $("error-fila").textContent = "Elegí o creá un artículo y confirmá proveedor y unidad para marcar esta compra.";
      return;
    }
    if (decision.value === "Importar" && seleccionada.estado === "revisar") {
      $("error-fila").textContent = "Corregí cantidad y precio en el Excel antes de importar este renglón.";
      return;
    }
    decisiones.set(seleccionada.id, {decision: decision.value, proveedor: proveedor.value, producto: articulo,
      nuevo: nuevoNombre, unidad: unidad.value.trim(), alias: alias.value.trim()});
    precios = ultimosPreciosCaja(datos.filas, decisiones);
    $("detalle").close();
    if (["decidida", "ultimo-precio"].includes($("filtro").value)) pagina = 0;
    mostrar();
  });
  $("cerrar").addEventListener("click", () => $("detalle").close());
  $("filtro").addEventListener("change", () => { pagina = 0; mostrar(); });
  $("buscar").addEventListener("input", () => { pagina = 0; mostrar(); });
  $("anterior").addEventListener("click", () => { pagina--; mostrar(); });
  $("siguiente").addEventListener("click", () => { pagina++; mostrar(); });

  function codificar(archivo) {
    return new Promise((resolver, rechazar) => {
      const lector = new FileReader();
      lector.onload = () => resolver(String(lector.result).split(",")[1]);
      lector.onerror = rechazar;
      lector.readAsDataURL(archivo);
    });
  }

  $("confirmar").addEventListener("click", async () => {
    const filas = [...decisiones.entries()].filter(([, d]) => d.decision === "Importar");
    if (!filas.length || !confirm("¿Confirmar la importación de " + filas.length + " renglones?")) return;
    const boton = $("confirmar");
    $("cargar").inert = $("vista").inert = true;
    estado.textContent = "Guardando la importación…";
    try {
      const respuesta = await fetch("/importar-compras/confirmar", {method: "POST",
        headers: {Authorization: "Bearer " + token, "Content-Type": "application/json"},
        body: JSON.stringify({archivo: archivoActual.name, excel: await codificar(archivoActual),
          decisiones: filas.map(([id_caja, d]) => ({id_caja, proveedor_id: Number(d.proveedor) || null,
            producto_id: d.producto, nuevo_nombre: d.nuevo, unidad: d.unidad, alias: d.alias}))})});
      const resultado = await respuesta.json();
      if (!respuesta.ok) throw new Error(resultado.detail || "No se pudo guardar la importación.");
      for (const [id, d] of filas) decisiones.set(id, {...d, decision: resultado.simulada ? "Simulada" : "Guardada"});
      const nuevos = resultado.catalogo_nuevo || [];
      sumarCatalogo(nuevos);
      for (const [id, decision] of decisiones) {
        if (!decision.nuevo) continue;
        const creado = nuevos.find((p) => p.nombre.trim().toLowerCase() === decision.nuevo.trim().toLowerCase());
        if (creado) decisiones.set(id, {...decision, producto: creado.id, nuevo: ""});
      }
      precios = ultimosPreciosCaja(datos.filas, decisiones);
      estado.textContent = (resultado.simulada ? "Simulación completada. " : "Importación guardada. ")
        + resultado.importadas + " renglones nuevos · " + resultado.repetidas + " ya importados · "
        + resultado.articulos_nuevos + " artículos nuevos · " + resultado.precios_actualizados + " precios actualizados · "
        + resultado.precios_conservados + " precios conservados · " + resultado.empates + " empates para revisar.";
    } catch (error) {
      estado.textContent = error.message;
    } finally {
      $("cargar").inert = $("vista").inert = false;
      boton.disabled = !pendientes().length;
      mostrar();
    }
  });

  $("cargar").addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const archivo = $("archivo").files[0];
    if (!archivo) return;
    if (decisiones.size && !confirm("¿Cargar otra vista previa y descartar las decisiones de esta pantalla?")) return;
    $("leer").disabled = true;
    estado.textContent = "Leyendo el Excel…";
    try {
      const respuesta = await fetch("/importar-compras/vista-previa", {method: "POST", body: archivo,
        headers: {Authorization: "Bearer " + token, "Content-Type": "application/octet-stream"}});
      const resultado = await respuesta.json();
      if (!respuesta.ok) throw new Error(resultado.detail || "No se pudo leer el archivo.");
      datos = resultado;
      archivoActual = archivo;
      productos = new Map();
      nombres = new Map();
      sumarCatalogo(datos.productos);
      editor.elements.proveedor.replaceChildren(new Option("Elegí un proveedor", ""),
        ...datos.proveedores.map((p) => new Option(p.nombre, p.id)));
      decisiones.clear();
      precios = ultimosPreciosCaja(datos.filas, decisiones);
      pagina = 0;
      $("filtro").value = "";
      $("buscar").value = "";
      $("nombre").textContent = archivo.name;
      $("resumen").textContent = datos.filas.length + " movimientos · " + Object.entries(etiquetas)
        .map(([clave, etiqueta]) => etiqueta + ": " + datos.filas.filter((f) => f.estado === clave).length).join(" · ");
      $("vista").hidden = false;
      estado.textContent = "Vista previa lista. Las decisiones sirven para revisar el archivo.";
      mostrar();
    } catch (error) {
      estado.textContent = error instanceof SyntaxError ? "El servidor no pudo preparar la vista previa." : error.message;
    } finally {
      $("leer").disabled = false;
    }
  });
})();
